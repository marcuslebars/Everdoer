/**
 * Quote follow-up calls (docs/sales-calls.md → "Quote follow-ups"): the AI calls a customer whose
 * quote has sat unanswered, to answer questions and help them book or pay the deposit.
 *
 *   - Automatic: when the business turns it on (sales_call_settings.quoteFollowUp), the scheduler
 *     queues one call per quote `quoteFollowUpHours` after it was sent, for customers who agreed to
 *     automated calls and aren't on the do-not-call list (scheduleQuoteFollowUps).
 *   - From the app: "Call about this quote" on a quote (requestQuoteFollowUpFromApp), whether or
 *     not automatic follow-ups are on; the owner can confirm the customer asked to be called.
 *
 * Both are `quote_follow_up` rows in the sales-call queue, so every dial-time rule applies
 * (queue.ts → decideDial): consent, do-not-call, calling hours, daily cap, minutes, and that the
 * quote is still open.
 */
import { ValidationError } from "@/server/organizations/context";
import type { AdminClient } from "@/server/services/front-desk/contracts";
import { DEFAULT_TIMEZONE } from "@/server/services/owner-channel/common";
import { requireReceptionistMinutes } from "@/server/services/voice/minutes";

import { aiCallAvailability, type AiCallScope } from "./app-request";
import { findCallConsent, isDoNotCall } from "./compliance";
import { startOwnerSalesCall, type StartOwnerSalesCallResult } from "./owner-request";
import { scheduleSalesCall } from "./queue";
import { loadQuoteForCall, QUOTE_COLUMNS, quoteFollowUpNote, quoteOpenForFollowUp, type QuoteForCall } from "./quote-call";
import { parseSalesCallSettings } from "./settings";

/** Quotes older than this aren't followed up automatically (the customer has moved on). */
export const QUOTE_FOLLOW_UP_MAX_AGE_DAYS = 14;
/** Quotes queued per company per sweep. */
const PER_COMPANY = 10;
/** The sweep looks for new quotes to follow up at most this often. */
export const QUOTE_SWEEP_EVERY_MS = 10 * 60_000;

let lastSweepMs = 0;

/**
 * Queue automatic follow-ups (scheduler, every tick; does the work at most every 10 minutes).
 * For each business with quote follow-ups on: quotes sent `quoteFollowUpHours`–14 days ago, still
 * open, whose customer agreed to automated calls and isn't on the do-not-call list, and that
 * haven't had an automatic follow-up yet. Never throws.
 */
export async function scheduleQuoteFollowUps(admin: AdminClient, nowMs: number = Date.now(), options: { force?: boolean } = {}): Promise<{ queued: number }> {
  if (!options.force && nowMs - lastSweepMs < QUOTE_SWEEP_EVERY_MS) return { queued: 0 };
  lastSweepMs = nowMs;
  let queued = 0;
  try {
    const { data: companies } = await admin.from("companies").select("id, organization_id, sales_call_settings").contains("sales_call_settings", { quoteFollowUp: true });
    for (const company of (companies ?? []) as Array<{ id: string; organization_id: string; sales_call_settings: unknown }>) {
      const settings = parseSalesCallSettings(company.sales_call_settings);
      if (!settings.quoteFollowUp) continue;
      const scope = { organizationId: company.organization_id, companyId: company.id };
      const { data: quotes } = await admin
        .from("quotes")
        .select(QUOTE_COLUMNS)
        .eq("organization_id", scope.organizationId)
        .eq("company_id", scope.companyId)
        .in("status", ["sent", "viewed", "approved"])
        .is("deposit_paid_at", null)
        .not("contact_id", "is", null)
        .lte("sent_at", new Date(nowMs - settings.quoteFollowUpHours * 3_600_000).toISOString())
        .gte("sent_at", new Date(nowMs - QUOTE_FOLLOW_UP_MAX_AGE_DAYS * 86_400_000).toISOString())
        .order("sent_at", { ascending: true })
        .limit(PER_COMPANY * 3);
      let forCompany = 0;
      for (const quote of (quotes ?? []) as QuoteForCall[]) {
        if (forCompany >= PER_COMPANY) break;
        if (!quote.contact_id || !quoteOpenForFollowUp(quote, nowMs)) continue;
        const { data: earlier } = await admin.from("sales_calls").select("id").eq("organization_id", scope.organizationId).eq("quote_id", quote.id).eq("reason", "quote_follow_up").limit(1);
        if (((earlier ?? []) as unknown[]).length > 0) continue;
        const { data: contact } = await admin.from("contacts").select("id, phone").eq("organization_id", scope.organizationId).eq("company_id", scope.companyId).eq("id", quote.contact_id).maybeSingle();
        const c = contact as { id: string; phone: string | null } | null;
        if (!c?.phone) continue;
        // Only customers who can be called: no row at all for the rest, so the call list stays clean.
        if (await isDoNotCall(admin, scope, c.phone, nowMs)) continue;
        if (!(await findCallConsent(admin, scope, c))) continue;
        const row = await scheduleSalesCall(admin, {
          scope,
          contactId: c.id,
          reason: "quote_follow_up",
          quoteId: quote.id,
          runAtMs: nowMs,
          maxAttempts: Math.min(settings.maxAttempts, 2),
          note: quoteFollowUpNote(quote),
        }).catch((err: unknown) => {
          // A unique-index race with another worker queued it already.
          if ((err as { code?: string }).code === "23505") return "already_open" as const;
          throw err;
        });
        if (row === "already_open") continue;
        queued += 1;
        forCompany += 1;
      }
    }
  } catch (err) {
    console.error("[quote-follow-up] sweep failed:", err instanceof Error ? err.message : err);
  }
  return { queued };
}

/** For tests: let the next sweep run right away. */
export function resetQuoteSweepClock(): void {
  lastSweepMs = 0;
}

/**
 * "Call about this quote" from the app. The route has checked the user may act for this
 * organization and can see the quote; everything here is scoped to that organization + company.
 * Throws ValidationError for the user.
 */
export async function requestQuoteFollowUpFromApp(
  admin: AdminClient,
  scope: AiCallScope,
  quoteId: string,
  request: { customerAsked: boolean },
  actor: { profileId: string; label: string },
  nowMs: number = Date.now(),
): Promise<Extract<StartOwnerSalesCallResult, { ok: true }>> {
  const availability = await aiCallAvailability(admin, scope.organizationId);
  if (availability !== "enabled") throw new ValidationError(availability === "not_set_up" ? "AI calls aren't set up on this account yet." : "AI calls are on the Front Desk plan.");
  try {
    await requireReceptionistMinutes(admin, scope.organizationId);
  } catch (err) {
    throw new ValidationError(err instanceof Error ? err.message : "This month's AI minutes are used up.");
  }
  const quote = await loadQuoteForCall(admin, scope, quoteId);
  if (!quote?.contact_id) throw new ValidationError("That quote has no customer to call.");
  if (!quoteOpenForFollowUp(quote, nowMs)) throw new ValidationError("That quote is already accepted, paid or closed.");
  const [{ data: contact }, { data: company }] = await Promise.all([
    admin.from("contacts").select("id, first_name, last_name").eq("organization_id", scope.organizationId).eq("company_id", scope.companyId).eq("id", quote.contact_id).maybeSingle(),
    admin.from("companies").select("timezone").eq("organization_id", scope.organizationId).eq("id", scope.companyId).maybeSingle(),
  ]);
  const k = contact as { id: string; first_name: string | null; last_name: string | null } | null;
  if (!k) throw new ValidationError("That quote's customer isn't in this business any more.");
  const who = [k.first_name, k.last_name].filter(Boolean).join(" ").trim() || "this customer";
  const timeZone = (company as { timezone: string | null } | null)?.timezone?.trim() || DEFAULT_TIMEZONE;
  const result = await startOwnerSalesCall(admin, {
    scope: { ...scope, timeZone },
    contactId: k.id,
    who,
    instructions: null,
    quoteId: quote.id,
    note: quoteFollowUpNote(quote),
    customerAsked: request.customerAsked,
    consentEvidence: `${actor.label} confirmed in the app that ${who} asked to be called about their quote.`,
    consentRef: `app:${actor.profileId}`,
    runAtMs: null,
    requestedByProfileId: actor.profileId,
    claimedBy: "app",
    nowMs,
  });
  if (!result.ok) {
    throw new ValidationError(result.status === "no_consent" ? `${who} hasn't agreed to automated calls. Tick the box only if they asked you to call them.` : result.message);
  }
  return result;
}
