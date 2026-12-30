// ─────────────────────────────────────────────────────────────────────────────────────────
// SANCTIONED EXCEPTION (Retell, sales calls): the sales agent's schedule_callback tool runs with
// the service-role client because Retell has no user session. The call is never taken from the
// model: it is the queued call (sales_calls.id) that WE put in the call's metadata when we
// placed it, read from Retell's trusted `call` object behind the shared function secret. The
// one write is to that row, pinned to its id and its own organization, while it is in progress.
// ─────────────────────────────────────────────────────────────────────────────────────────
/**
 * "Call me back Tuesday at three" (docs/sales-calls.md → "Call backs they ask for").
 *
 * On a sales call (or Everly's demo call) the person asks to be called back. The assistant's
 * `schedule_callback` tool turns the day and time they said into an instant in the business's
 * time zone and writes it on the call that is in progress (sales_calls.outcome.requestedCallback).
 * Nothing is queued yet: one open call per customer is the rule, and this one is still open.
 * When the call ends, recordSalesCallOutcome (queue.ts) queues the call back for that time.
 *
 * WHICH call is never the model's to say: it is the queued call named in Retell's trusted `call`
 * metadata, set by us when we placed it (retell/functions.ts). The model only says WHEN.
 *
 * PURE except requestCallback.
 */
import type { Json } from "@/server/db/database.types";
import { toJson } from "@/server/db/json";
import { addDays, localDate, zonedInstant } from "@/server/services/booking-windows";
import type { AdminClient } from "@/server/services/front-desk/contracts";
import { DEFAULT_TIMEZONE } from "@/server/services/owner-channel/common";
import { retellFunctionSecretHeaderForWrite } from "@/server/services/retell/auth";
import { createSupabaseAdminClient } from "@/server/supabase/admin";

export const SCHEDULE_CALLBACK_TOOL = "schedule_callback";
export const SCHEDULE_CALLBACK_PATH = "/api/retell/functions/schedule-callback";

/** The soonest a call back can be: the current call has to end first. */
export const CALLBACK_MIN_LEAD_MS = 2 * 60_000;
/** The furthest ahead a call back can be booked. */
export const CALLBACK_MAX_DAYS = 14;
const NOTE_MAX = 200;

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export interface CallbackToolAnswer {
  ok: boolean;
  reason?: "no_call" | "no_time" | "bad_time" | "past" | "too_soon" | "too_far" | "failed";
  /** The time booked, as she should say it. */
  when?: string;
  /** What she does next. Guidance for her, never words to read out. */
  note: string;
}

/** The tool as Retell stores it on the sales agent. PURE. */
export function buildScheduleCallbackTool(input: { baseUrl: string; functionSecret: string }): Record<string, unknown> {
  return {
    type: "custom",
    name: SCHEDULE_CALLBACK_TOOL,
    url: `${input.baseUrl.replace(/\/+$/, "")}${SCHEDULE_CALLBACK_PATH}`,
    method: "POST",
    headers: { [retellFunctionSecretHeaderForWrite()]: input.functionSecret },
    // Which call this is comes from Retell's trusted `call` object, not from the arguments.
    args_at_root: false,
    speak_during_execution: false,
    speak_after_execution: true,
    timeout_ms: 8_000,
    description:
      "Book a call back when the person asks you to call them another time. Give EITHER in_minutes (for \"in twenty minutes\", \"in an hour\") OR day and time (for \"tomorrow at nine\", \"Tuesday at three thirty\"). Ask for a time if they only gave a day. It answers with the exact time booked: say that time back to them. If it says the time can't be booked, ask them for another.",
    parameters: {
      type: "object",
      properties: {
        in_minutes: { type: "integer", description: "How many minutes from now, when they said it that way. Leave out when you give day and time." },
        day: { type: "string", description: "\"today\", \"tomorrow\", a weekday name (\"tuesday\"), or a date as YYYY-MM-DD." },
        time: { type: "string", description: "The time they asked for, their local time, 24-hour HH:MM (\"15:30\" for half past three in the afternoon)." },
        note: { type: "string", description: "A few words on what the call back is about, if they said." },
      },
    },
  };
}

/** "15:30", "3:30 pm", "9am", "9" → minutes after midnight, or null. PURE. */
export function parseClock(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = value.trim().toLowerCase().replace(/\./g, "").match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  if (minute > 59) return null;
  if (m[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (m[3] === "pm" ? 12 : 0);
  } else if (hour > 23) return null;
  return hour * 60 + minute;
}

type Resolved = { ok: true; atMs: number } | { ok: false; reason: NonNullable<CallbackToolAnswer["reason"]>; note: string };

/**
 * The instant they asked for, in the business's time zone. A weekday means the next one (today
 * counts while the time is still ahead). PURE.
 */
export function resolveCallbackTime(args: Record<string, unknown>, nowMs: number, timeZone: string): Resolved {
  const maxMs = nowMs + CALLBACK_MAX_DAYS * 86_400_000;
  const within = (atMs: number): Resolved => {
    if (atMs < nowMs) return { ok: false, reason: "past", note: "That time has already passed. Ask which day and time they mean, then try again." };
    if (atMs < nowMs + CALLBACK_MIN_LEAD_MS) return { ok: false, reason: "too_soon", note: "That is too soon to call back: this call has to end first. Offer a few minutes from now, or ask for a time." };
    if (atMs > maxMs) return { ok: false, reason: "too_far", note: `A call back can be booked up to ${CALLBACK_MAX_DAYS} days ahead. Ask for a sooner day.` };
    return { ok: true, atMs };
  };

  const minutes = typeof args.in_minutes === "number" ? args.in_minutes : typeof args.in_minutes === "string" && args.in_minutes.trim() ? Number(args.in_minutes) : null;
  const hasDayOrTime = (typeof args.day === "string" && args.day.trim() !== "") || (typeof args.time === "string" && args.time.trim() !== "");
  if (minutes !== null && !hasDayOrTime) {
    if (!Number.isFinite(minutes) || minutes <= 0) return { ok: false, reason: "bad_time", note: "in_minutes must be a number of minutes from now. Ask when they'd like the call." };
    return within(nowMs + Math.round(minutes) * 60_000);
  }

  const clock = parseClock(args.time);
  if (clock === null) {
    return hasDayOrTime
      ? { ok: false, reason: "no_time", note: "A call back needs a time of day. Ask what time suits them, then try again with day and time." }
      : { ok: false, reason: "no_time", note: "Ask what day and time suits them, then try again with day and time (or in_minutes)." };
  }
  const today = localDate(new Date(nowMs), timeZone);
  const hhmm = `${String(Math.floor(clock / 60)).padStart(2, "0")}:${String(clock % 60).padStart(2, "0")}`;
  const at = (date: string): number => zonedInstant(date, hhmm, timeZone).getTime();
  const day = typeof args.day === "string" ? args.day.trim().toLowerCase() : "";

  if (day === "" || day === "today") {
    const atMs = at(today);
    // No day given and the time has gone by today: they mean tomorrow.
    return day === "" && atMs < nowMs + CALLBACK_MIN_LEAD_MS ? within(at(addDays(today, 1))) : within(atMs);
  }
  if (day === "tomorrow") return within(at(addDays(today, 1)));
  const weekday = WEEKDAYS.findIndex((w) => w === day || w.slice(0, 3) === day);
  if (weekday >= 0) {
    const todayWeekday = new Date(`${today}T12:00:00Z`).getUTCDay();
    let ahead = (weekday - todayWeekday + 7) % 7;
    if (ahead === 0 && at(today) < nowMs + CALLBACK_MIN_LEAD_MS) ahead = 7;
    return within(at(addDays(today, ahead)));
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T12:00:00Z`))) return within(at(day));
  return { ok: false, reason: "bad_time", note: "day must be \"today\", \"tomorrow\", a weekday name or a date as YYYY-MM-DD. Ask which day they mean." };
}

/** "today at 3:30 pm", "tomorrow at 9:00 am", "Tuesday, January 5 at 3:30 pm". PURE. */
export function spokenCallbackTime(atMs: number, nowMs: number, timeZone: string): string {
  const time = new Intl.DateTimeFormat("en-CA", { timeZone, hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(atMs)).replace(/\./g, "").replace(/\s+/g, " ").toLowerCase();
  const date = localDate(new Date(atMs), timeZone);
  const today = localDate(new Date(nowMs), timeZone);
  if (date === today) return `today at ${time}`;
  if (date === addDays(today, 1)) return `tomorrow at ${time}`;
  const dayText = new Intl.DateTimeFormat("en-CA", { timeZone, weekday: "long", month: "long", day: "numeric" }).format(new Date(atMs));
  return `${dayText} at ${time}`;
}

export interface RequestedCallback {
  atMs: number;
  note: string | null;
}

/** The call back asked for on a call, as stored on its row, or null. PURE. */
export function readRequestedCallback(outcome: unknown): RequestedCallback | null {
  const o = outcome && typeof outcome === "object" && !Array.isArray(outcome) ? (outcome as Record<string, unknown>).requestedCallback : null;
  if (!o || typeof o !== "object") return null;
  const r = o as Record<string, unknown>;
  if (typeof r.atMs !== "number" || !Number.isFinite(r.atMs)) return null;
  return { atMs: r.atMs, note: typeof r.note === "string" && r.note.trim() ? r.note.trim().slice(0, NOTE_MAX) : null };
}

/**
 * schedule_callback: write the time they asked for on the call in progress. A second ask on the
 * same call replaces the first (they changed their mind). Never throws.
 */
export async function requestCallback(admin: AdminClient, input: { salesCallId: string | null | undefined; args: Record<string, unknown>; nowMs?: number }): Promise<CallbackToolAnswer> {
  const nowMs = input.nowMs ?? Date.now();
  const none: CallbackToolAnswer = { ok: false, reason: "no_call", note: "A call back can't be booked on this call. Take a message with message_owner so a person can call them back, and say that is what will happen." };
  if (!input.salesCallId) return none;
  try {
    const { data } = await admin.from("sales_calls").select("id, organization_id, company_id, status, outcome").eq("id", input.salesCallId).maybeSingle();
    const row = data as { id: string; organization_id: string; company_id: string; status: string; outcome: Json | null } | null;
    if (!row || (row.status !== "placed" && row.status !== "dialing")) return none;
    const { data: company } = await admin.from("companies").select("timezone").eq("organization_id", row.organization_id).eq("id", row.company_id).maybeSingle();
    const timeZone = (company as { timezone: string | null } | null)?.timezone?.trim() || DEFAULT_TIMEZONE;
    const resolved = resolveCallbackTime(input.args, nowMs, timeZone);
    if (resolved.ok === false) return { ok: false, reason: resolved.reason, note: resolved.note };
    const note = typeof input.args.note === "string" && input.args.note.trim() ? input.args.note.replace(/\s+/g, " ").trim().slice(0, NOTE_MAX) : null;
    const existing = row.outcome && typeof row.outcome === "object" && !Array.isArray(row.outcome) ? (row.outcome as Record<string, unknown>) : {};
    const { data: written, error } = await admin
      .from("sales_calls")
      .update({ outcome: toJson({ ...existing, requestedCallback: { atMs: resolved.atMs, note, askedAtMs: nowMs } }) as Json })
      .eq("id", row.id)
      .eq("organization_id", row.organization_id)
      .in("status", ["placed", "dialing"])
      .select("id");
    if (error) throw new Error(error.message);
    if (((written ?? []) as unknown[]).length === 0) return none;
    const when = spokenCallbackTime(resolved.atMs, nowMs, timeZone);
    return { ok: true, when, note: `Booked: you will call them back ${when}. Tell them that time in your own words, thank them, and wrap up the call.` };
  } catch (err) {
    console.error(`[sales-calls] schedule_callback failed: ${err instanceof Error ? err.message : String(err)}`);
    return { ok: false, reason: "failed", note: "The call back could not be booked just now. Take a message with message_owner so a person can call them back, and say that is what will happen." };
  }
}

/** The tool route's entry: the same, on the service-role client (a Retell tool call has no session). */
export function requestCallbackForCall(input: { salesCallId: string | null | undefined; args: Record<string, unknown> }): Promise<CallbackToolAnswer> {
  return requestCallback(createSupabaseAdminClient(), input);
}
