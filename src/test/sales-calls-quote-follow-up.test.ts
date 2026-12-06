/**
 * Quote follow-up calls (docs/sales-calls.md → "Quote follow-ups"): the sweep that queues them,
 * the dial-time rules (quote still open, setting, consent), the call's prompt, retries and the
 * owner's result text, and "Call about this quote" from the app.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const callContactWithMarina = vi.fn();
const isRetellOutboundActive = vi.fn(() => true);
vi.mock("@/server/services/voice", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/voice")>()),
  callContactWithMarina: (...a: unknown[]) => callContactWithMarina(...a),
  isRetellOutboundActive: () => isRetellOutboundActive(),
}));
const requireReceptionistMinutes = vi.fn();
const hasReceptionistPlan = vi.fn(async () => true);
vi.mock("@/server/services/voice/minutes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/voice/minutes")>()),
  requireReceptionistMinutes: (...a: unknown[]) => requireReceptionistMinutes(...a),
  hasReceptionistPlan: (...a: unknown[]) => hasReceptionistPlan(...(a as [])),
}));
vi.mock("@/server/services/voice/company-facts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/voice/company-facts")>()),
  loadCompanyFacts: vi.fn(async () => ({ companyName: "Northshore Home", services: ["Gutter cleaning — $180"], hoursText: "Mon–Fri 8–5", serviceArea: "Midland", transferNumber: null })),
}));
const sendOwnerSms = vi.fn();
vi.mock("@/server/services/owner-channel/common", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/owner-channel/common")>()),
  sendOwnerSms: (...a: unknown[]) => sendOwnerSms(...a),
  ownerAlertGate: vi.fn(async () => "send"),
}));

import { buildSalesCallPrompt } from "@/server/services/retell/outbound-prompt";
import { placeSalesCall, recordSalesCallOutcome, type SalesCallRow } from "@/server/services/sales-calls/queue";
import { quoteCallContext, quoteOpenForFollowUp, type QuoteForCall } from "@/server/services/sales-calls/quote-call";
import { requestQuoteFollowUpFromApp, scheduleQuoteFollowUps } from "@/server/services/sales-calls/quote-follow-up";
import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

const ORG = "org-1";
const CO = "co-1";
const TZ = "America/Toronto";
// Wed 2026-10-28, EDT (UTC-4): 14:00Z = 10:00 local.
const WED_10AM = Date.parse("2026-10-28T14:00:00Z");
const HOUR = 3_600_000;

function quote(over: Partial<QuoteForCall> = {}): QuoteForCall {
  return {
    id: "q-1",
    organization_id: ORG,
    company_id: CO,
    contact_id: "ct-1",
    status: "viewed",
    sent_at: new Date(WED_10AM - 50 * HOUR).toISOString(),
    first_viewed_at: new Date(WED_10AM - 40 * HOUR).toISOString(),
    deposit_paid_at: null,
    deposit_cents: 20000,
    subtotal_cents: 115325,
    line_items: [{ label: "Mobile shrink wrap — 24 ft", selected: true }, { label: "Winterizing", selected: true }, { label: "Bottom paint", selected: false }],
    title: null,
    valid_until: null,
    expires_at: null,
    ...over,
  };
}

let db: FakeDb;

function seed(settings: Record<string, unknown> = { quoteFollowUp: true, quoteFollowUpHours: 48 }) {
  db = createFakeDb(
    {
      companies: [{ id: CO, organization_id: ORG, name: "Northshore Home", timezone: TZ, owner_phone_e164: "+17055550100", sales_call_settings: settings }],
      organizations: [{ id: ORG, platform_brand: null }],
      contacts: [
        { id: "ct-1", organization_id: ORG, company_id: CO, first_name: "Sam", last_name: "Lee", phone: "+17055550123" },
        { id: "ct-2", organization_id: ORG, company_id: CO, first_name: "Kim", last_name: null, phone: "+17055550177" },
      ],
      quotes: [quote() as unknown as Record<string, unknown>],
      voice_numbers: [{ id: "vn-1", organization_id: ORG, company_id: CO, provider: "retell", active: true, phone_e164: "+17055550001" }],
      call_consents: [],
      do_not_call: [],
      sales_calls: [],
      bookings: [],
      retell_calls: [],
    },
    { sales_calls: [["company_id", "contact_id", "status"]] },
  );
  db.onRpc(() => ({ data: true, error: null }));
}

function consent(contactId = "ct-1", last10 = "7055550123") {
  db.tables.call_consents.push({ id: `cc-${contactId}`, organization_id: ORG, company_id: CO, contact_id: contactId, phone_last10: last10, source: "form_optin", evidence: "Yes, call me", captured_at: "2026-10-20T13:00:00Z", revoked_at: null });
}

const calls = () => db.tables.sales_calls as unknown as SalesCallRow[];

beforeEach(() => {
  seed();
  process.env.RETELL_SALES_AGENT_ID = "agent_sales";
  callContactWithMarina.mockReset().mockResolvedValue({ agentCallId: "call_abc", toNumber: "+17055550123" });
  isRetellOutboundActive.mockReset().mockReturnValue(true);
  requireReceptionistMinutes.mockReset().mockResolvedValue(undefined);
  hasReceptionistPlan.mockReset().mockResolvedValue(true);
  sendOwnerSms.mockReset().mockResolvedValue({ status: "sent" });
});

afterEach(() => {
  delete process.env.RETELL_SALES_AGENT_ID;
});

describe("which quotes are worth a call", () => {
  it("sent, opened, or approved with a deposit to pay; never paid, closed or expired", () => {
    expect(quoteOpenForFollowUp(quote({ status: "sent" }), WED_10AM)).toBe(true);
    expect(quoteOpenForFollowUp(quote(), WED_10AM)).toBe(true);
    expect(quoteOpenForFollowUp(quote({ status: "approved" }), WED_10AM)).toBe(true);
    expect(quoteOpenForFollowUp(quote({ status: "approved", deposit_cents: 0 }), WED_10AM)).toBe(false);
    expect(quoteOpenForFollowUp(quote({ status: "deposit_paid" }), WED_10AM)).toBe(false);
    expect(quoteOpenForFollowUp(quote({ deposit_paid_at: "2026-10-27T00:00:00Z" }), WED_10AM)).toBe(false);
    expect(quoteOpenForFollowUp(quote({ status: "expired" }), WED_10AM)).toBe(false);
    expect(quoteOpenForFollowUp(quote({ valid_until: "2026-10-28T00:00:00Z" }), WED_10AM)).toBe(false);
  });

  it("tells the call what's on the quote, how much, when it was sent and the deposit", () => {
    expect(quoteCallContext(quote(), WED_10AM, TZ)).toEqual({
      id: "q-1",
      services: "shrink wrap, Winterizing",
      total: "$1,153.25 before HST",
      sentAgo: "2 days ago",
      viewed: true,
      approvedUnpaid: false,
      deposit: "$200",
    });
  });
});

describe("the sweep", () => {
  it("queues one follow-up for an unanswered quote whose customer agreed to calls", async () => {
    consent();
    expect(await scheduleQuoteFollowUps(db.client, WED_10AM, { force: true })).toEqual({ queued: 1 });
    expect(calls()[0]).toMatchObject({ reason: "quote_follow_up", quote_id: "q-1", contact_id: "ct-1", status: "scheduled", max_attempts: 2, note: "Quote follow-up: shrink wrap, Winterizing ($1,153.25 + HST)" });
    // Never twice for the same quote, even after the first call is done.
    calls()[0].status = "completed";
    expect(await scheduleQuoteFollowUps(db.client, WED_10AM + HOUR, { force: true })).toEqual({ queued: 0 });
  });

  it("leaves out quotes too new or too old, closed ones, and customers who can't be called", async () => {
    // No consent: nothing queued, and no "skipped" row cluttering the call list.
    expect(await scheduleQuoteFollowUps(db.client, WED_10AM, { force: true })).toEqual({ queued: 0 });
    consent();
    db.tables.do_not_call.push({ organization_id: ORG, company_id: CO, phone_last10: "7055550123", expires_at: "2029-01-01T00:00:00Z" });
    expect(await scheduleQuoteFollowUps(db.client, WED_10AM, { force: true })).toEqual({ queued: 0 });
    db.tables.do_not_call = [];
    db.tables.quotes[0].sent_at = new Date(WED_10AM - 10 * HOUR).toISOString();
    expect(await scheduleQuoteFollowUps(db.client, WED_10AM, { force: true })).toEqual({ queued: 0 });
    db.tables.quotes[0].sent_at = new Date(WED_10AM - 15 * 24 * HOUR).toISOString();
    expect(await scheduleQuoteFollowUps(db.client, WED_10AM, { force: true })).toEqual({ queued: 0 });
    db.tables.quotes[0].sent_at = new Date(WED_10AM - 50 * HOUR).toISOString();
    db.tables.quotes[0].deposit_paid_at = "2026-10-27T00:00:00Z";
    expect(await scheduleQuoteFollowUps(db.client, WED_10AM, { force: true })).toEqual({ queued: 0 });
    expect(calls()).toHaveLength(0);
  });

  it("does nothing for a business that hasn't turned it on, and runs at most every 10 minutes", async () => {
    seed({ enabled: true });
    consent();
    expect(await scheduleQuoteFollowUps(db.client, WED_10AM, { force: true })).toEqual({ queued: 0 });
    seed();
    consent();
    expect(await scheduleQuoteFollowUps(db.client, WED_10AM, { force: true })).toEqual({ queued: 1 });
    db.tables.sales_calls = [];
    expect(await scheduleQuoteFollowUps(db.client, WED_10AM + 60_000)).toEqual({ queued: 0 });
  });
});

describe("at dial time", () => {
  async function queueOne() {
    consent();
    await scheduleQuoteFollowUps(db.client, WED_10AM, { force: true });
    return calls()[0];
  }

  it("calls about the quote: what's on it, the deposit link with the quote id, no re-pricing", async () => {
    const row = await queueOne();
    expect(await placeSalesCall(db.client, row, { nowMs: WED_10AM })).toMatchObject({ status: "placed" });
    const prompt = (callContactWithMarina.mock.calls[0][2] as { sales: { prompt: string } }).sales.prompt;
    expect(prompt).toContain("sent Sam Lee a quote 2 days ago for shrink wrap, Winterizing ($1,153.25 before HST). They've opened it but haven't replied.");
    expect(prompt).toContain('send_deposit_link with quote_id "q-1"');
    expect(prompt).toContain("pay the $200 deposit");
    expect(prompt).toContain("Never change, lower or re-price the quote yourself.");
    expect(prompt).toContain("following up on the quote we sent");
    expect(prompt).toContain("Just so you know, calls are recorded.");
  });

  it.each([
    ["the deposit got paid", () => { db.tables.quotes[0].deposit_paid_at = "2026-10-28T13:00:00Z"; }, "quote_closed"],
    ["the quote was cancelled", () => { db.tables.quotes[0].status = "cancelled"; }, "quote_closed"],
    ["follow-ups were turned off", () => { db.tables.companies[0].sales_call_settings = { quoteFollowUp: false }; }, "turned_off"],
    ["they booked meanwhile", () => { db.tables.bookings.push({ id: "b1", organization_id: ORG, contact_id: "ct-1", status: "confirmed", created_at: new Date(WED_10AM + 1000).toISOString() }); }, "already_in_touch"],
    ["consent was revoked", () => { db.tables.call_consents[0].revoked_at = "2026-10-28T13:00:00Z"; }, "no_consent"],
  ])("skips when %s", async (_label, arrange, reason) => {
    const row = await queueOne();
    row.created_at = new Date(WED_10AM).toISOString();
    arrange();
    expect(await placeSalesCall(db.client, row, { nowMs: WED_10AM + 2000 })).toMatchObject({ status: "skipped", reason });
    expect(callContactWithMarina).not.toHaveBeenCalled();
    // An automatic follow-up that was skipped doesn't text the owner.
    expect(sendOwnerSms).not.toHaveBeenCalled();
  });

  it("no answer → tried again later about the same quote; the owner gets one result text at the end", async () => {
    const row = await queueOne();
    await placeSalesCall(db.client, row, { nowMs: WED_10AM });
    const first = await recordSalesCallOutcome(db.client, { salesCallId: row.id, organizationId: ORG, callId: "call_abc", callSuccessful: false, inVoicemail: false, callSummary: null, durationMs: 0, customAnalysisData: {}, nowMs: WED_10AM + 60_000 });
    expect(first.retryId).toBeTruthy();
    const retry = calls().find((r) => r.id === first.retryId)!;
    expect(retry).toMatchObject({ reason: "quote_follow_up", quote_id: "q-1", attempt: 2 });
    expect(sendOwnerSms).not.toHaveBeenCalled();
    await placeSalesCall(db.client, retry, { nowMs: WED_10AM + 3 * HOUR });
    await recordSalesCallOutcome(db.client, { salesCallId: retry.id, organizationId: ORG, callId: "call_abc", callSuccessful: true, inVoicemail: false, callSummary: "Wants to book next week.", durationMs: 120_000, customAnalysisData: { sales_outcome: "booked" }, nowMs: WED_10AM + 3 * HOUR + 60_000 });
    expect(sendOwnerSms).toHaveBeenCalledTimes(1);
    expect((sendOwnerSms.mock.calls[0][1] as { body: string }).body).toBe("Quote follow-up call - Sam Lee: booked. Wants to book next week. (2 min)");
  });
});

describe("Call about this quote (app)", () => {
  const actor = { profileId: "p-1", label: "Marcus" };

  it("calls now about the quote, even with automatic follow-ups off", async () => {
    seed({});
    consent();
    const result = await requestQuoteFollowUpFromApp(db.client, { organizationId: ORG, companyId: CO }, "q-1", { customerAsked: false }, actor, WED_10AM);
    expect(result.status).toBe("placed");
    expect(calls()[0]).toMatchObject({ reason: "quote_follow_up", quote_id: "q-1", requested_by_profile_id: "p-1", status: "placed" });
  });

  it("needs consent or the owner's word, and an open quote", async () => {
    const scope = { organizationId: ORG, companyId: CO };
    await expect(requestQuoteFollowUpFromApp(db.client, scope, "q-1", { customerAsked: false }, actor, WED_10AM)).rejects.toThrow(/hasn't agreed to automated calls/);
    const ok = await requestQuoteFollowUpFromApp(db.client, scope, "q-1", { customerAsked: true }, actor, WED_10AM);
    expect(ok.status).toBe("placed");
    expect(db.tables.call_consents[0]).toMatchObject({ source: "owner_attested", contact_id: "ct-1", evidence: "Marcus confirmed in the app that Sam Lee asked to be called about their quote." });
    db.tables.quotes[0].status = "deposit_paid";
    await expect(requestQuoteFollowUpFromApp(db.client, scope, "q-1", { customerAsked: true }, actor, WED_10AM)).rejects.toThrow(/already accepted, paid or closed/);
    await expect(requestQuoteFollowUpFromApp(db.client, { organizationId: ORG, companyId: "co-other" }, "q-1", { customerAsked: true }, actor, WED_10AM)).rejects.toThrow(/no customer/);
  });

  it("a prompt for an approved quote asks for the deposit, and one without a deposit just approves", () => {
    const base = { ownerName: "Marcus", companyName: "Northshore Home", customerName: "Sam", services: [], hoursText: null, serviceArea: null, transferNumber: null, persona: null, reason: "quote_follow_up" as const, note: null, callbackNumber: null, voicemail: "leave_message" as const, attempt: 1 };
    const approved = buildSalesCallPrompt({ ...base, quote: quoteCallContext(quote({ status: "approved" }), WED_10AM, TZ) });
    expect(approved).toContain("They approved it but haven't paid the deposit yet.");
    const noDeposit = buildSalesCallPrompt({ ...base, quote: quoteCallContext(quote({ deposit_cents: 0 }), WED_10AM, TZ) });
    expect(noDeposit).toContain('text them the link to approve the quote (send_deposit_link with quote_id "q-1")');
  });
});
