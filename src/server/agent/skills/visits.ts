/**
 * Moving or cancelling a visit on the phone (docs/front-desk-ai.md → "Moving or
 * cancelling a visit"): "can you move my wrap to Thursday?"
 *
 *   my_visits    — the caller's upcoming visits, and whether each can be moved or cancelled.
 *   visit_times  — open times a visit can move to (the business's booking windows or slots).
 *   move_visit   — move it to one of those times.
 *   cancel_visit — cancel it (the owner gets a follow-up task).
 *
 * The same rules as the customer's own visit link (/v/{token}, services/visits/public.ts), which
 * does the moving and cancelling: the business's visit settings (moving / cancelling allowed, the
 * cut-off before a visit), only offered open times, and the owner notified on every change.
 *
 * Whose visits: only bookings of contacts at this business with the caller's number (caller ID on
 * the call). The model passes a visit id from my_visits; it's checked
 * against that again on every call. After a change the customer gets a text at the number on file,
 * so the real customer always hears about it.
 */
import type { Tables } from "@/server/db/database.types";
import { normalizePhoneLast10 } from "@/server/services/lead-intake/matching";
import { companyTimeZone, loadCompanyForInvoice } from "@/server/services/invoices/common";
import { quotePublicBaseUrlFor } from "@/server/services/quotes/config";
import { cancelVisit, getOpenTimes, rescheduleVisit, VisitConflictError, VisitNotFoundError, type OpenTime } from "@/server/services/visits/public";
import { parseVisitSettings, visitActions, visitLabels } from "@/server/services/visits/rules";
import { deliverMessage } from "@/server/services/workflow-engine/messaging";

import { str, type Skill, type SkillContext } from "./types";

type Booking = Pick<Tables<"bookings">, "id" | "contact_id" | "title" | "status" | "scheduled_for" | "duration_minutes" | "en_route_at" | "started_at" | "customer_confirmed_at" | "manage_token" | "window_key">;
const BOOKING_COLUMNS = "id, contact_id, title, status, scheduled_for, duration_minutes, en_route_at, started_at, customer_confirmed_at, manage_token, window_key";
const MAX_TIMES = 8;
const CLOSED = new Set(["cancelled", "completed", "no_show"]);

const facts = (b: Booking) => ({
  status: b.status,
  scheduledFor: b.scheduled_for,
  durationMinutes: b.duration_minutes,
  enRouteAt: b.en_route_at,
  startedAt: b.started_at,
  customerConfirmedAt: b.customer_confirmed_at,
});

/** The caller's contacts at this business (by their number). */
async function callerContacts(ctx: SkillContext): Promise<Array<{ id: string; phone: string | null }>> {
  const last10 = normalizePhoneLast10(ctx.caller.phone);
  if (!last10) return [];
  const { data } = await ctx.admin
    .from("contacts")
    .select("id, phone")
    .eq("organization_id", ctx.scope.organizationId)
    .eq("company_id", ctx.scope.companyId)
    .eq("phone_last10", last10)
    .limit(10);
  return (data ?? []) as Array<{ id: string; phone: string | null }>;
}

async function upcoming(ctx: SkillContext, contactIds: string[]): Promise<Booking[]> {
  if (contactIds.length === 0) return [];
  const { data } = await ctx.admin
    .from("bookings")
    .select(BOOKING_COLUMNS)
    .eq("organization_id", ctx.scope.organizationId)
    .eq("company_id", ctx.scope.companyId)
    .in("contact_id", contactIds)
    .gte("scheduled_for", new Date(ctx.nowMs - 2 * 3_600_000).toISOString())
    .order("scheduled_for", { ascending: true })
    .limit(20);
  return ((data ?? []) as Booking[]).filter((b) => !CLOSED.has(b.status)).slice(0, 5);
}

/** One of the caller's own upcoming visits, or null. */
async function callerVisit(ctx: SkillContext, visitId: string | null): Promise<{ booking: Booking; phone: string | null } | null> {
  if (!visitId) return null;
  const contacts = await callerContacts(ctx);
  const booking = (await upcoming(ctx, contacts.map((c) => c.id))).find((b) => b.id === visitId) ?? null;
  if (!booking?.manage_token) return null;
  return { booking, phone: contacts.find((c) => c.id === booking.contact_id)?.phone ?? ctx.caller.phone };
}

async function businessContext(ctx: SkillContext) {
  const company = await loadCompanyForInvoice(ctx.admin, ctx.scope.organizationId, ctx.scope.companyId);
  const { data } = await ctx.admin.from("companies").select("visit_settings, quote_public_base_url").eq("organization_id", ctx.scope.organizationId).eq("id", ctx.scope.companyId).maybeSingle();
  const row = data as { visit_settings?: unknown; quote_public_base_url?: string | null } | null;
  return {
    name: (company as { name?: string } | null)?.name ?? "We",
    timeZone: companyTimeZone(company),
    settings: parseVisitSettings(row?.visit_settings),
    // The customer's own visit page, as in reminders (docs/confirm-reschedule.md).
    linkBase: quotePublicBaseUrlFor(row),
  };
}

/** "Thursday, December 10 at 9:00 a.m." PURE. */
function whenLabel(b: Pick<Booking, "scheduled_for">, timeZone: string): string {
  const l = visitLabels(b.scheduled_for, timeZone);
  return `${l.date} at ${l.time}`;
}

const NOT_YOURS = "I can't find that visit under your number. Let me take a message so the team can sort it out.";

async function textCustomer(ctx: SkillContext, to: string | null, contactId: string | null, body: string): Promise<void> {
  if (!to) return;
  try {
    await deliverMessage({
      context: { organizationId: ctx.scope.organizationId, actorProfileId: null, supabase: ctx.admin },
      channel: "sms",
      to,
      body,
      companyId: ctx.scope.companyId,
      contactId,
      // A confirmation of the change they just asked for: not marketing (opt-outs are honoured by the carrier).
      consentContact: null,
    });
  } catch (err) {
    console.error("[visits skill] confirmation text failed:", err instanceof Error ? err.message : err);
  }
}

export const myVisits: Skill = {
  name: "my_visits",
  description: "The caller's upcoming visits (booked jobs), and whether each can be moved or cancelled. Use when they want to check, move or cancel a visit.",
  parameters: { type: "object", properties: {} },
  channels: ["voice"],
  voice: { speakDuring: "Say you're pulling up their visits.", timeoutMs: 8_000 },
  async run(ctx) {
    const contacts = await callerContacts(ctx);
    const visits = await upcoming(ctx, contacts.map((c) => c.id));
    if (visits.length === 0) return { ok: true, visits: [], say: "I don't see an upcoming visit under this number. Is it booked under a different number or name?" };
    const biz = await businessContext(ctx);
    return {
      ok: true,
      visits: visits.map((b) => {
        const can = visitActions(facts(b), biz.settings, ctx.nowMs);
        return { visit_id: b.id, what: b.title, when: whenLabel(b, biz.timeZone), can_move: can.canReschedule, can_cancel: can.canCancel, if_not: can.lockedReason };
      }),
      how_to_use: "Say what's booked in a few words. Moving: call visit_times, offer two or three, then move_visit with the one they pick. Cancelling: confirm they want to cancel first, then cancel_visit. If it can't be changed (can_move / can_cancel false), say why (if_not) and offer to take a message.",
    };
  },
};

export const visitTimes: Skill = {
  name: "visit_times",
  description: "Open times a visit can move to. Pass the visit_id from my_visits, and on_or_after (YYYY-MM-DD) when they want a particular day or later.",
  parameters: {
    type: "object",
    properties: {
      visit_id: { type: "string", description: "From my_visits." },
      on_or_after: { type: "string", description: "Optional YYYY-MM-DD: only times on or after this day." },
    },
    required: ["visit_id"],
  },
  channels: ["voice"],
  voice: { speakDuring: "Say you're checking the calendar.", timeoutMs: 10_000 },
  async run(ctx, input) {
    const found = await callerVisit(ctx, str(input.visit_id, 64));
    if (!found) return { ok: false, reason: "not_found", say: NOT_YOURS };
    const after = str(input.on_or_after, 10);
    let times: OpenTime[];
    try {
      times = await getOpenTimes(found.booking.manage_token as string, new Date(ctx.nowMs));
    } catch (err) {
      if (err instanceof VisitNotFoundError) return { ok: false, reason: "not_found", say: NOT_YOURS };
      throw err;
    }
    const picked = (after && /^\d{4}-\d{2}-\d{2}$/.test(after) ? times.filter((t) => t.day >= after) : times).slice(0, MAX_TIMES);
    if (picked.length === 0) {
      return { ok: true, times: [], say: times.length ? "I don't see an opening from that day. Want me to check earlier, or take a message for the team?" : "I can't move this one myself. Let me take a message and the team will sort out a new time." };
    }
    return { ok: true, times: picked.map((t) => ({ starts_at: t.startsAt, window_key: t.windowKey, label: `${t.dayLabel}, ${t.label}` })), how_to_use: "Offer two or three of these in plain words. Pass the starts_at (and window_key) of the one they pick to move_visit." };
  },
};

export const moveVisit: Skill = {
  name: "move_visit",
  description: "Move the caller's visit to one of the times visit_times gave. Only after they've picked one.",
  parameters: {
    type: "object",
    properties: {
      visit_id: { type: "string", description: "From my_visits." },
      starts_at: { type: "string", description: "The starts_at of the time they picked, exactly as visit_times gave it." },
      window_key: { type: "string", description: "The window_key of that time, if it had one." },
    },
    required: ["visit_id", "starts_at"],
  },
  channels: ["voice"],
  voice: { speakDuring: "Say you're moving it now.", timeoutMs: 12_000 },
  async run(ctx, input) {
    const found = await callerVisit(ctx, str(input.visit_id, 64));
    if (!found) return { ok: false, reason: "not_found", say: NOT_YOURS };
    const startsAt = str(input.starts_at, 40);
    if (!startsAt || Number.isNaN(Date.parse(startsAt))) return { ok: false, reason: "no_time", say: "Which time works for you?" };
    const biz = await businessContext(ctx);
    try {
      const view = await rescheduleVisit(found.booking.manage_token as string, { startsAt: new Date(startsAt).toISOString(), windowKey: str(input.window_key, 32) }, new Date(ctx.nowMs));
      const when = `${view.date}${view.windowLabel ? `, ${view.windowLabel}` : ` at ${view.time}`}`;
      await textCustomer(ctx, found.phone, found.booking.contact_id, `${biz.name}: your ${view.title} is moved to ${when}. To change it again: ${biz.linkBase}/v/${found.booking.manage_token}`);
      return { ok: true, moved: true, new_time: when, say: `Done — your ${view.title} is moved to ${when}. I've texted you the details.` };
    } catch (err) {
      if (err instanceof VisitConflictError) return { ok: false, reason: "conflict", say: `${err.message} Want me to check other times?` };
      throw err;
    }
  },
};

export const cancelVisitSkill: Skill = {
  name: "cancel_visit",
  description: "Cancel the caller's visit. Only after they've clearly confirmed they want to cancel (offer to move it first).",
  parameters: {
    type: "object",
    properties: {
      visit_id: { type: "string", description: "From my_visits." },
      reason: { type: "string", description: "Why, in their words, if they said." },
    },
    required: ["visit_id"],
  },
  channels: ["voice"],
  voice: { speakDuring: "Say you're cancelling it now.", timeoutMs: 12_000 },
  async run(ctx, input) {
    const found = await callerVisit(ctx, str(input.visit_id, 64));
    if (!found) return { ok: false, reason: "not_found", say: NOT_YOURS };
    const biz = await businessContext(ctx);
    try {
      const view = await cancelVisit(found.booking.manage_token as string, { reason: str(input.reason, 500) }, new Date(ctx.nowMs));
      await textCustomer(ctx, found.phone, found.booking.contact_id, `${biz.name}: your ${view.title} on ${view.date} is cancelled. Reply here any time to book again.`);
      return { ok: true, cancelled: true, say: `That's cancelled, and I've let the team know. I've texted you a confirmation. Anything else I can help with?` };
    } catch (err) {
      if (err instanceof VisitConflictError) return { ok: false, reason: "conflict", say: `${err.message} I'll take a message so the team can help.` };
      throw err;
    }
  },
};
