// ─────────────────────────────────────────────────────────────────────────────
// SANCTIONED EXCEPTION #4 (Retell, continued): the inbound-call lookup runs while the
// phone is still ringing, with no user session. The company is resolved from the NUMBER
// the call came in on; the lookup is read-only and scoped to that company's contacts.
// ─────────────────────────────────────────────────────────────────────────────
/**
 * Who is calling? Answers Retell's inbound-call webhook with the dynamic variables
 * Marina's prompt reads, so a returning caller is greeted by name and boat and she picks
 * up where they left off (quote on file, date booked, deposit paid).
 *
 * Replaces a1marinecare/src/lib/retell/caller-lookup.ts and keeps its variable names
 * (greeting, caller_known, caller_first_name, caller_boat, caller_services, quote_id,
 * quote_total, quote_age, booked_window, deposit_paid, deposit_link_sent) so the agent's
 * prompt does not change at cutover.
 *
 * Strictly fail-open: every value is a string, unknown is "", and any failure answers as
 * a new caller. A slow lookup must degrade the greeting, never delay the call.
 */
import { DEFAULT_VOICE_NAME, parsePersona } from "@/server/agent/profile";
import type { RetellAdminClient } from "./tenant";

export const DEFAULT_AGENT_NAME = DEFAULT_VOICE_NAME;
/** Quotes older than this aren't "on file" for the greeting — the season has moved on. */
const QUOTE_LOOKBACK_DAYS = 120;

export interface CallerProfile {
  known: boolean;
  firstName: string;
  fullName: string;
  boat: string;
  services: string;
  quoteId: string;
  quoteTotal: string;
  quoteAgeLabel: string;
  bookedWindow: string;
  depositPaid: boolean;
  depositLinkSent: boolean;
  /**
   * What the business knows about this caller, in a few short sentences for the agent
   * ({{caller_history}}): next and last visit, open quote, what's owing, the last call.
   * Empty for a new caller.
   */
  history: string;
}

export const UNKNOWN_CALLER: CallerProfile = {
  known: false,
  firstName: "",
  fullName: "",
  boat: "",
  services: "",
  quoteId: "",
  quoteTotal: "",
  quoteAgeLabel: "",
  bookedWindow: "",
  depositPaid: false,
  depositLinkSent: false,
  history: "",
};

export interface GreetingContext {
  companyName: string;
  agentName: string;
  /** Owner-set templates from company_voice_profiles.dynamic_variables, if any. */
  greetingNew?: string | null;
  greetingReturning?: string | null;
  /** The company's IANA zone, when set — used to say a booked day and half-day. */
  timeZone?: string | null;
}

export function last10(phone: string | null | undefined): string | null {
  const d = (phone ?? "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : null;
}

/** Calendar days between two instants in a zone — "yesterday" means the date, not 24 h. */
function calendarDaysBetween(at: Date, now: Date, timeZone: string): number {
  const ymd = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  return Math.round((Date.parse(ymd(now)) - Date.parse(ymd(at))) / 86_400_000);
}

export function ageLabel(at: Date, now = new Date(), timeZone = "America/Toronto"): string {
  const days = calendarDaysBetween(at, now, timeZone);
  if (days <= 0) return "earlier today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 14) return "last week";
  return `${Math.round(days / 7)} weeks ago`;
}

/** "$672" / "$1,153.25" — the way it's written on the quote. */
export function formatDollars(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars)
    ? `$${dollars.toLocaleString("en-CA")}`
    : `$${dollars.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "Tuesday, September 29 in the morning" — how Marina says a booked slot. */
export function spokenBooking(scheduledFor: string, timeZone: string): string {
  const at = new Date(scheduledFor);
  if (!Number.isFinite(at.getTime())) return "";
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, weekday: "long", month: "long", day: "numeric" }).format(at);
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(at));
  return `${day} ${hour < 12 ? "in the morning" : "in the afternoon"}`;
}

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => vars[k] ?? "").replace(/\s{2,}/g, " ").trim();
}

/** "Thanks for calling A1 Marine Care, this is Marina." — or just "Hi, this is Marina." when the brand is unknown. */
function opener(g: GreetingContext): string {
  return g.companyName ? `Thanks for calling ${g.companyName}, this is ${g.agentName}.` : `Hi, this is ${g.agentName}.`;
}

export function greetingFor(p: CallerProfile, g: GreetingContext): string {
  const vars = {
    company_name: g.companyName,
    agent_name: g.agentName,
    caller_first_name: p.firstName,
    caller_boat: p.boat,
  };
  if (p.known) {
    if (g.greetingReturning?.trim()) return fill(g.greetingReturning, vars);
    const about = p.boat ? `are you calling about the ${p.boat}?` : "how can I help today?";
    return `${opener(g)} Hi ${p.firstName || "there"} — ${about}`;
  }
  if (g.greetingNew?.trim()) return fill(g.greetingNew, vars);
  return `${opener(g)} How can I help you today?`;
}

/** The dynamic variables Marina's prompt reads. Every value is a string. */
export function toDynamicVariables(p: CallerProfile, g: GreetingContext): Record<string, string> {
  return {
    greeting: greetingFor(p, g),
    caller_known: p.known ? "true" : "false",
    caller_first_name: p.firstName,
    caller_boat: p.boat,
    caller_services: p.services,
    quote_id: p.quoteId,
    quote_total: p.quoteTotal,
    quote_age: p.quoteAgeLabel,
    booked_window: p.bookedWindow,
    deposit_paid: p.depositPaid ? "true" : "false",
    deposit_link_sent: p.depositLinkSent ? "true" : "false",
    caller_full_name: p.fullName,
    caller_history: p.history,
  };
}

/**
 * The prompt lines that hand the agent the caller's history ({{caller_history}}) and say how
 * to use it. In the provisioned receptionist's prompt and the section job:retell-add-skills
 * adds to a hand-tuned agent.
 */
export const CALLER_HISTORY_PROMPT = [
  "What your records say about this caller (blank for a new caller): {{caller_history}}",
  "Use it like a good receptionist would: if they have a visit booked or a quote open, ask if that's what they're calling about, and don't ask for details you already have. Don't read the records out. Only mention money owing if they ask about their account or a bill, or want more work booked, and then just once, kindly. If someone says they're calling for another person, don't share that person's details.",
].join("\n");

/** Calls older than this aren't "the last call" any more. */
const LAST_CALL_LOOKBACK_DAYS = 90;
const HISTORY_MAX = 700;

export interface CallerHistoryParts {
  nextVisit?: { title: string | null; spoken: string } | null;
  lastVisit?: { title: string | null; completedAt: string } | null;
  quote?: { total: string; services: string; ageLabel: string; depositPaid: boolean; depositLinkSent: boolean } | null;
  unpaid?: Array<{ balanceCents: number; dueDate: string | null }>;
  lastCall?: { summary: string | null; at: string } | null;
}

/** "October 14" in the business's zone. */
function spokenDate(at: string, timeZone: string): string {
  const d = new Date(at.length === 10 ? `${at}T12:00:00Z` : at);
  if (!Number.isFinite(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone, month: "long", day: "numeric" }).format(d);
}

/**
 * The caller's history as short sentences for the agent. PURE. Each part is optional; the
 * whole thing stays under ~700 characters (the last call's summary is trimmed first).
 */
export function callerHistory(parts: CallerHistoryParts, now: Date, timeZone: string): string {
  const out: string[] = [];
  if (parts.nextVisit?.spoken) out.push(`Next visit booked: ${parts.nextVisit.title ? `${parts.nextVisit.title}, ` : ""}${parts.nextVisit.spoken}.`);
  if (parts.quote?.total) {
    const deposit = parts.quote.depositPaid ? ", deposit paid" : parts.quote.depositLinkSent ? ", deposit link sent but not paid yet" : "";
    out.push(`Open quote: ${parts.quote.total}${parts.quote.services ? ` for ${parts.quote.services}` : ""}, sent ${parts.quote.ageLabel}${deposit}.`);
  }
  if (parts.lastVisit?.completedAt) {
    out.push(`Last visit: ${parts.lastVisit.title || "a job"} on ${spokenDate(parts.lastVisit.completedAt, timeZone)} (${ageLabel(new Date(parts.lastVisit.completedAt), now, timeZone)}).`);
  }
  const unpaid = (parts.unpaid ?? []).filter((u) => u.balanceCents > 0);
  if (unpaid.length) {
    const total = unpaid.reduce((n, u) => n + u.balanceCents, 0);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    const dues = unpaid.map((u) => u.dueDate).filter((d): d is string => Boolean(d)).sort();
    const overdue = dues.filter((d) => d.slice(0, 10) < today);
    const when = overdue.length ? `, overdue since ${spokenDate(overdue[0], timeZone)}` : dues.length ? `, due ${spokenDate(dues[0], timeZone)}` : "";
    out.push(`Owing: ${formatDollars(total)} on ${unpaid.length === 1 ? "1 invoice" : `${unpaid.length} invoices`}${when}.`);
  }
  let text = out.join(" ");
  const summary = parts.lastCall?.summary?.replace(/\s+/g, " ").trim();
  if (parts.lastCall && summary) {
    const lead = `Last call ${ageLabel(new Date(parts.lastCall.at), now, timeZone)}: `;
    const room = HISTORY_MAX - text.length - lead.length - 2;
    if (room > 40) text = `${text}${text ? " " : ""}${lead}${summary.length > room ? `${summary.slice(0, room - 1).trimEnd()}…` : summary}${/[.!?…]$/.test(summary.slice(0, room)) ? "" : "."}`;
  }
  return text.length > HISTORY_MAX ? `${text.slice(0, HISTORY_MAX - 1).trimEnd()}…` : text;
}

/** "24 ft bowrider" from the quote's own pricing inputs. */
export function boatFromSnapshot(snapshot: unknown): string {
  const snap = (snapshot && typeof snapshot === "object" ? snapshot : {}) as {
    services?: Array<{ lengthFt?: number }>;
    hullType?: string | null;
  };
  const length = snap.services?.find((s) => typeof s.lengthFt === "number")?.lengthFt;
  const hull = snap.hullType && snap.hullType !== "other" ? snap.hullType : "boat";
  return length ? `${length} ft ${hull}` : snap.hullType && snap.hullType !== "other" ? snap.hullType : "";
}

/** "shrink wrap, winterizing": the selected lines of a quote. PURE. */
export function servicesFromLines(lines: unknown): string {
  if (!Array.isArray(lines)) return "";
  return lines
    .filter((l) => l && l.selected !== false)
    .map((l) => String(l.label ?? "").replace(/^Mobile\s+/i, "").split(" — ")[0])
    .filter(Boolean)
    .join(", ");
}

interface LookupInput {
  organizationId: string;
  companyId: string;
  phone: string | null;
  timeZone: string;
  now?: Date;
}

/** Read-only, best-effort. Any error → UNKNOWN_CALLER. */
export async function lookupCaller(admin: RetellAdminClient, input: LookupInput): Promise<CallerProfile> {
  const digits = last10(input.phone);
  if (!digits) return UNKNOWN_CALLER;
  const now = input.now ?? new Date();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = admin as any;

  try {
    const { data: contact } = await db
      .from("contacts")
      .select("id, first_name, last_name")
      .eq("organization_id", input.organizationId)
      .eq("company_id", input.companyId)
      .eq("phone_last10", digits)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!contact) return UNKNOWN_CALLER;

    const since = new Date(now.getTime() - QUOTE_LOOKBACK_DAYS * 86_400_000).toISOString();
    const callsSince = new Date(now.getTime() - LAST_CALL_LOOKBACK_DAYS * 86_400_000).toISOString();
    // History for the agent ({{caller_history}}): best-effort, each part fails on its own.
    const quiet = <T,>(p: PromiseLike<{ data: T }>): Promise<T | null> => Promise.resolve(p).then((r) => r.data ?? null, () => null);
    const historyReads = Promise.all([
      quiet<{ title: string | null; completed_at: string } | null>(
        db
          .from("bookings")
          .select("title, completed_at")
          .eq("organization_id", input.organizationId)
          .eq("company_id", input.companyId)
          .eq("contact_id", contact.id)
          .not("completed_at", "is", null)
          .order("completed_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ),
      quiet<Array<{ balance_due_cents: number | null; due_date: string | null }>>(
        db
          .from("invoices")
          .select("balance_due_cents, due_date")
          .eq("organization_id", input.organizationId)
          .eq("company_id", input.companyId)
          .eq("contact_id", contact.id)
          .is("voided_at", null)
          .not("status", "in", "(draft,void,paid)")
          .gt("balance_due_cents", 0)
          .order("due_date", { ascending: true })
          .limit(10),
      ),
      quiet<{ call_summary: string | null; created_at: string } | null>(
        db
          .from("retell_calls")
          .select("call_summary, created_at")
          .eq("organization_id", input.organizationId)
          .eq("company_id", input.companyId)
          .eq("caller_phone_last10", digits)
          .not("call_summary", "is", null)
          .gte("created_at", callsSince)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
      ),
    ]);
    const [{ data: quote }, { data: booking }] = await Promise.all([
      db
        .from("quotes")
        .select("id, subtotal_cents, deposit_paid_at, created_at, input_snapshot, line_items, status")
        .eq("organization_id", input.organizationId)
        .eq("company_id", input.companyId)
        .eq("contact_id", contact.id)
        .is("superseded_by", null)
        .not("status", "in", "(cancelled,expired,draft)")
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      db
        .from("bookings")
        .select("scheduled_for, title")
        .eq("organization_id", input.organizationId)
        .eq("company_id", input.companyId)
        .eq("contact_id", contact.id)
        .neq("status", "cancelled")
        .gte("scheduled_for", now.toISOString())
        .order("scheduled_for", { ascending: true })
        .limit(1)
        .maybeSingle(),
    ]);

    let depositLinkSent = false;
    if (quote && !quote.deposit_paid_at) {
      const { data: sent } = await db
        .from("quote_events")
        .select("id")
        .eq("quote_id", quote.id)
        .in("event_type", ["deposit_link_sent", "checkout_session_created"])
        .limit(1)
        .maybeSingle();
      depositLinkSent = Boolean(sent);
    }

    const fullName = [contact.first_name, contact.last_name].filter(Boolean).join(" ");
    const [lastVisit, unpaid, lastCall] = await historyReads;
    const bookedWindow = booking ? spokenBooking(booking.scheduled_for, input.timeZone) : "";
    const services = quote ? servicesFromLines(quote.line_items) : "";
    const quoteTotal = quote ? formatDollars(Number(quote.subtotal_cents ?? 0)) : "";
    const quoteAge = quote ? ageLabel(new Date(quote.created_at), now, input.timeZone) : "";
    const history = callerHistory(
      {
        nextVisit: bookedWindow ? { title: booking?.title ?? null, spoken: bookedWindow } : null,
        lastVisit: lastVisit ? { title: lastVisit.title, completedAt: lastVisit.completed_at } : null,
        quote: quote ? { total: quoteTotal, services, ageLabel: quoteAge, depositPaid: Boolean(quote.deposit_paid_at), depositLinkSent } : null,
        unpaid: (unpaid ?? []).map((u) => ({ balanceCents: Number(u.balance_due_cents ?? 0), dueDate: u.due_date })),
        lastCall: lastCall ? { summary: lastCall.call_summary, at: lastCall.created_at } : null,
      },
      now,
      input.timeZone,
    );
    return {
      known: true,
      firstName: contact.first_name ?? "",
      fullName,
      boat: quote ? boatFromSnapshot(quote.input_snapshot) : "",
      services: quote ? servicesFromLines(quote.line_items) : "",
      quoteId: quote?.id ?? "",
      quoteTotal: quote ? formatDollars(Number(quote.subtotal_cents ?? 0)) : "",
      quoteAgeLabel: quote ? ageLabel(new Date(quote.created_at), now, input.timeZone) : "",
      bookedWindow: booking ? spokenBooking(booking.scheduled_for, input.timeZone) : "",
      depositPaid: Boolean(quote?.deposit_paid_at),
      depositLinkSent,
      history,
    };
  } catch (err) {
    console.error("[retell:inbound] caller lookup failed:", err instanceof Error ? err.message : err);
    return UNKNOWN_CALLER;
  }
}

/** Company name + the owner's greeting templates, for the greeting line. */
export async function loadGreetingContext(
  admin: RetellAdminClient,
  companyId: string | null,
): Promise<GreetingContext> {
  const fallback: GreetingContext = { companyName: "", agentName: DEFAULT_AGENT_NAME };
  if (!companyId) return fallback;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = admin as any;
  try {
    const [{ data: company }, { data: profile }] = await Promise.all([
      db.from("companies").select("name, timezone, agent_persona").eq("id", companyId).maybeSingle(),
      db
        .from("company_voice_profiles")
        .select("brand_label, dynamic_variables")
        .eq("company_id", companyId)
        .eq("active", true)
        .limit(1)
        .maybeSingle(),
    ]);
    const dyn = (profile?.dynamic_variables && typeof profile.dynamic_variables === "object"
      ? profile.dynamic_variables
      : {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
    return {
      companyName: str(profile?.brand_label) ?? str(company?.name) ?? fallback.companyName,
      // The name the owner chose on Your AI wins; then an older per-number greeting name; then the default.
      agentName: parsePersona(company?.agent_persona).name ?? str(dyn.agent_name) ?? DEFAULT_AGENT_NAME,
      greetingNew: str(dyn.greeting_new),
      greetingReturning: str(dyn.greeting_returning),
      timeZone: str(company?.timezone),
    };
  } catch {
    return fallback;
  }
}
