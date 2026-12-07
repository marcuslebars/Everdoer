/**
 * "What your AI did" (docs/ai-value.md): the AI's work for one business over the last 7, 30 or
 * 90 days, and the money it brought in, from the records it left behind.
 *
 *   - fetchAiValueInputs — tenant-scoped reads (every query filters organization_id AND
 *     company_id) returning plain rows for the period.
 *   - computeAiValue — PURE: rows in, numbers out. The definitions are pinned by tests:
 *
 *  - Calls answered: inbound retell_calls started in the period, not from the owner's own phone
 *    (their test calls). After hours: started before 8 am, at 6 pm or later, or on a weekend, in
 *    the business's time zone. Phone time: their summed duration. Emergencies: is_urgent.
 *  - Texts: outbound message_log the AI sent (sent_by sms_agent / voice_agent, status sent);
 *    conversations: distinct contacts those went to.
 *  - Quotes: created by the AI (source phone / sms_agent, or auto_generated) in the period, with
 *    their value; approved and deposits counted when that happened in the period, whenever the
 *    quote was made.
 *  - Jobs booked: bookings the AI made (source marina / sms_agent) created in the period, not
 *    cancelled.
 *  - Outbound calls: sales calls placed in the period; reached; booked (salesOutcome "booked").
 *  - Questions to the owner: ask_owner questions in the period; answered (also when the owner
 *    replied after the caller hung up).
 *  - Work won: the approved value of AI quotes approved in the period (approved_total_cents, else
 *    total_cents), plus the price of AI bookings in the period that aren't tied to a quote (so a
 *    booked quote isn't counted twice). Deposits collected: deposits paid in the period on AI quotes.
 */
import type { AdminClient } from "@/server/services/front-desk/contracts";
import { normalizePhoneLast10 } from "@/server/services/lead-intake/matching";

export const AI_VALUE_PERIODS = [7, 30, 90] as const;
export type AiValuePeriod = (typeof AI_VALUE_PERIODS)[number];

const AI_QUOTE_SOURCES = ["phone", "sms_agent"];
const AI_BOOKING_SOURCES = ["marina", "sms_agent"];
const AI_SENDERS = ["sms_agent", "voice_agent"];
const ROW_CAP = 5_000;

type Scope = { organizationId: string; companyId: string };

export interface CallRow {
  start_timestamp: string | null;
  created_at: string;
  duration_ms: number | null;
  is_urgent: boolean | null;
  caller_phone_last10: string | null;
}
export interface TextRow {
  contact_id: string | null;
}
export interface QuoteRow {
  id: string;
  created_at: string;
  source: string | null;
  auto_generated: boolean | null;
  total_cents: number | null;
  approved_total_cents: number | null;
  approved_at: string | null;
  deposit_paid_at: string | null;
  deposit_cents: number | null;
  approved_deposit_cents: number | null;
  status: string | null;
}
export interface BookingRow {
  created_at: string;
  status: string | null;
  price_cents: number | null;
  quote_id: string | null;
}
export interface SalesCallRow {
  placed_at: string | null;
  outcome: unknown;
}
export interface QuestionRow {
  status: string;
}

export interface AiValueInputs {
  timeZone: string;
  ownerPhoneLast10: string | null;
  calls: CallRow[];
  texts: TextRow[];
  /** AI quotes (isAiQuote) created in the period, or approved / deposit paid in it. */
  quotes: QuoteRow[];
  bookings: BookingRow[];
  salesCalls: SalesCallRow[];
  questions: QuestionRow[];
}

export interface AiValue {
  days: AiValuePeriod;
  from: string;
  to: string;
  calls: { answered: number; afterHours: number; minutes: number; emergencies: number };
  texts: { sent: number; conversations: number };
  quotes: { sent: number; sentCents: number; approved: number; approvedCents: number; deposits: number; depositCents: number };
  jobsBooked: { count: number; cents: number };
  outbound: { placed: number; reached: number; booked: number };
  ownerQuestions: { asked: number; answered: number };
  /** Approved AI quotes + AI bookings not tied to a quote. */
  workWonCents: number;
  /** Phone time the AI handled, in minutes (answered + outbound). */
  phoneMinutes: number;
}

/** A quote the AI made: on a call or by text, or drafted automatically. PURE. */
export function isAiQuote(q: Pick<QuoteRow, "source" | "auto_generated">): boolean {
  return AI_QUOTE_SOURCES.includes(q.source ?? "") || q.auto_generated === true;
}

function localParts(iso: string, timeZone: string): { weekday: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { weekday: get("weekday"), hour: Number(get("hour")) };
}

/** Before 8 am, from 6 pm, or a weekend, in the business's time zone. PURE. */
export function isAfterHours(iso: string, timeZone: string): boolean {
  const { weekday, hour } = localParts(iso, timeZone);
  return weekday === "Sat" || weekday === "Sun" || hour < 8 || hour >= 18;
}

const inRange = (iso: string | null | undefined, fromMs: number, toMs: number) => {
  if (!iso) return false;
  const t = Date.parse(iso);
  return t >= fromMs && t < toMs;
};

function salesOutcome(outcome: unknown): { reached: boolean; booked: boolean } {
  const o = outcome && typeof outcome === "object" ? (outcome as Record<string, unknown>) : {};
  return { reached: o.reached === true, booked: o.salesOutcome === "booked" };
}

/** The numbers. PURE. */
export function computeAiValue(inputs: AiValueInputs, period: { days: AiValuePeriod; fromMs: number; toMs: number }): AiValue {
  const { fromMs, toMs } = period;
  const calls = inputs.calls.filter((c) => !(inputs.ownerPhoneLast10 && c.caller_phone_last10 === inputs.ownerPhoneLast10));
  const callMs = calls.reduce((sum, c) => sum + Math.max(0, c.duration_ms ?? 0), 0);

  const aiQuotes = inputs.quotes.filter(isAiQuote);
  const made = aiQuotes.filter((q) => inRange(q.created_at, fromMs, toMs));
  const approved = aiQuotes.filter((q) => inRange(q.approved_at, fromMs, toMs));
  const deposits = aiQuotes.filter((q) => inRange(q.deposit_paid_at, fromMs, toMs));
  const approvedCents = approved.reduce((sum, q) => sum + (q.approved_total_cents ?? q.total_cents ?? 0), 0);

  const booked = inputs.bookings.filter((b) => b.status !== "cancelled" && inRange(b.created_at, fromMs, toMs));
  const bookedCents = booked.reduce((sum, b) => sum + (b.price_cents ?? 0), 0);
  const bookedWithoutQuoteCents = booked.filter((b) => !b.quote_id).reduce((sum, b) => sum + (b.price_cents ?? 0), 0);

  const placed = inputs.salesCalls.filter((s) => inRange(s.placed_at, fromMs, toMs));
  const outcomes = placed.map((s) => salesOutcome(s.outcome));

  return {
    days: period.days,
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    calls: {
      answered: calls.length,
      afterHours: calls.filter((c) => isAfterHours(c.start_timestamp ?? c.created_at, inputs.timeZone)).length,
      minutes: Math.round(callMs / 60_000),
      emergencies: calls.filter((c) => c.is_urgent).length,
    },
    texts: { sent: inputs.texts.length, conversations: new Set(inputs.texts.map((t) => t.contact_id).filter(Boolean)).size },
    quotes: {
      sent: made.length,
      sentCents: made.reduce((sum, q) => sum + (q.total_cents ?? 0), 0),
      approved: approved.length,
      approvedCents,
      deposits: deposits.length,
      depositCents: deposits.reduce((sum, q) => sum + (q.approved_deposit_cents ?? q.deposit_cents ?? 0), 0),
    },
    jobsBooked: { count: booked.length, cents: bookedCents },
    outbound: { placed: placed.length, reached: outcomes.filter((o) => o.reached).length, booked: outcomes.filter((o) => o.booked).length },
    ownerQuestions: { asked: inputs.questions.length, answered: inputs.questions.filter((q) => q.status === "answered" || q.status === "expired").length },
    workWonCents: approvedCents + bookedWithoutQuoteCents,
    phoneMinutes: Math.round(callMs / 60_000),
  };
}

/** The rows for one business and period. Scoped to the organization AND company. */
export async function fetchAiValueInputs(admin: AdminClient, scope: Scope, period: { fromMs: number; toMs: number }): Promise<AiValueInputs> {
  const from = new Date(period.fromMs).toISOString();
  const to = new Date(period.toMs).toISOString();
  const org = scope.organizationId;
  const co = scope.companyId;
  const quoteCols = "id, created_at, source, auto_generated, total_cents, approved_total_cents, approved_at, deposit_paid_at, deposit_cents, approved_deposit_cents, status";
  const [company, calls, texts, quotesMade, quotesApproved, quotesPaid, bookings, salesCalls, questions] = await Promise.all([
    admin.from("companies").select("timezone, owner_phone_e164").eq("organization_id", org).eq("id", co).maybeSingle(),
    admin.from("retell_calls").select("start_timestamp, created_at, duration_ms, is_urgent, caller_phone_last10").eq("organization_id", org).eq("company_id", co).eq("direction", "inbound").gte("created_at", from).lt("created_at", to).limit(ROW_CAP),
    admin.from("message_log").select("contact_id").eq("organization_id", org).eq("company_id", co).eq("direction", "outbound").eq("status", "sent").in("sent_by", AI_SENDERS).gte("created_at", from).lt("created_at", to).limit(ROW_CAP),
    admin.from("quotes").select(quoteCols).eq("organization_id", org).eq("company_id", co).gte("created_at", from).lt("created_at", to).limit(ROW_CAP),
    admin.from("quotes").select(quoteCols).eq("organization_id", org).eq("company_id", co).gte("approved_at", from).lt("approved_at", to).limit(ROW_CAP),
    admin.from("quotes").select(quoteCols).eq("organization_id", org).eq("company_id", co).gte("deposit_paid_at", from).lt("deposit_paid_at", to).limit(ROW_CAP),
    admin.from("bookings").select("created_at, status, price_cents, quote_id").eq("organization_id", org).eq("company_id", co).in("source", AI_BOOKING_SOURCES).gte("created_at", from).lt("created_at", to).limit(ROW_CAP),
    admin.from("sales_calls").select("placed_at, outcome").eq("organization_id", org).eq("company_id", co).gte("placed_at", from).lt("placed_at", to).limit(ROW_CAP),
    admin.from("voice_owner_questions").select("status").eq("organization_id", org).eq("company_id", co).gte("created_at", from).lt("created_at", to).limit(ROW_CAP),
  ]);
  for (const r of [calls, texts, quotesMade, quotesApproved, quotesPaid, bookings, salesCalls]) if (r.error) throw r.error;
  const c = company.data as { timezone: string | null; owner_phone_e164: string | null } | null;
  const quotes = new Map<string, QuoteRow>();
  for (const q of [...(quotesMade.data ?? []), ...(quotesApproved.data ?? []), ...(quotesPaid.data ?? [])] as QuoteRow[]) if (isAiQuote(q)) quotes.set(q.id, q);
  return {
    timeZone: c?.timezone?.trim() || process.env.BUSINESS_TIMEZONE?.trim() || "America/Toronto",
    ownerPhoneLast10: normalizePhoneLast10(c?.owner_phone_e164 ?? null),
    calls: (calls.data ?? []) as CallRow[],
    texts: (texts.data ?? []) as TextRow[],
    quotes: [...quotes.values()],
    bookings: (bookings.data ?? []) as BookingRow[],
    salesCalls: (salesCalls.data ?? []) as SalesCallRow[],
    // The questions table is new; a read error there just shows none.
    questions: questions.error ? [] : ((questions.data ?? []) as QuestionRow[]),
  };
}

/** The report for the last `days` days, ending now. */
export async function getAiValue(admin: AdminClient, scope: Scope, days: AiValuePeriod, nowMs: number = Date.now()): Promise<AiValue> {
  const period = { days, fromMs: nowMs - days * 86_400_000, toMs: nowMs };
  return computeAiValue(await fetchAiValueInputs(admin, scope, period), period);
}
