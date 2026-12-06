/**
 * The quote a follow-up call is about (docs/sales-calls.md → "Quote follow-ups"): loading it,
 * whether it's still worth a call, and what the call is told about it. Used by the queue at dial
 * time and by quote-follow-up.ts when queueing.
 */
import type { Tables } from "@/server/db/database.types";
import type { AdminClient } from "@/server/services/front-desk/contracts";
import { ageLabel, formatDollars, servicesFromLines } from "@/server/services/retell/caller-lookup";
import type { QuoteCallContext } from "@/server/services/retell/outbound-prompt";

type Scope = { organizationId: string; companyId: string };

export type QuoteForCall = Pick<
  Tables<"quotes">,
  "id" | "organization_id" | "company_id" | "contact_id" | "status" | "sent_at" | "first_viewed_at" | "deposit_paid_at" | "deposit_cents" | "subtotal_cents" | "line_items" | "title" | "valid_until" | "expires_at"
>;

export const QUOTE_COLUMNS = "id, organization_id, company_id, contact_id, status, sent_at, first_viewed_at, deposit_paid_at, deposit_cents, subtotal_cents, line_items, title, valid_until, expires_at";


export async function loadQuoteForCall(admin: AdminClient, scope: Scope, quoteId: string): Promise<QuoteForCall | null> {
  const { data } = await admin.from("quotes").select(QUOTE_COLUMNS).eq("organization_id", scope.organizationId).eq("company_id", scope.companyId).eq("id", quoteId).maybeSingle();
  return (data ?? null) as QuoteForCall | null;
}

/**
 * Still worth a call: sent or opened and not yet answered, or approved with a deposit still to
 * pay; not past its expiry. PURE.
 */
export function quoteOpenForFollowUp(quote: Pick<QuoteForCall, "status" | "deposit_paid_at" | "deposit_cents" | "valid_until" | "expires_at">, nowMs: number): boolean {
  const expiry = quote.expires_at ?? quote.valid_until;
  if (expiry && Date.parse(expiry) <= nowMs) return false;
  if (quote.deposit_paid_at) return false;
  if (quote.status === "sent" || quote.status === "viewed") return true;
  return quote.status === "approved" && quote.deposit_cents > 0;
}

/** What the call is told about the quote. PURE. */
export function quoteCallContext(quote: QuoteForCall, nowMs: number, timeZone: string): QuoteCallContext {
  return {
    id: quote.id,
    services: servicesFromLines(quote.line_items) || quote.title?.trim() || "",
    total: `${formatDollars(quote.subtotal_cents)} before HST`,
    sentAgo: quote.sent_at ? ageLabel(new Date(quote.sent_at), new Date(nowMs), timeZone) : "recently",
    viewed: Boolean(quote.first_viewed_at) || quote.status === "viewed",
    approvedUnpaid: quote.status === "approved",
    deposit: quote.deposit_cents > 0 ? formatDollars(quote.deposit_cents) : null,
  };
}

/** The call's note (what the owner sees on the call list). PURE. */
export function quoteFollowUpNote(quote: QuoteForCall): string {
  const what = servicesFromLines(quote.line_items) || quote.title?.trim() || "their quote";
  return `Quote follow-up: ${what} (${formatDollars(quote.subtotal_cents)} + HST)`.slice(0, 400);
}

