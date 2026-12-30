/**
 * Sales calls (docs/sales-calls.md): settings, the calling window, consent + do-not-call,
 * speed-to-lead queuing, the dial-time rules, placing on the sales agent, outcomes + retries +
 * owner texts, the owner-requested flow, the sales prompt / agent, and outbound tool requests.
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

import { UsageCapExceeded } from "@/server/organizations/context";
import { parseRetellFunctionBody } from "@/server/services/retell/functions";
import { buildSalesCallPrompt, salesOpeningLine } from "@/server/services/retell/outbound-prompt";
import { parseClock, readRequestedCallback, requestCallback, resolveCallbackTime, spokenCallbackTime } from "@/server/services/sales-calls/callback-request";
import { buildEverdoerDemoCallPrompt } from "@/server/services/sales-calls/everdoer-callback";
import { addDoNotCall, callingWindow, findCallConsent, isDoNotCall, nextCallableAt, recordCallConsent } from "@/server/services/sales-calls/compliance";
import { executeSalesCallCommand, salesCallProposal } from "@/server/services/sales-calls/owner-request";
import { aiCallResultLine, cancelAiCallFromApp, getAiCallView, requestAiCallFromApp } from "@/server/services/sales-calls/app-request";
import {
  askedForThisTime,
  askedForACallNow,
  cleanInstructions,
  pickedUpThenHungUp,
  placeSalesCall,
  processDueSalesCalls,
  readSalesAnalysis,
  recordSalesCallOutcome,
  salesCallResultText,
  scheduleSalesCall,
  tomorrowsOpening,
  type SalesCallRow,
} from "@/server/services/sales-calls/queue";
import { applySalesCallPatch, DEFAULT_SALES_CALL_SETTINGS, parseSalesCallSettings } from "@/server/services/sales-calls/settings";
import { leadNote, maybeScheduleSpeedToLead } from "@/server/services/sales-calls/speed-to-lead";
import type { LeadEnvelope } from "@/server/services/lead-intake/envelope";
import { buildPublicFormEnvelope, callConsentText } from "@/server/services/lead-intake/public-form-envelope";
import { buildSalesAgentConfig, describeLiveSalesAgent, describeVoices, ensureSalesAgent, SALES_AGENT_S2S_VOICE, SALES_TOOL_NAMES, validVoiceSpeed } from "@/server/services/voice/sales-agent";
import { firstNameOf, resolveOwnerName } from "@/server/agent/profile";
import { effectiveVoiceForProfile } from "@/server/services/company-voice-profiles";
import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

const ORG = "org-1";
const CO = "co-1";
const scope = { organizationId: ORG, companyId: CO };
const TZ = "America/Toronto";
// Wed 2026-10-28, EDT (UTC-4): 14:00Z = 10:00 local.
const WED_10AM = Date.parse("2026-10-28T14:00:00Z");

function seed(extra: Record<string, Array<Record<string, unknown>>> = {}): FakeDb {
  return createFakeDb(
    {
      companies: [{ id: CO, organization_id: ORG, name: "Northshore Home", timezone: TZ, owner_phone_e164: "+17055550100", sales_call_settings: { enabled: true, delayMinutes: 5, maxAttempts: 2, retryMinutes: 120 } }],
      organizations: [{ id: ORG, platform_brand: null }],
      contacts: [
        { id: "ct-1", organization_id: ORG, company_id: CO, first_name: "Sam", last_name: "Lee", phone: "+17055550123" },
        { id: "ct-2", organization_id: ORG, company_id: CO, first_name: "Kim", last_name: null, phone: "(705) 555-0177" },
      ],
      voice_numbers: [{ id: "vn-1", organization_id: ORG, company_id: CO, provider: "retell", active: true, phone_e164: "+17055550001" }],
      call_consents: [],
      do_not_call: [],
      sales_calls: [],
      bookings: [],
      retell_calls: [],
      ...extra,
    },
    { sales_calls: [["company_id", "contact_id", "status"]] },
  );
}

let db: FakeDb;

function consent(contactId = "ct-1", last10 = "7055550123") {
  db.tables.call_consents.push({ id: `cc-${contactId}`, organization_id: ORG, company_id: CO, contact_id: contactId, phone_last10: last10, source: "form_optin", evidence: "Yes, call me", captured_at: "2026-10-28T13:00:00Z", revoked_at: null });
}

function queued(over: Partial<SalesCallRow> = {}): SalesCallRow {
  const row = {
    id: `sc-${db.tables.sales_calls.length + 1}`,
    organization_id: ORG,
    company_id: CO,
    contact_id: "ct-1",
    reason: "speed_to_lead",
    status: "scheduled",
    run_at: new Date(WED_10AM).toISOString(),
    attempt: 1,
    max_attempts: 2,
    requested_by_phone: null,
    note: "Gutter cleaning",
    instructions: null,
    requested_by_profile_id: null,
    raw_lead_id: "lead-1",
    claimed_at: null,
    claimed_by: null,
    retell_call_id: null,
    placed_at: null,
    outcome: null,
    skip_reason: null,
    last_error: null,
    owner_notified_at: null,
    created_at: "2026-10-28T13:55:00Z",
    updated_at: "2026-10-28T13:55:00Z",
    ...over,
  } as SalesCallRow;
  db.tables.sales_calls.push(row as unknown as Record<string, unknown>);
  return row;
}

function rowOf(id: string) {
  return db.tables.sales_calls.find((r) => r.id === id) as Record<string, unknown>;
}

beforeEach(() => {
  db = seed();
  process.env.RETELL_SALES_AGENT_ID = "agent_sales";
  callContactWithMarina.mockReset().mockResolvedValue({ agentCallId: "call_abc", toNumber: "+17055550123" });
  isRetellOutboundActive.mockReset().mockReturnValue(true);
  requireReceptionistMinutes.mockReset().mockResolvedValue(undefined);
  hasReceptionistPlan.mockReset().mockResolvedValue(true);
  sendOwnerSms.mockReset().mockResolvedValue({ status: "sent" });
  db.onRpc(() => ({ data: true, error: null }));
});

afterEach(() => {
  delete process.env.RETELL_SALES_AGENT_ID;
});

describe("settings", () => {
  it("defaults off and clamps every number", () => {
    expect(parseSalesCallSettings(null)).toEqual(DEFAULT_SALES_CALL_SETTINGS);
    expect(parseSalesCallSettings({ enabled: "yes", delayMinutes: 0, maxAttempts: 9, retryMinutes: 5, dailyCap: 1e6, voicemail: "hang_up", junk: 1 })).toEqual({
      enabled: false,
      delayMinutes: 1,
      maxAttempts: 3,
      retryMinutes: 30,
      dailyCap: 200,
      voicemail: "hang_up",
      anyTime: false,
      quoteFollowUp: false,
      quoteFollowUpHours: 48,
    });
    expect(parseSalesCallSettings({ quoteFollowUp: true, quoteFollowUpHours: 1 })).toMatchObject({ quoteFollowUp: true, quoteFollowUpHours: 4 });
    expect(parseSalesCallSettings({ quoteFollowUp: "yes", quoteFollowUpHours: 9999 })).toMatchObject({ quoteFollowUp: false, quoteFollowUpHours: 336 });
    expect(applySalesCallPatch(DEFAULT_SALES_CALL_SETTINGS, { enabled: true, delayMinutes: 10, maxAttempts: undefined })).toMatchObject({ enabled: true, delayMinutes: 10, maxAttempts: 2 });
    expect(parseSalesCallSettings({ anyTime: "true" }).anyTime).toBe(false); // only a real true turns it on
    expect(applySalesCallPatch(DEFAULT_SALES_CALL_SETTINGS, { anyTime: true }).anyTime).toBe(true);
  });
});

describe("calling window (CRTC hours, company time zone)", () => {
  const at = (iso: string) => Date.parse(iso);
  it("weekdays 9:00-21:30 and weekends 10:00-18:00, with a 15-minute end margin", () => {
    expect(callingWindow(at("2026-10-28T13:00:00Z"), TZ).open).toBe(true); // Wed 9:00
    expect(callingWindow(at("2026-10-28T12:59:00Z"), TZ)).toEqual({ open: false, nextOpenMs: at("2026-10-28T13:00:00Z") }); // Wed 8:59 → 9:00
    expect(callingWindow(at("2026-10-29T01:20:00Z"), TZ)).toEqual({ open: false, nextOpenMs: at("2026-10-29T13:00:00Z") }); // Wed 21:20 → Thu 9:00
    expect(callingWindow(at("2026-10-31T01:20:00Z"), TZ)).toEqual({ open: false, nextOpenMs: at("2026-10-31T14:00:00Z") }); // Fri 21:20 → Sat 10:00
    expect(callingWindow(at("2026-10-29T01:10:00Z"), TZ).open).toBe(true); // Wed 21:10 (before the 21:15 cut-off)
    expect(callingWindow(at("2026-10-31T13:30:00Z"), TZ).open).toBe(false); // Sat 9:30
    expect(callingWindow(at("2026-10-31T21:50:00Z"), TZ)).toEqual({ open: false, nextOpenMs: at("2026-11-01T15:00:00Z") }); // Sat 17:50 → Sun 10:00 EST (DST ends)
    expect(callingWindow(at("2026-11-01T17:00:00Z"), TZ).open).toBe(true); // Sun 12:00
  });

  it("nextCallableAt keeps an open time and tomorrowsOpening skips to the next day's start", () => {
    expect(nextCallableAt(WED_10AM, TZ)).toBe(WED_10AM);
    expect(tomorrowsOpening(WED_10AM, TZ)).toBe(at("2026-10-29T13:00:00Z"));
    expect(tomorrowsOpening(at("2026-10-30T14:00:00Z"), TZ)).toBe(at("2026-10-31T14:00:00Z")); // Fri → Sat 10:00
  });
});

describe("consent + do-not-call", () => {
  it("consent is for the contact's CURRENT number", async () => {
    await recordCallConsent(db.client, { scope, contactId: "ct-1", phone: "+1 705 555 0123", source: "form_optin", evidence: "  Yes,   call me  ", sourceRef: "lead-1" });
    expect(db.tables.call_consents[0]).toMatchObject({ phone_last10: "7055550123", evidence: "Yes, call me", source_ref: "lead-1" });
    expect(await findCallConsent(db.client, scope, { id: "ct-1", phone: "+17055550123" })).not.toBeNull();
    expect(await findCallConsent(db.client, scope, { id: "ct-1", phone: "+14165550000" })).toBeNull();
    expect(await recordCallConsent(db.client, { scope, contactId: "ct-1", phone: "123", source: "form_optin", evidence: "x" })).toBeNull();
  });

  it("a do-not-call request revokes consent, cancels waiting calls, and expires", async () => {
    consent();
    queued();
    await addDoNotCall(db.client, { scope, phone: "+17055550123", source: "call", contactId: "ct-1", nowMs: WED_10AM });
    expect(await isDoNotCall(db.client, scope, "705-555-0123", WED_10AM)).toBe(true);
    expect(await isDoNotCall(db.client, scope, "705-555-0123", Date.parse("2030-01-01T00:00:00Z"))).toBe(false);
    expect(db.tables.call_consents[0].revoked_at).toBeTruthy();
    expect(db.tables.sales_calls[0]).toMatchObject({ status: "cancelled", skip_reason: "do_not_call" });
    // A repeat request renews the entry (one row), even after it expired.
    db.tables.do_not_call[0].expires_at = "2026-01-01T00:00:00Z";
    await addDoNotCall(db.client, { scope, phone: "+17055550123", source: "owner", nowMs: WED_10AM });
    expect(db.tables.do_not_call).toHaveLength(1);
    expect(Date.parse(String(db.tables.do_not_call[0].expires_at))).toBeGreaterThan(Date.parse("2029-11-01T00:00:00Z"));
    expect(await isDoNotCall(db.client, scope, "705-555-0123", WED_10AM)).toBe(true);
  });
});

describe("speed-to-lead", () => {
  function envelope(over: Partial<LeadEnvelope> = {}, granted = true): LeadEnvelope {
    return {
      schemaVersion: 1,
      source: "public_form",
      sourceSite: "northshore",
      formType: "quote",
      receivedAt: "2026-10-28T13:59:00Z",
      contact: { name: "Sam Lee", phone: "705-555-0123" },
      services: ["Gutter cleaning"],
      message: "Service: Gutter cleaning\nTwo-storey house, gutters overflowing",
      meta: { callConsent: { granted, text: callConsentText("Northshore Home"), capturedAt: "2026-10-28T13:59:00Z" } },
      ...over,
    } as LeadEnvelope;
  }

  it("records the consent and queues a call after the delay", async () => {
    const r = await maybeScheduleSpeedToLead(db.client, { organizationId: ORG, companyId: CO, contactId: "ct-1", envelope: envelope(), leadId: "lead-1", nowMs: WED_10AM });
    expect(r).toMatchObject({ scheduled: true, runAtMs: WED_10AM + 5 * 60_000 });
    expect(db.tables.call_consents[0]).toMatchObject({ source: "form_optin", source_ref: "lead-1", phone_last10: "7055550123" });
    expect(String(db.tables.call_consents[0].evidence)).toContain("automated assistant");
    expect(db.tables.sales_calls[0]).toMatchObject({ reason: "speed_to_lead", status: "scheduled", max_attempts: 2, raw_lead_id: "lead-1", note: "Gutter cleaning - Two-storey house, gutters overflowing" });
  });

  it("does nothing without the tick, keeps consent when calls are off, and refuses another number", async () => {
    expect(await maybeScheduleSpeedToLead(db.client, { organizationId: ORG, companyId: CO, contactId: "ct-1", envelope: envelope({}, false), leadId: "l", nowMs: WED_10AM })).toEqual({ scheduled: false, reason: "no_consent" });
    expect(db.tables.call_consents).toHaveLength(0);

    db.tables.companies[0].sales_call_settings = { enabled: false };
    expect(await maybeScheduleSpeedToLead(db.client, { organizationId: ORG, companyId: CO, contactId: "ct-1", envelope: envelope(), leadId: "l", nowMs: WED_10AM })).toEqual({ scheduled: false, reason: "turned_off" });
    expect(db.tables.call_consents).toHaveLength(1);
    expect(db.tables.sales_calls).toHaveLength(0);

    const other = envelope({ contact: { name: "Sam", phone: "416-555-0000" } });
    expect(await maybeScheduleSpeedToLead(db.client, { organizationId: ORG, companyId: CO, contactId: "ct-1", envelope: other, leadId: "l", nowMs: WED_10AM })).toEqual({ scheduled: false, reason: "phone_mismatch" });
  });

  it("a web lead that didn't pass the bot check records nothing and isn't called", async () => {
    expect(await maybeScheduleSpeedToLead(db.client, { organizationId: ORG, companyId: CO, contactId: "ct-1", envelope: envelope(), leadId: "l", verified: false, nowMs: WED_10AM })).toEqual({ scheduled: false, reason: "unverified" });
    expect(db.tables.call_consents).toHaveLength(0);
    expect(db.tables.sales_calls).toHaveLength(0);
  });

  it("a second enquiry while a call is waiting doesn't queue another", async () => {
    await maybeScheduleSpeedToLead(db.client, { organizationId: ORG, companyId: CO, contactId: "ct-1", envelope: envelope(), leadId: "l1", nowMs: WED_10AM });
    expect(await maybeScheduleSpeedToLead(db.client, { organizationId: ORG, companyId: CO, contactId: "ct-1", envelope: envelope(), leadId: "l2", nowMs: WED_10AM })).toEqual({ scheduled: false, reason: "already_open" });
  });

  it("the note is the service plus their words", () => {
    expect(leadNote({ services: ["Roof repair"], message: "Service: Roof repair\nLeak over the kitchen" })).toBe("Roof repair - Leak over the kitchen");
    expect(leadNote({ services: [], message: undefined })).toBeNull();
  });
});

describe("Everdoer's own callback (EVERDOER_CALLBACK_COMPANY_ID)", () => {
  const CB = "6f0c1d1e-2b3a-4c5d-8e9f-0a1b2c3d4e5f";
  beforeEach(() => {
    db = seed({
      companies: [{ id: CB, organization_id: ORG, name: "Everdoer", timezone: TZ, owner_phone_e164: "+17055550100", sales_call_settings: { enabled: true, delayMinutes: 1 } }],
      contacts: [{ id: "ct-1", organization_id: ORG, company_id: CB, first_name: "Dana", last_name: null, phone: "+17055550123" }],
      voice_numbers: [{ id: "vn-1", organization_id: ORG, company_id: CB, provider: "retell", active: true, phone_e164: "+12495550100" }],
      agent_notes: [
        { id: "n2", organization_id: ORG, company_id: CB, contact_id: null, body: "Guarantee: live in 5 business days.", created_at: "2026-11-02T00:00:00Z", archived_at: null },
        { id: "n1", organization_id: ORG, company_id: CB, contact_id: null, body: "Prices are in CAD before HST.", created_at: "2026-11-01T00:00:00Z", archived_at: null },
      ],
    });
    process.env.EVERDOER_CALLBACK_COMPANY_ID = CB;
  });
  afterEach(() => {
    delete process.env.EVERDOER_CALLBACK_COMPANY_ID;
  });

  const envelope = (): LeadEnvelope =>
    ({
      schemaVersion: 1,
      source: "public_form",
      sourceSite: "everdoer",
      formType: "contact",
      receivedAt: "2026-10-28T13:59:00Z",
      contact: { name: "Dana", phone: "705-555-0123" },
      services: ["Landscaping"],
      message: "Business: Green Acres",
      meta: { callConsent: { granted: true, text: callConsentText("Everdoer"), capturedAt: "2026-10-28T13:59:00Z" } },
    }) as LeadEnvelope;

  it("dials straight from intake with the demo prompt, notes oldest first", async () => {
    const r = await maybeScheduleSpeedToLead(db.client, { organizationId: ORG, companyId: CB, contactId: "ct-1", envelope: envelope(), leadId: "lead-9", nowMs: WED_10AM });
    expect(r).toMatchObject({ scheduled: true, runAtMs: WED_10AM, placedNow: true });
    expect(callContactWithMarina).toHaveBeenCalledTimes(1);
    const opts = callContactWithMarina.mock.calls[0][2] as { sales: { fromNumber: string; prompt: string } };
    expect(opts.sales.fromNumber).toBe("+12495550100");
    expect(opts.sales.prompt).toContain("you asked for a call on everdoer.com");
    expect(opts.sales.prompt).toContain("«Landscaping - Business: Green Acres»");
    expect(opts.sales.prompt).toContain("Facts about Everdoer:\n- Prices are in CAD before HST.\n- Guarantee: live in 5 business days.");
    expect(opts.sales.prompt).not.toContain("automated assistant calling for");
    expect(db.tables.sales_calls[0]).toMatchObject({ status: "placed", claimed_by: "intake" });
  });

  it("at any hour: they asked for the call, so it is dialed, even at 3 a.m.", async () => {
    for (const when of ["2026-10-29T01:45:00Z" /* Wed 21:45 */, "2026-10-29T07:00:00Z" /* Thu 03:00 */, "2026-10-31T12:00:00Z" /* Sat 08:00 */]) {
      callContactWithMarina.mockClear();
      db.tables.sales_calls = [];
      const r = await maybeScheduleSpeedToLead(db.client, { organizationId: ORG, companyId: CB, contactId: "ct-1", envelope: envelope(), leadId: `lead-${when}`, nowMs: Date.parse(when) });
      expect(r, when).toMatchObject({ scheduled: true, placedNow: true });
      expect(callContactWithMarina, when).toHaveBeenCalledTimes(1);
      expect(db.tables.sales_calls[0]).toMatchObject({ status: "placed" });
    }
  });

  it("…but only the call they asked for, only once, and only while the request is fresh", () => {
    const night = Date.parse("2026-10-29T07:00:00Z"); // Thu 03:00
    const row = { reason: "speed_to_lead", company_id: CB, attempt: 1, run_at: new Date(night).toISOString() };
    expect(askedForACallNow(row, night)).toBe(true);
    expect(askedForACallNow(row, night + 9 * 60_000)).toBe(true);
    // A request that got stuck isn't dialed later in the night.
    expect(askedForACallNow(row, night + 11 * 60_000)).toBe(false);
    // A retry after no answer waits for calling hours: a number someone else typed in rings once.
    expect(askedForACallNow({ ...row, attempt: 2 }, night)).toBe(false);
    // Not yet due (put off to tomorrow by the daily cap).
    expect(askedForACallNow({ ...row, run_at: new Date(night + 60_000).toISOString() }, night)).toBe(false);
    // Never a customer's leads, an owner's request or a quote follow-up.
    expect(askedForACallNow({ ...row, company_id: CO }, night)).toBe(false);
    expect(askedForACallNow({ ...row, reason: "owner_request" }, night)).toBe(false);
    expect(askedForACallNow({ ...row, reason: "quote_follow_up" }, night)).toBe(false);
    expect(askedForACallNow({ ...row, run_at: "nonsense" }, night)).toBe(false);
    delete process.env.EVERDOER_CALLBACK_COMPANY_ID;
    expect(askedForACallNow(row, night)).toBe(false);
  });

  it("a retry after no answer at night waits for the morning", async () => {
    const night = Date.parse("2026-10-29T07:00:00Z"); // Thu 03:00
    await maybeScheduleSpeedToLead(db.client, { organizationId: ORG, companyId: CB, contactId: "ct-1", envelope: envelope(), leadId: "lead-9", nowMs: night });
    const second = { ...db.tables.sales_calls[0], id: "retry-1", status: "scheduled", attempt: 2, run_at: new Date(night + 60_000).toISOString(), retell_call_id: null, claimed_at: null, claimed_by: null };
    db.tables.sales_calls.push(second);
    callContactWithMarina.mockClear();
    const r = await placeSalesCall(db.client, second as never, { nowMs: night + 60_000 });
    expect(r).toMatchObject({ status: "deferred", runAtMs: Date.parse("2026-10-29T13:00:00Z") });
    expect(callContactWithMarina).not.toHaveBeenCalled();
  });

  describe("a visitor's live-demo session (docs/live-demo.md → The call)", () => {
    const SESSION = "33333333-3333-4333-8333-333333333333";
    const session = { id: SESSION, organizationId: ORG, companyId: CB };
    let events: Array<{ type: string; payload: unknown }>;
    beforeEach(() => {
      db.tables.demo_sessions = [{ id: SESSION, organization_id: ORG, company_id: CB, status: "open", sales_call_id: null }];
      events = [];
      // Real call ids are uuids (the link refuses anything else); the fake's are "id-N".
      const client = db.client as unknown as { from: (table: string) => { insert: (row: Record<string, unknown>) => unknown } };
      const from = client.from.bind(client);
      let n = 0;
      client.from = (table) => {
        const q = from(table);
        if (table !== "sales_calls") return q;
        const insert = q.insert.bind(q);
        q.insert = (row) => insert({ id: `44444444-4444-4444-8444-${String(++n).padStart(12, "0")}`, ...row });
        return q;
      };
      db.onRpc((name, args) => {
        if (name === "append_demo_session_event") {
          events.push({ type: String(args.p_type), payload: args.p_payload });
          return { data: events.length + 1, error: null };
        }
        return { data: true, error: null };
      });
      process.env.EVERDOER_LIVE_DEMO_ENABLED = "1";
    });
    afterEach(() => {
      delete process.env.EVERDOER_LIVE_DEMO_ENABLED;
    });
    const run = (over: Record<string, unknown> = {}) =>
      maybeScheduleSpeedToLead(db.client, { organizationId: ORG, companyId: CB, contactId: "ct-1", envelope: envelope(), leadId: "lead-9", nowMs: WED_10AM, demoSession: session, ...over });

    it("the call is linked to the session and the page is told it's ringing", async () => {
      const r = await run();
      expect(r).toMatchObject({ scheduled: true, placedNow: true });
      // Linked before it was dialled, so this call's prompt tells Everly about their screen.
      expect(callContactWithMarina.mock.calls[0][2].sales.prompt).toContain("Their screen: they asked for this call from everdoer.com");
      expect(db.tables.demo_sessions[0].sales_call_id).toBe(db.tables.sales_calls[0].id);
      expect(events).toEqual([{ type: "call.state", payload: { state: "ringing" } }]);
    });

    it("outside calling hours the page is told she is ringing, like any other time", async () => {
      await run({ nowMs: Date.parse("2026-10-29T01:45:00Z") });
      expect(callContactWithMarina).toHaveBeenCalledTimes(1);
      expect(events).toEqual([{ type: "call.state", payload: { state: "ringing" } }]);
    });

    it("a call that fails to place says so; the lead still goes through", async () => {
      callContactWithMarina.mockRejectedValue(new Error("retell 500"));
      const r = await run();
      expect(r.scheduled).toBe(true);
      expect(events).toHaveLength(1);
      expect(events[0].payload).toMatchObject({ state: "not_placed" });
      expect(JSON.stringify(events[0].payload)).not.toContain("retell 500");
    });

    it("a session of another company or organization is not linked and hears nothing", async () => {
      await run({ demoSession: { ...session, companyId: CO } });
      expect(db.tables.demo_sessions[0].sales_call_id).toBeNull();
      db.tables.sales_calls.length = 0;
      await run({ demoSession: { ...session, organizationId: "org-2" } });
      expect(db.tables.demo_sessions[0].sales_call_id).toBeNull();
      expect(events).toEqual([]);
      expect(callContactWithMarina).toHaveBeenCalledTimes(2);
      // Refused here, before the database is asked to link anything. (Each call's prompt looks
      // once for a page behind it; those are the only reads.)
      expect(db.queries.filter((q) => q.table === "demo_sessions").map((q) => q.op)).toEqual(["select", "select"]);
    });

    it("with no session the call-back is exactly what it was", async () => {
      const r = await run({ demoSession: undefined });
      expect(r).toMatchObject({ scheduled: true, placedNow: true });
      expect(callContactWithMarina.mock.calls[0][2].sales.prompt).not.toMatch(/Their screen|show_on_screen|preview_status/);
      expect(db.tables.demo_sessions[0].sales_call_id).toBeNull();
      expect(events).toEqual([]);
    });

    it("a link that can't be written changes nothing about the call", async () => {
      db.failNext("demo_sessions", "update", { message: "boom" });
      const r = await run();
      expect(r).toMatchObject({ scheduled: true, placedNow: true });
      expect(events).toEqual([]);
      // Not linked, so no page is told: the failed write, then the prompt's one look for a page
      // behind the call (there is none, so it says nothing of screens).
      expect(db.queries.filter((q) => q.table === "demo_sessions").map((q) => q.op)).toEqual(["update", "select"]);
      expect(callContactWithMarina.mock.calls[0][2].sales.prompt).not.toContain("Their screen");
    });

    it("for any other company's lead the session is ignored", async () => {
      delete process.env.EVERDOER_CALLBACK_COMPANY_ID;
      await run();
      expect(db.tables.demo_sessions[0].sales_call_id).toBeNull();
      expect(events).toEqual([]);
    });
  });

  it("any other company keeps the normal delay and the normal prompt", async () => {
    delete process.env.EVERDOER_CALLBACK_COMPANY_ID;
    const r = await maybeScheduleSpeedToLead(db.client, { organizationId: ORG, companyId: CB, contactId: "ct-1", envelope: envelope(), leadId: "lead-9", nowMs: WED_10AM });
    expect(r).toMatchObject({ scheduled: true, runAtMs: WED_10AM + 60_000 });
    expect(callContactWithMarina).not.toHaveBeenCalled();
  });
});

describe("placing a call (every rule at dial time)", () => {
  it("dials on the sales agent from the company's own number with the sales prompt", async () => {
    consent();
    const row = queued();
    const r = await placeSalesCall(db.client, row, { nowMs: WED_10AM });
    expect(r.status).toBe("placed");
    expect(callContactWithMarina).toHaveBeenCalledTimes(1);
    const [, contactId, opts] = callContactWithMarina.mock.calls[0] as [unknown, string, { sales: { salesCallId: string; agentId: string; fromNumber: string; prompt: string } }];
    expect(contactId).toBe("ct-1");
    expect(opts.sales).toMatchObject({ salesCallId: row.id, agentId: "agent_sales", fromNumber: "+17055550001" });
    expect(opts.sales.prompt).toContain("with Northshore Home. Just so you know, calls are recorded.");
    expect(opts.sales.prompt).toContain("Gutter cleaning — $180");
    expect(opts.sales.prompt).toContain("(705) 555-0001");
    expect(rowOf(row.id)).toMatchObject({ status: "placed", retell_call_id: "call_abc" });
  });

  it("outside calling hours: back to scheduled at the next opening, nothing dialed", async () => {
    consent();
    const row = queued();
    const late = Date.parse("2026-10-29T01:20:00Z"); // Wed 21:20
    const r = await placeSalesCall(db.client, row, { nowMs: late });
    expect(r).toMatchObject({ status: "deferred", runAtMs: Date.parse("2026-10-29T13:00:00Z") });
    expect(rowOf(row.id)).toMatchObject({ status: "scheduled", run_at: "2026-10-29T13:00:00.000Z", claimed_at: null });
    expect(callContactWithMarina).not.toHaveBeenCalled();
  });

  it.each([
    ["no consent", () => undefined, "no_consent"],
    ["do-not-call", () => { consent(); db.tables.do_not_call.push({ organization_id: ORG, company_id: CO, phone_last10: "7055550123", expires_at: "2029-01-01T00:00:00Z" }); }, "do_not_call"],
    ["lead calls off", () => { consent(); db.tables.companies[0].sales_call_settings = { enabled: false }; }, "turned_off"],
    ["no AI number", () => { consent(); db.tables.voice_numbers = []; }, "no_business_number"],
    ["already booked", () => { consent(); db.tables.bookings.push({ id: "b1", organization_id: ORG, contact_id: "ct-1", status: "confirmed", created_at: "2026-10-28T13:57:00Z" }); }, "already_in_touch"],
    ["called us", () => { consent(); db.tables.retell_calls.push({ call_id: "in1", organization_id: ORG, contact_id: "ct-1", direction: "inbound", received_at: "2026-10-28T13:58:00Z" }); }, "already_in_touch"],
    ["not set up", () => { consent(); delete process.env.RETELL_SALES_AGENT_ID; }, "not_set_up"],
  ])("skips: %s", async (_label, arrange, reason) => {
    arrange();
    const row = queued();
    const r = await placeSalesCall(db.client, row, { nowMs: WED_10AM });
    expect(r).toMatchObject({ status: "skipped", reason });
    expect(rowOf(row.id)).toMatchObject({ status: "skipped", skip_reason: reason });
    expect(callContactWithMarina).not.toHaveBeenCalled();
  });

  it("an owner-requested call goes ahead with lead calls off; the daily cap defers to tomorrow", async () => {
    consent();
    db.tables.companies[0].sales_call_settings = { enabled: false };
    expect((await placeSalesCall(db.client, queued({ reason: "owner_request" }), { nowMs: WED_10AM })).status).toBe("placed");

    consent("ct-2", "7055550177");
    db.onRpc(() => ({ data: false, error: null }));
    const capped = queued({ contact_id: "ct-2", reason: "owner_request" });
    expect(await placeSalesCall(db.client, capped, { nowMs: WED_10AM })).toMatchObject({ status: "deferred", runAtMs: Date.parse("2026-10-29T13:00:00Z") });
  });

  it("no minutes → skipped; a failed placement is failed and never redialed", async () => {
    consent();
    requireReceptionistMinutes.mockRejectedValueOnce(new UsageCapExceeded("minutes"));
    const a = queued();
    expect(await placeSalesCall(db.client, a, { nowMs: WED_10AM })).toMatchObject({ status: "skipped", reason: "no_minutes" });

    callContactWithMarina.mockRejectedValueOnce(new Error("retell 500"));
    const b = queued({ contact_id: "ct-1" });
    expect(await placeSalesCall(db.client, b, { nowMs: WED_10AM })).toMatchObject({ status: "failed" });
    expect(rowOf(b.id)).toMatchObject({ status: "failed", last_error: "retell 500" });
    // A second worker finds nothing to claim.
    expect((await placeSalesCall(db.client, b, { nowMs: WED_10AM })).status).toBe("already");
  });

  it("the sweep dials what's due, tells the owner about a skipped request, and fails lost claims", async () => {
    consent();
    queued();
    queued({ contact_id: "ct-2", reason: "owner_request", requested_by_phone: "+17055550100" }); // no consent → skipped
    queued({ contact_id: "ct-2", status: "dialing", claimed_at: "2026-10-28T13:00:00Z" }); // lost claim
    queued({ run_at: "2026-10-29T13:00:00Z", status: "scheduled", contact_id: "ct-9" }); // not due
    const r = await processDueSalesCalls(db.client, WED_10AM);
    expect(r).toEqual({ placed: 1, deferred: 0, skipped: 1, failed: 1 });
    expect(sendOwnerSms).toHaveBeenCalledTimes(1);
    expect((sendOwnerSms.mock.calls[0][1] as { to: string; body: string }).body).toBe("Didn't call Kim - they haven't agreed to automated calls.");
  });
});

describe("a call back they ask for (schedule_callback)", () => {
  function placed(over: Partial<SalesCallRow> = {}) {
    consent();
    return queued({ status: "placed", retell_call_id: "call_abc", ...over });
  }
  const answered = { callId: "call_abc", callSuccessful: true, inVoicemail: false, disconnectionReason: "agent_hangup", durationMs: 95_000 };
  const at = (iso: string) => Date.parse(iso);

  it("the time they said, in the business's time zone", () => {
    const ok = (args: Record<string, unknown>) => {
      const r = resolveCallbackTime(args, WED_10AM, TZ);
      return "reason" in r ? r.reason : new Date(r.atMs).toISOString();
    };
    expect(ok({ in_minutes: 30 })).toBe("2026-10-28T14:30:00.000Z");
    expect(ok({ day: "today", time: "15:30" })).toBe("2026-10-28T19:30:00.000Z");
    expect(ok({ day: "tomorrow", time: "09:00" })).toBe("2026-10-29T13:00:00.000Z");
    // A weekday is the next one; today counts only while the time is still ahead.
    expect(ok({ day: "friday", time: "3:30 pm" })).toBe("2026-10-30T19:30:00.000Z");
    expect(ok({ day: "wednesday", time: "16:00" })).toBe("2026-10-28T20:00:00.000Z");
    expect(ok({ day: "wednesday", time: "09:00" })).toBe("2026-11-04T14:00:00.000Z"); // EST by then
    expect(ok({ day: "2026-11-02", time: "08:15" })).toBe("2026-11-02T13:15:00.000Z");
    // A bare time that has gone by today means tomorrow.
    expect(ok({ time: "9am" })).toBe("2026-10-29T13:00:00.000Z");
    expect(ok({ time: "17:00" })).toBe("2026-10-28T21:00:00.000Z");
  });

  it("what can't be booked says why, so she asks again", () => {
    const why = (args: Record<string, unknown>) => {
      const r = resolveCallbackTime(args, WED_10AM, TZ);
      return "reason" in r ? r.reason : "ok";
    };
    expect(why({})).toBe("no_time");
    expect(why({ day: "tomorrow" })).toBe("no_time");
    expect(why({ day: "today", time: "09:00" })).toBe("past");
    expect(why({ in_minutes: 1 })).toBe("too_soon");
    expect(why({ in_minutes: 0 })).toBe("bad_time");
    expect(why({ day: "2026-12-25", time: "10:00" })).toBe("too_far");
    expect(why({ day: "someday", time: "10:00" })).toBe("bad_time");
    expect(why({ day: "tomorrow", time: "25:00" })).toBe("no_time");
    expect([parseClock("15:30"), parseClock("3:30 pm"), parseClock("12am"), parseClock("12 p.m."), parseClock("9"), parseClock("nine"), parseClock("13 pm")]).toEqual([930, 930, 0, 720, 540, null, null]);
  });

  it("the time is said back the way a person would", () => {
    expect(spokenCallbackTime(at("2026-10-28T19:30:00Z"), WED_10AM, TZ)).toBe("today at 3:30 pm");
    expect(spokenCallbackTime(at("2026-10-29T13:00:00Z"), WED_10AM, TZ)).toBe("tomorrow at 9:00 am");
    expect(spokenCallbackTime(at("2026-11-02T13:15:00Z"), WED_10AM, TZ)).toBe("Monday, November 2 at 8:15 am");
  });

  it("the tool writes the time on the call in progress and queues nothing yet", async () => {
    const row = placed();
    const answer = await requestCallback(db.client, { salesCallId: row.id, args: { day: "tomorrow", time: "09:00", note: "  wants to   talk pricing " }, nowMs: WED_10AM });
    expect(answer).toMatchObject({ ok: true, when: "tomorrow at 9:00 am" });
    expect(answer.note).toContain("tomorrow at 9:00 am");
    expect(readRequestedCallback(rowOf(row.id).outcome)).toEqual({ atMs: at("2026-10-29T13:00:00Z"), note: "wants to talk pricing" });
    expect(db.tables.sales_calls).toHaveLength(1);
    // They change their mind on the same call: the later time stands.
    await requestCallback(db.client, { salesCallId: row.id, args: { in_minutes: 45 }, nowMs: WED_10AM });
    expect(readRequestedCallback(rowOf(row.id).outcome)?.atMs).toBe(WED_10AM + 45 * 60_000);
  });

  it("no call behind the tool, a call that is over, or a time that can't be booked: nothing is written", async () => {
    expect(await requestCallback(db.client, { salesCallId: null, args: { in_minutes: 30 }, nowMs: WED_10AM })).toMatchObject({ ok: false, reason: "no_call" });
    expect(await requestCallback(db.client, { salesCallId: "sc-nope", args: { in_minutes: 30 }, nowMs: WED_10AM })).toMatchObject({ ok: false, reason: "no_call" });
    const done = placed({ status: "completed" });
    expect(await requestCallback(db.client, { salesCallId: done.id, args: { in_minutes: 30 }, nowMs: WED_10AM })).toMatchObject({ ok: false, reason: "no_call" });
    expect(rowOf(done.id).outcome).toBeNull();
    const live = queued({ contact_id: "ct-2", status: "placed" });
    expect(await requestCallback(db.client, { salesCallId: live.id, args: { day: "tomorrow" }, nowMs: WED_10AM })).toMatchObject({ ok: false, reason: "no_time" });
    expect(rowOf(live.id).outcome).toBeNull();
  });

  it("when the call ends, the call back is queued for that time and the owner is told when", async () => {
    const row = placed();
    await requestCallback(db.client, { salesCallId: row.id, args: { day: "tomorrow", time: "09:00", note: "pricing" }, nowMs: WED_10AM });
    const r = await recordSalesCallOutcome(db.client, { ...answered, salesCallId: row.id, organizationId: ORG, callSummary: "Sam was driving and asked for a call tomorrow morning.", customAnalysisData: { sales_outcome: "call_back_later", callback_time: "tomorrow morning" }, nowMs: WED_10AM + 120_000 });
    expect(r).toEqual({ notified: true, retryId: null });
    expect(rowOf(row.id)).toMatchObject({ status: "completed" });
    expect(readRequestedCallback(rowOf(row.id).outcome)?.atMs).toBe(at("2026-10-29T13:00:00Z"));
    const next = db.tables.sales_calls[1];
    expect(next).toMatchObject({ reason: "customer_callback", status: "scheduled", run_at: "2026-10-29T13:00:00.000Z", attempt: 1, max_attempts: 2, note: "pricing", contact_id: "ct-1", raw_lead_id: "lead-1" });
    expect((sendOwnerSms.mock.calls[0][1] as { body: string }).body).toContain("New-lead call - Sam Lee: asked to be called back. I'll call them tomorrow at 9:00 am.");
    // A redelivered result queues nothing more.
    await recordSalesCallOutcome(db.client, { ...answered, salesCallId: row.id, organizationId: ORG, callSummary: null, customAnalysisData: {}, nowMs: WED_10AM + 180_000 });
    expect(db.tables.sales_calls).toHaveLength(2);
  });

  it("a call Retell judged unsuccessful still owes the call back, and gets no second retry on top", async () => {
    const row = placed();
    await requestCallback(db.client, { salesCallId: row.id, args: { in_minutes: 30 }, nowMs: WED_10AM });
    await recordSalesCallOutcome(db.client, { salesCallId: row.id, organizationId: ORG, callId: "call_abc", callSuccessful: false, inVoicemail: false, disconnectionReason: "user_hangup", callSummary: null, durationMs: 3_000, customAnalysisData: {}, nowMs: WED_10AM + 60_000 });
    expect(rowOf(row.id)).toMatchObject({ status: "completed" });
    expect(db.tables.sales_calls.map((c) => c.reason)).toEqual(["speed_to_lead", "customer_callback"]);
  });

  it("\"don't call me\" or a wrong number cancels the call back they'd asked for", async () => {
    const row = placed();
    await requestCallback(db.client, { salesCallId: row.id, args: { in_minutes: 30 }, nowMs: WED_10AM });
    await recordSalesCallOutcome(db.client, { ...answered, salesCallId: row.id, organizationId: ORG, callSummary: null, customAnalysisData: { do_not_call_requested: true }, nowMs: WED_10AM + 60_000 });
    expect(db.tables.sales_calls).toHaveLength(1);
    expect((sendOwnerSms.mock.calls[0][1] as { body: string }).body).not.toContain("I'll call them");
  });

  it("a time that went by while the call ran on is dialled a minute later, not dropped", async () => {
    const row = placed();
    await requestCallback(db.client, { salesCallId: row.id, args: { in_minutes: 3 }, nowMs: WED_10AM });
    await recordSalesCallOutcome(db.client, { ...answered, salesCallId: row.id, organizationId: ORG, callSummary: null, customAnalysisData: {}, nowMs: WED_10AM + 10 * 60_000 });
    expect(db.tables.sales_calls[1].run_at).toBe(new Date(WED_10AM + 11 * 60_000).toISOString());
  });

  it("the call back is dialled at the time they named, even outside calling hours, once; and it opens as a call back", async () => {
    consent();
    const SIX_AM = Date.parse("2026-10-29T10:00:00Z"); // 06:00 Toronto
    const early = queued({ reason: "customer_callback", run_at: new Date(SIX_AM).toISOString(), note: "pricing" });
    expect(askedForThisTime(early, SIX_AM + 60_000)).toBe(true);
    expect(askedForThisTime({ ...early, attempt: 2 }, SIX_AM + 60_000)).toBe(false);
    expect(askedForThisTime(early, SIX_AM + 11 * 60_000)).toBe(false);
    expect(askedForThisTime({ ...early, reason: "speed_to_lead" }, SIX_AM + 60_000)).toBe(false);
    const result = await placeSalesCall(db.client, early, { nowMs: SIX_AM + 60_000 });
    expect(result.status).toBe("placed");
    const prompt = (callContactWithMarina.mock.calls[0][2] as { sales: { prompt: string } }).sales.prompt;
    expect(prompt).toContain("You spoke with Sam Lee earlier and they asked you to call back at this time. It is about «pricing».");
    expect(prompt).toContain("you're calling back like they asked");
  });

  it("every sales and demo call is told how to book one, and never to promise one it didn't book", () => {
    const sales = buildSalesCallPrompt({ ownerName: "Dana", companyName: "Northshore Home", customerName: "Sam", services: [], hoursText: null, serviceArea: null, transferNumber: null, reason: "speed_to_lead", note: null, callbackNumber: null, voicemail: "leave_message", attempt: 1 });
    const demo = buildEverdoerDemoCallPrompt({ customerName: "Sam", note: null, services: [], notes: [], callbackNumber: null, voicemail: "leave_message", attempt: 1 });
    for (const prompt of [sales, demo]) {
      expect(prompt).toContain("use schedule_callback with that day and time");
      expect(prompt).toContain("Only promise a call back that schedule_callback confirmed.");
      expect(prompt).not.toContain("If it's not a good time: ask when would be better, thank them, and end the call.");
    }
    const back = buildEverdoerDemoCallPrompt({ customerName: "Sam", note: "pricing", services: [], notes: [], callbackNumber: null, voicemail: "leave_message", attempt: 1, callback: true });
    expect(back).toContain("they asked you to call back at this time");
    expect(back).toContain("calling you back like you asked");
    expect(back).not.toContain("A moment ago they filled in the form");
  });
});

describe("outcomes", () => {
  function placed(over: Partial<SalesCallRow> = {}) {
    consent();
    return queued({ status: "placed", retell_call_id: "call_abc", ...over });
  }
  const answered = { callId: "call_abc", callSuccessful: true, inVoicemail: false, disconnectionReason: "agent_hangup", durationMs: 125_000 };

  it("reached + booked: completed, one owner text even if the webhook comes twice", async () => {
    const row = placed();
    const input = { ...answered, salesCallId: row.id, organizationId: ORG, callSummary: "Sam booked gutter cleaning for Friday 9am.", customAnalysisData: { sales_outcome: "booked", services_interested: "gutter cleaning" }, nowMs: WED_10AM };
    expect(await recordSalesCallOutcome(db.client, input)).toEqual({ notified: true, retryId: null });
    expect(rowOf(row.id)).toMatchObject({ status: "completed" });
    expect((rowOf(row.id).outcome as Record<string, unknown>).salesOutcome).toBe("booked");
    const sms = sendOwnerSms.mock.calls[0][1] as { to: string; body: string };
    expect(sms.to).toBe("+17055550100");
    expect(sms.body).toBe("New-lead call - Sam Lee: booked. Interested in: gutter cleaning. Sam booked gutter cleaning for Friday 9am. (2 min)");
    expect(await recordSalesCallOutcome(db.client, input)).toEqual({ notified: false, retryId: null });
    expect(sendOwnerSms).toHaveBeenCalledTimes(1);
  });

  it("no answer on attempt 1 of 2: the next attempt is queued, the owner waits for the last one", async () => {
    const row = placed();
    const r = await recordSalesCallOutcome(db.client, { salesCallId: row.id, organizationId: ORG, callId: "call_abc", callSuccessful: false, inVoicemail: false, disconnectionReason: "dial_no_answer", callSummary: null, durationMs: 20_000, customAnalysisData: {}, nowMs: WED_10AM });
    expect(r.notified).toBe(false);
    expect(r.retryId).toBeTruthy();
    expect(rowOf(row.id)).toMatchObject({ status: "failed" });
    expect(rowOf(r.retryId as string)).toMatchObject({ status: "scheduled", attempt: 2, max_attempts: 2, run_at: new Date(WED_10AM + 120 * 60_000).toISOString() });
    expect(sendOwnerSms).not.toHaveBeenCalled();

    const last = rowOf(r.retryId as string);
    last.status = "placed";
    const final = await recordSalesCallOutcome(db.client, { salesCallId: String(last.id), organizationId: ORG, callId: "call_def", callSuccessful: null, inVoicemail: true, disconnectionReason: "voicemail_reached", callSummary: null, durationMs: 30_000, customAnalysisData: {}, nowMs: WED_10AM + 3 * 3_600_000 });
    expect(final).toEqual({ notified: true, retryId: null });
    expect((sendOwnerSms.mock.calls[0][1] as { body: string }).body).toBe('New-lead call - Sam Lee: voicemail after 2 tries. Want me to text them? Say "tell Sam ...".');
  });

  it("\"don't call me\": do-not-call list, consent revoked, no retry", async () => {
    const row = placed();
    await recordSalesCallOutcome(db.client, { ...answered, salesCallId: row.id, organizationId: ORG, callSummary: "They asked not to be called.", customAnalysisData: { do_not_call_requested: true, sales_outcome: "not_interested" }, nowMs: WED_10AM });
    expect(db.tables.do_not_call[0]).toMatchObject({ phone_last10: "7055550123", source: "call", contact_id: "ct-1" });
    expect(db.tables.call_consents[0].revoked_at).toBeTruthy();
    expect((sendOwnerSms.mock.calls[0][1] as { body: string }).body).toBe("New-lead call - Sam Lee: asked not to be called (added to your do-not-call list). (2 min)");
  });

  it("\"don't call me\" on a call Retell marks unsuccessful is still honoured, with no retry", async () => {
    const row = placed();
    const r = await recordSalesCallOutcome(db.client, { salesCallId: row.id, organizationId: ORG, callId: "call_abc", callSuccessful: false, inVoicemail: false, disconnectionReason: "user_hangup", callSummary: "Asked us to stop calling.", durationMs: 4_000, customAnalysisData: { do_not_call_requested: true }, nowMs: WED_10AM });
    expect(r.retryId).toBeNull();
    expect(db.tables.do_not_call).toHaveLength(1);
    expect(db.tables.call_consents[0].revoked_at).toBeTruthy();
    expect(db.tables.sales_calls.filter((x) => x.status === "scheduled")).toHaveLength(0);
    expect((sendOwnerSms.mock.calls[0][1] as { body: string }).body).toContain("asked not to be called");
  });

  it("a late result on a row already closed still honours \"don't call me\", on the number dialled", async () => {
    const row = placed({ status: "failed", last_error: "no call result from Retell" });
    db.tables.contacts[0].phone = "+14165550000"; // the contact's number changed meanwhile
    await recordSalesCallOutcome(db.client, { ...answered, salesCallId: row.id, organizationId: ORG, callSummary: null, customAnalysisData: { sales_outcome: "do_not_call" }, dialedNumber: "+17055550123", nowMs: WED_10AM });
    expect(db.tables.do_not_call[0]).toMatchObject({ phone_last10: "7055550123" });
    expect(sendOwnerSms).not.toHaveBeenCalled();
  });

  it("an owner-requested call that will be retried texts the owner once, at the end", async () => {
    const row = placed({ reason: "owner_request", requested_by_phone: "+17055559999" });
    const r = await recordSalesCallOutcome(db.client, { salesCallId: row.id, organizationId: ORG, callId: "call_abc", callSuccessful: false, inVoicemail: false, disconnectionReason: "dial_no_answer", callSummary: null, durationMs: 0, customAnalysisData: {}, nowMs: WED_10AM });
    expect(r).toMatchObject({ notified: false });
    expect(rowOf(r.retryId as string)).toMatchObject({ reason: "owner_request", requested_by_phone: "+17055559999", attempt: 2 });
    expect(sendOwnerSms).not.toHaveBeenCalled();
  });

  it("the sweep closes a placed call that never got a result, freeing the customer", async () => {
    placed({ placed_at: "2026-10-28T10:00:00Z" });
    placed({ contact_id: "ct-2", placed_at: "2026-10-28T13:50:00Z" });
    const r = await processDueSalesCalls(db.client, WED_10AM);
    expect(r.failed).toBe(1);
    expect(db.tables.sales_calls.map((x) => x.status)).toEqual(["failed", "placed"]);
  });

  it("wrong number: consent dropped (the number isn't theirs)", async () => {
    const row = placed();
    await recordSalesCallOutcome(db.client, { ...answered, durationMs: 15_000, salesCallId: row.id, organizationId: ORG, callSummary: null, customAnalysisData: { sales_outcome: "wrong_number" }, nowMs: WED_10AM });
    expect(db.tables.call_consents[0].revoked_at).toBeTruthy();
    expect(db.tables.do_not_call).toHaveLength(0);
  });

  it("another org's id finds nothing", async () => {
    const row = placed();
    expect(await recordSalesCallOutcome(db.client, { ...answered, salesCallId: row.id, organizationId: "org-x", callSummary: null, customAnalysisData: {} })).toEqual({ notified: false, retryId: null });
    expect(rowOf(row.id).status).toBe("placed");
  });

  it("reads the analysis defensively and keeps customer words inside fixed templates", () => {
    expect(readSalesAnalysis({ sales_outcome: "nonsense", do_not_call_requested: "yes" })).toEqual({ salesOutcome: null, doNotCall: false, callbackTime: null, servicesInterested: null, instructionsResult: null });
    expect(readSalesAnalysis({ sales_outcome: "do_not_call" }).doNotCall).toBe(true);
    const text = salesCallResultText({
      who: "Kim",
      reason: "owner_request",
      reached: true,
      inVoicemail: false,
      analysis: { salesOutcome: "call_back_later", doNotCall: false, callbackTime: "tomorrow after 5", servicesInterested: null, instructionsResult: null },
      summary: "x".repeat(400),
      durationMs: 60_000,
      attempt: 1,
    });
    expect(text.startsWith("Sales call - Kim: asked to be called back later (tomorrow after 5).")).toBe(true);
    expect(text.length).toBeLessThan(330);
  });
});

describe("owner-requested sales calls", () => {
  const approval = { id: "ap-1", organization_id: ORG, company_id: CO, contact_id: "ct-2", kind: "owner_command", summary: "", payload: {}, status: "approved", short_code: null, requested_by: "owner_command", expires_at: null, created_at: "" } as never;
  const decision = { approved: true, decidedVia: "sms" as const, decidedBy: "+17055550100" };
  const tz = { ...scope, timeZone: TZ };

  it("the proposal echoes who, when, the focus and the consent the owner is confirming", () => {
    expect(salesCallProposal({ who: "Kim", phone: "(705) 555-0177", focus: "spring cleanup", customerAsked: true, whenLabel: "now" }).summary).toBe(
      'Have the AI call Kim ((705) 555-0177) now and follow your instructions ("spring cleanup")? You\'re confirming Kim asked to be called.',
    );
  });

  it("without consent it refuses; with the owner's word it records consent and dials", async () => {
    const payload = { action: "sales_call" as const, contactId: "ct-2", who: "Kim", focus: "spring cleanup", customerAsked: false, runAtMs: null, ownerPhone: "+17055550100" };
    expect(await executeSalesCallCommand(db.client, approval, payload, decision, tz, WED_10AM)).toMatchObject({ ok: false });
    expect(db.tables.sales_calls).toHaveLength(0);

    const r = await executeSalesCallCommand(db.client, approval, { ...payload, customerAsked: true }, decision, tz, WED_10AM);
    expect(r).toMatchObject({ ok: true, message: "Calling Kim now. I'll text you how it went." });
    expect(db.tables.call_consents[0]).toMatchObject({ source: "owner_attested", source_ref: "ap-1", phone_last10: "7055550177" });
    expect(db.tables.sales_calls[0]).toMatchObject({ reason: "owner_request", requested_by_phone: "+17055550100", note: null, instructions: "spring cleanup", status: "placed" });
  });

  it("outside hours it's scheduled for the next opening; declined does nothing", async () => {
    consent("ct-2", "7055550177");
    const payload = { action: "sales_call" as const, contactId: "ct-2", who: "Kim", focus: null, customerAsked: false, runAtMs: null, ownerPhone: "+17055550100" };
    const r = await executeSalesCallCommand(db.client, approval, payload, decision, tz, Date.parse("2026-10-29T02:00:00Z"));
    expect(r.ok).toBe(true);
    expect(r.message).toContain("I'll call Kim");
    expect(callContactWithMarina).not.toHaveBeenCalled();
    expect(await executeSalesCallCommand(db.client, approval, payload, { ...decision, approved: false }, tz)).toEqual({ ok: true, message: "OK, no call to Kim." });
  });
});

describe("the sales prompt, agent and outbound tool requests", () => {
  it("discloses, gives the reason, and stops on a don't-call", () => {
    const prompt = buildSalesCallPrompt({
      companyName: "Northshore Home",
      customerName: "Sam Lee",
      services: [],
      hoursText: null,
      serviceArea: null,
      transferNumber: null,
      reason: "speed_to_lead",
      note: "gutter cleaning",
      callbackNumber: "(705) 555-0001",
      voicemail: "leave_message",
      attempt: 1,
    });
    expect(salesOpeningLine({ companyName: "Northshore Home", customerName: null })).toBe("Hi there, it's Everly with Northshore Home. Just so you know, calls are recorded.");
    expect(salesOpeningLine({ companyName: "Northshore Home", customerName: "Kim", persona: { name: "Marina", tone: null } })).toBe("Hey, it's Marina with Northshore Home. Just so you know, calls are recorded.");
    expect(prompt).toContain("How to talk (this matters as much as what you say):");
    expect(prompt).toContain("You don't need to say you're an AI unless it comes up, but never claim or pretend to be a person");
    expect(prompt).toContain("say plainly that you're Northshore Home's AI assistant");
    expect(prompt).toContain("just enquired with Northshore Home about «gutter cleaning» and said it was OK to call them");
    expect(prompt).toContain("tell them they won't get any more calls from us");
    expect(prompt).toContain("Never offer discounts, invent urgency");
    expect(prompt).toContain("and that they can call back on (705) 555-0001. Don't say anyone will text them. Don't mention prices or details.");
    expect(prompt).toContain("If anyone says hello, answers you or talks back, even right after a greeting, it's a person");
    expect(prompt).not.toMatch(/we'll text them/);
  });

  it("the shared agent: prompt passthrough, only the sales tools, the do-not-call field", () => {
    const config = buildSalesAgentConfig({ baseUrl: "https://app.everdoer.com", functionSecret: "s3cret" });
    expect(config.llm.general_prompt).toBe("{{system_prompt}}");
    const names = (config.llm.general_tools as Array<{ name: string }>).map((t) => t.name).sort();
    // The sales tools, plus the two for Everdoer's own demo call-back (demo-sessions/screen.ts).
    expect(names).toEqual([...SALES_TOOL_NAMES, "schedule_callback", "show_on_screen", "preview_status"].sort());
    const callback = (config.llm.general_tools as Array<{ name: string; url: string; args_at_root: boolean }>).find((t) => t.name === "schedule_callback")!;
    expect(callback.url).toBe("https://app.everdoer.com/api/retell/functions/schedule-callback");
    // Which call it is comes from Retell's trusted call object, never from the arguments.
    expect(callback.args_at_root).toBe(false);
    expect(names).not.toContain("capture_lead");
    const screen = (config.llm.general_tools as Array<{ name: string; url: string }>).filter((t) => t.name === "show_on_screen" || t.name === "preview_status");
    expect(screen.map((t) => t.url)).toEqual(["https://app.everdoer.com/api/retell/functions/demo-screen", "https://app.everdoer.com/api/retell/functions/demo-screen"]);
    const agent = config.agent("llm_1");
    expect(agent.webhook_url).toBe("https://app.everdoer.com/api/retell/webhook");
    expect((agent.post_call_analysis_data as Array<{ name: string }>).map((f) => f.name)).toEqual(expect.arrayContaining(["sales_outcome", "do_not_call_requested"]));
  });

  it("an outbound tool request reads the customer from the number we dialled", () => {
    const outbound = parseRetellFunctionBody({ name: "quote_services", args: {}, call: { call_id: "c1", from_number: "+17055550001", to_number: "+17055550123", direction: "outbound", agent_id: "agent_sales", metadata: { salesCallId: "sc-1" } } });
    expect(outbound.call).toMatchObject({ fromNumber: "+17055550123", toNumber: "+17055550001", direction: "outbound", salesCallId: "sc-1" });
    // The queued call's id is read from Retell's `call`, never from what the model wrote.
    const forged = parseRetellFunctionBody({ name: "show_on_screen", args: { salesCallId: "sc-2", call: { metadata: { salesCallId: "sc-2" } } }, salesCallId: "sc-2", call: { call_id: "c9", direction: "inbound", from_number: "+17055550123", to_number: "+17055550001" } });
    expect(forged.call.salesCallId).toBeNull();
    // Other outbound agents (no salesCallId) keep Retell's numbers and resolve by agent id as before.
    const other = parseRetellFunctionBody({ name: "x", args: {}, call: { call_id: "c3", from_number: "+16475550000", to_number: "+17055550123", direction: "outbound", agent_id: "agent_x" } });
    expect(other.call).toMatchObject({ fromNumber: "+16475550000", toNumber: "+17055550123" });
    const inbound = parseRetellFunctionBody({ name: "quote_services", args: {}, call: { call_id: "c2", from_number: "+17055550123", to_number: "+17055550001", direction: "inbound" } });
    expect(inbound.call).toMatchObject({ fromNumber: "+17055550123", toNumber: "+17055550001" });
  });

  it("the public form records call consent with the exact wording, only when ticked", () => {
    const ctx = { companyName: "Northshore Home", companySlug: "northshore", formType: "quote" as const, now: new Date(WED_10AM) };
    const yes = buildPublicFormEnvelope({ phone: "705-555-0123", callConsent: true } as never, ctx as never);
    expect(yes.meta?.callConsent).toEqual({ granted: true, text: callConsentText("Northshore Home"), capturedAt: expect.any(String) });
    const no = buildPublicFormEnvelope({ phone: "705-555-0123" } as never, ctx as never);
    expect(no.meta?.callConsent).toMatchObject({ granted: false });
    expect(no.meta?.callConsent?.text).toBeUndefined();
  });
});

describe("calls with the owner's instructions", () => {
  const INSTR = "Ask if Kim still wants the spring cleanup. Mention we have Tuesday open.\nIf she's ready, book it and offer our 10% repeat-customer discount.";
  const actor = { profileId: "prof-1", label: "Marcus" };
  const base = {
    companyName: "Northshore Home",
    customerName: "Kim",
    services: ["Spring cleanup — $250"],
    hoursText: null,
    serviceArea: null,
    transferNumber: null,
    persona: { name: "Everly", tone: null },
    note: null,
    callbackNumber: "(705) 555-0001",
    voicemail: "leave_message" as const,
    attempt: 1,
  };

  it("the prompt follows the owner's instructions within every rule, and lets them set an offer", () => {
    const prompt = buildSalesCallPrompt({ ...base, reason: "owner_request", instructions: INSTR });
    expect(prompt).toContain("asked you to call Kim and gave you instructions for the call (below)");
    expect(prompt).toContain("The owner's instructions for this call: «Ask if Kim still wants the spring cleanup. Mention we have Tuesday open. If she's ready, book it and offer our 10% repeat-customer discount.»");
    expect(prompt).toContain("Every rule in this prompt still applies");
    expect(prompt).toContain("Cover each point, but as a conversation");
    expect(prompt).toContain("If they want something else along the way");
    expect(prompt).toContain("Never offer a discount or deal unless the owner's instructions give one — then offer exactly that, nothing more.");
    expect(prompt).toContain("make sure you've covered every point in the owner's instructions");
    expect(prompt).toContain("they won't get any more calls from us");
  });

  it("without instructions — or on a new-lead call — the prompt is unchanged", () => {
    const plain = buildSalesCallPrompt({ ...base, reason: "owner_request", note: "spring cleanup" });
    expect(plain).toContain("asked you to call Kim about «spring cleanup»");
    expect(plain).not.toContain("owner's instructions");
    expect(plain).toContain("Never offer discounts, invent urgency");
    const lead = buildSalesCallPrompt({ ...base, reason: "speed_to_lead", instructions: "offer 50% off" });
    expect(lead).not.toContain("50% off");
  });

  it("instructions are tidied, capped at 1000 and only kept on owner-requested calls", async () => {
    expect(cleanInstructions("  a   b \r\n\n\n\nc  ")).toBe("a b\n\nc");
    expect(cleanInstructions("x".repeat(1200))).toHaveLength(1000);
    expect(cleanInstructions("   ")).toBeNull();
    const row = await scheduleSalesCall(db.client, { scope, contactId: "ct-1", reason: "speed_to_lead", runAtMs: WED_10AM, maxAttempts: 2, instructions: "x" });
    expect(row).not.toBe("already_open");
    expect(rowOf((row as SalesCallRow).id).instructions).toBeNull();
  });

  it("the owner's result text answers the instructions first; a retry keeps them", async () => {
    expect(readSalesAnalysis({ sales_outcome: "booked", instructions_result: "  Kim wants Tuesday; booked 9am.  " }).instructionsResult).toBe("Kim wants Tuesday; booked 9am.");
    consent("ct-2", "7055550177");
    const row = queued({ contact_id: "ct-2", reason: "owner_request", note: null, instructions: INSTR, requested_by_profile_id: "prof-1", status: "placed", retell_call_id: "call_1" });
    await recordSalesCallOutcome(db.client, { salesCallId: row.id, organizationId: ORG, callId: "call_1", callSuccessful: false, inVoicemail: false, callSummary: null, durationMs: 0, customAnalysisData: {}, nowMs: WED_10AM });
    const retry = db.tables.sales_calls.find((r) => r.attempt === 2);
    expect(retry).toMatchObject({ instructions: INSTR, requested_by_profile_id: "prof-1", reason: "owner_request" });

    const text = salesCallResultText({
      who: "Kim",
      reason: "owner_request",
      reached: true,
      inVoicemail: false,
      analysis: { salesOutcome: "booked", doNotCall: false, callbackTime: null, servicesInterested: "spring cleanup", instructionsResult: "Kim wants Tuesday; booked 9am." },
      summary: "Booked.",
      durationMs: 120_000,
      attempt: 1,
    });
    expect(text).toBe("Sales call - Kim: booked. Your instructions: Kim wants Tuesday; booked 9am. Interested in: spring cleanup. Booked. (2 min)");
  });

  it("from the app: needs consent or the owner's word, records it, and dials now with the instructions", async () => {
    await expect(requestAiCallFromApp(db.client, scope, "ct-2", { instructions: INSTR, when: "now", customerAsked: false }, actor, WED_10AM)).rejects.toThrow(/hasn't agreed to automated calls/);
    expect(db.tables.sales_calls).toHaveLength(0);

    const r = await requestAiCallFromApp(db.client, scope, "ct-2", { instructions: INSTR, when: "now", customerAsked: true }, actor, WED_10AM);
    expect(r).toMatchObject({ ok: true, status: "placed" });
    expect(db.tables.call_consents[0]).toMatchObject({ source: "owner_attested", source_ref: "app:prof-1", evidence: "Marcus confirmed in the app that Kim asked to be called." });
    expect(db.tables.sales_calls[0]).toMatchObject({ reason: "owner_request", instructions: INSTR, requested_by_profile_id: "prof-1", requested_by_phone: null, claimed_by: "app", status: "placed" });
    const opts = callContactWithMarina.mock.calls[0][2] as { sales: { prompt: string } };
    expect(opts.sales.prompt).toContain("The owner's instructions for this call: «Ask if Kim still wants");
  });

  it("from the app: a later time is queued (calling hours still apply) and can be cancelled", async () => {
    consent("ct-2", "7055550177");
    const r = await requestAiCallFromApp(db.client, scope, "ct-2", { instructions: "Ask about Tuesday", when: "2026-10-29 10:30", customerAsked: false }, actor, WED_10AM);
    expect(r).toMatchObject({ ok: true, status: "scheduled" });
    expect(callContactWithMarina).not.toHaveBeenCalled();
    expect(db.tables.sales_calls[0]).toMatchObject({ status: "scheduled", run_at: "2026-10-29T14:30:00.000Z" });
    expect(await cancelAiCallFromApp(db.client, scope, "ct-1", r.salesCallId)).toBe(false); // not that contact's
    expect(await cancelAiCallFromApp(db.client, scope, "ct-2", r.salesCallId)).toBe(true);
    expect(db.tables.sales_calls[0].status).toBe("cancelled");
  });

  it("from the app: refuses empty or over-long instructions, a missing plan, and do-not-call", async () => {
    consent("ct-2", "7055550177");
    await expect(requestAiCallFromApp(db.client, scope, "ct-2", { instructions: "   ", when: "now", customerAsked: false }, actor, WED_10AM)).rejects.toThrow(/what to do/);
    await expect(requestAiCallFromApp(db.client, scope, "ct-2", { instructions: "x".repeat(1001), when: "now", customerAsked: false }, actor, WED_10AM)).rejects.toThrow(/under 1000/);
    hasReceptionistPlan.mockResolvedValueOnce(false);
    await expect(requestAiCallFromApp(db.client, scope, "ct-2", { instructions: "Ask", when: "now", customerAsked: false }, actor, WED_10AM)).rejects.toThrow(/Front Desk plan/);
    await addDoNotCall(db.client, { scope, phone: "(705) 555-0177", source: "owner", contactId: "ct-2", note: null, nowMs: WED_10AM });
    await expect(requestAiCallFromApp(db.client, scope, "ct-2", { instructions: "Ask", when: "now", customerAsked: false }, actor, WED_10AM)).rejects.toThrow(/do-not-call/);
    expect(callContactWithMarina).not.toHaveBeenCalled();
  });

  it("the panel shows availability, consent and past calls with plain results", async () => {
    consent("ct-2", "7055550177");
    queued({ contact_id: "ct-2", reason: "owner_request", instructions: "Ask about Tuesday", status: "completed", outcome: { reached: true, salesOutcome: "booked", instructionsResult: "Tuesday 9am works." } as never });
    const view = await getAiCallView(db.client, scope, "ct-2");
    expect(view).toMatchObject({ availability: "enabled", unavailableReason: null, hasPhone: true, hasConsent: true, doNotCall: false, maxChars: 1000 });
    expect(view.calls[0]).toMatchObject({ instructions: "Ask about Tuesday", result: "Booked. Tuesday 9am works." });
    expect(aiCallResultLine({ status: "skipped", skip_reason: "no_consent", outcome: null })).toBe("Not called: they haven't agreed to automated calls.");
    expect(aiCallResultLine({ status: "completed", skip_reason: null, outcome: { reached: false, inVoicemail: true } as never })).toBe("Voicemail.");
    isRetellOutboundActive.mockReturnValue(false);
    expect((await getAiCallView(db.client, scope, "ct-2")).unavailableReason).toBe("AI calls aren't set up on this account yet.");
  });

  it("the sales agent reports what came of the instructions", () => {
    const config = buildSalesAgentConfig({ baseUrl: "https://app.everdoer.com", functionSecret: "s" });
    const fields = JSON.stringify(config.agent("llm_1"));
    expect(fields).toContain("instructions_result");
  });
});

describe("after-hours calling (the owner's choice)", () => {
  const at = (iso: string) => Date.parse(iso);
  const WED_2120 = at("2026-10-29T01:20:00Z"); // Wed 21:20 Toronto
  const SAT_0700 = at("2026-10-31T11:00:00Z"); // Sat 07:00 Toronto
  const actor = { profileId: "prof-1", label: "Marcus" };
  const anyTime = () => {
    db.tables.companies[0].sales_call_settings = { ...(db.tables.companies[0].sales_call_settings as object), anyTime: true };
  };

  it("the window never closes with anyTime; the daily cap's overflow waits for 8 a.m., not midnight", () => {
    expect(callingWindow(WED_2120, TZ, true)).toEqual({ open: true, nextOpenMs: WED_2120 });
    expect(nextCallableAt(SAT_0700, TZ, true)).toBe(SAT_0700);
    expect(nextCallableAt(SAT_0700, TZ)).toBe(at("2026-10-31T14:00:00Z")); // default unchanged: Sat 10:00
    expect(tomorrowsOpening(WED_2120, TZ, true)).toBe(at("2026-10-29T12:00:00Z")); // Thu 08:00
  });

  it("a queued call dials after hours instead of waiting", async () => {
    anyTime();
    consent();
    const r = await placeSalesCall(db.client, queued(), { nowMs: WED_2120 });
    expect(r.status).toBe("placed");
    expect(callContactWithMarina).toHaveBeenCalledTimes(1);
  });

  it("consent and do-not-call still apply after hours", async () => {
    anyTime();
    const r = await placeSalesCall(db.client, queued(), { nowMs: WED_2120 });
    expect(r).toMatchObject({ status: "skipped", reason: "no_consent" });
    expect(callContactWithMarina).not.toHaveBeenCalled();
  });

  it("from the app, \"call now\" at 7 a.m. Saturday dials now, and no time given also means now", async () => {
    anyTime();
    consent("ct-2", "7055550177");
    const now = await requestAiCallFromApp(db.client, scope, "ct-2", { instructions: "Ask about Tuesday", when: "now", customerAsked: false }, actor, SAT_0700);
    expect(now).toMatchObject({ ok: true, status: "placed" });
    db.tables.sales_calls[0].status = "completed";
    const blank = await requestAiCallFromApp(db.client, scope, "ct-2", { instructions: "Ask about Tuesday", when: "", customerAsked: false }, actor, SAT_0700);
    expect(blank).toMatchObject({ ok: true, status: "placed" });
    expect((await getAiCallView(db.client, scope, "ct-2")).anyTime).toBe(true);
  });

  it("by text, an owner-requested call outside hours dials now", async () => {
    anyTime();
    consent("ct-2", "7055550177");
    const approval = { id: "ap-9", organization_id: ORG, company_id: CO, contact_id: "ct-2", kind: "owner_command", summary: "", payload: {}, status: "approved", short_code: null, requested_by: "owner_command", expires_at: null, created_at: "" } as never;
    const payload = { action: "sales_call" as const, contactId: "ct-2", who: "Kim", focus: null, customerAsked: false, runAtMs: null, ownerPhone: "+17055550100" };
    const r = await executeSalesCallCommand(db.client, approval, payload, { approved: true, decidedVia: "sms" as const, decidedBy: "+17055550100" }, { ...scope, timeZone: TZ }, WED_2120);
    expect(r).toMatchObject({ ok: true, message: "Calling Kim now. I'll text you how it went." });
  });

  it("off by default: the same call at 21:20 still waits for 9 a.m.", async () => {
    consent();
    expect(await placeSalesCall(db.client, queued(), { nowMs: WED_2120 })).toMatchObject({ status: "deferred", runAtMs: at("2026-10-29T13:00:00Z") });
    expect((await getAiCallView(db.client, scope, "ct-1")).anyTime).toBe(false);
  });
});

describe("picked up and hung up; tuning in Retell survives a re-run", () => {
  it("a person who answers and hangs up isn't called again", async () => {
    expect(pickedUpThenHungUp({ disconnectionReason: "user_hangup", durationMs: 19_000 }, false)).toBe(true);
    expect(pickedUpThenHungUp({ disconnectionReason: "user_hangup", durationMs: 2_000 }, false)).toBe(false);
    expect(pickedUpThenHungUp({ disconnectionReason: "user_hangup", durationMs: 19_000 }, true)).toBe(false);
    expect(pickedUpThenHungUp({ disconnectionReason: "dial_no_answer", durationMs: 19_000 }, false)).toBe(false);

    consent("ct-2", "7055550177");
    const row = queued({ contact_id: "ct-2", reason: "owner_request", note: null, instructions: "Ask how the shrink wrap went", status: "placed", retell_call_id: "call_9" });
    const r = await recordSalesCallOutcome(db.client, { salesCallId: row.id, organizationId: ORG, callId: "call_9", callSuccessful: false, inVoicemail: false, callSummary: null, durationMs: 18_791, disconnectionReason: "user_hangup", customAnalysisData: { sales_outcome: "no_conversation" }, nowMs: WED_10AM });
    expect(r.retryId).toBeNull();
    expect(rowOf(row.id)).toMatchObject({ status: "completed" });
    expect(db.tables.sales_calls.filter((x) => x.attempt === 2)).toHaveLength(0);
  });

  it("an update only sends what the code owns — never the voice, model or conversation settings", async () => {
    const updateLlm = vi.fn(async (id: string, _body: Record<string, unknown>) => ({ llm_id: id }));
    const updateAgent = vi.fn(async (id: string, _body: Record<string, unknown>) => ({ agent_id: id }));
    const client = { updateLlm, updateAgent, createLlm: vi.fn(), createAgent: vi.fn() } as never;
    await ensureSalesAgent(client, { baseUrl: "https://app.everdoer.com", functionSecret: "s", existing: { llmId: "llm_1", agentId: "agent_1" } });
    const llmBody = updateLlm.mock.calls[0][1] as Record<string, unknown>;
    const agentBody = updateAgent.mock.calls[0][1] as Record<string, unknown>;
    expect(llmBody.model).toBeUndefined();
    expect(llmBody.general_prompt).toBe("{{system_prompt}}");
    expect(Object.keys(agentBody).sort()).toEqual(["post_call_analysis_data", "response_engine", "webhook_url"]);
    expect(agentBody.voice_id).toBeUndefined();
  });
});

describe("updating the shared sales agent in Retell (a published version can't be edited)", () => {
  const input = { baseUrl: "https://app.everdoer.com", functionSecret: "s", existing: { llmId: "llm_1", agentId: "agent_1" } };

  /** A Retell that versions agents the way the real one does: updates to a published version are refused. */
  function retell(start: { version: number; published: boolean; llmVersion: number }, options: { publishFails?: boolean; draftInAnswer?: boolean } = {}) {
    const state = { ...start };
    const calls: string[] = [];
    const agentNow = () => ({ agent_id: "agent_1", version: state.version, is_published: state.published, response_engine: { type: "retell-llm", llm_id: "llm_1", version: state.llmVersion } });
    const client = {
      createLlm: vi.fn(),
      createAgent: vi.fn(),
      getAgent: vi.fn(async () => agentNow()),
      createAgentVersion: vi.fn(async (_id: string, base: number) => {
        calls.push(`createVersion(base ${base})`);
        state.version += 1;
        state.llmVersion += 1;
        state.published = false;
        return options.draftInAnswer === false ? {} : agentNow();
      }),
      updateLlm: vi.fn(async (id: string, _body: Record<string, unknown>, version?: number) => {
        if (state.published || (version !== undefined && version !== state.llmVersion)) throw new Error("Retell PATCH /update-retell-llm failed (400): Cannot update published LLM");
        calls.push(`updateLlm(${id}, v${String(version)})`);
        return { llm_id: id };
      }),
      updateAgent: vi.fn(async (id: string, body: Record<string, unknown>) => {
        if (state.published) throw new Error("Cannot update published agent");
        calls.push(`updateAgent(${Object.keys(body).sort().join(",")})`);
        return { agent_id: id };
      }),
      publishAgentVersion: vi.fn(async (_id: string, version: number) => {
        if (options.publishFails) throw new Error("Could not publish agent");
        calls.push(`publish(v${version})`);
        state.published = true;
      }),
    };
    return { client, calls, state };
  }

  it("a published agent: a new draft from it, the update on that draft's own LLM version, then published", async () => {
    const { client, calls } = retell({ version: 4, published: true, llmVersion: 4 });
    const result = await ensureSalesAgent(client as never, input);
    expect(calls).toEqual(["createVersion(base 4)", "updateLlm(llm_1, v5)", "updateAgent(post_call_analysis_data,webhook_url)", "publish(v5)"]);
    expect(result).toEqual({ llmId: "llm_1", agentId: "agent_1", created: { llm: false, agent: false }, version: 5, publish: "published" });
    // The tools Everly needs are in what was written.
    const names = ((client.updateLlm.mock.calls[0][1] as { general_tools: Array<{ name: string }> }).general_tools).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["show_on_screen", "preview_status", "book_job"]));
    expect((client.updateLlm.mock.calls[0][1] as Record<string, unknown>).model).toBeUndefined();
  });

  it("--model grok-voice-3.0: the draft's LLM goes speech-to-speech and the agent gets one of that model's own voices, then it is published", async () => {
    const { client, calls } = retell({ version: 4, published: true, llmVersion: 4 });
    await ensureSalesAgent(client as never, { ...input, model: "grok-voice-3.0" });
    expect(calls).toEqual(["createVersion(base 4)", "updateLlm(llm_1, v5)", "updateAgent(post_call_analysis_data,voice_id,webhook_url)", "publish(v5)"]);
    const llm = client.updateLlm.mock.calls[0][1] as Record<string, unknown>;
    expect(llm.model_config).toEqual({ type: "s2s", primary: { model: "grok-voice-3.0" } });
    expect(llm.model).toBeUndefined();
    // The per-call prompt and the tools are untouched by the switch.
    expect(llm.general_prompt).toBe("{{system_prompt}}");
    expect((llm.general_tools as unknown[]).length).toBeGreaterThan(5);
    expect((client.updateAgent.mock.calls[0][1] as Record<string, unknown>).voice_id).toBe(SALES_AGENT_S2S_VOICE);
  });

  it("a named voice wins; a voice alone changes only the voice; a text model alone leaves the voice", async () => {
    const named = retell({ version: 4, published: true, llmVersion: 4 });
    await ensureSalesAgent(named.client as never, { ...input, model: "grok-voice-3.0", voiceId: "xai-Other" });
    expect((named.client.updateAgent.mock.calls[0][1] as Record<string, unknown>).voice_id).toBe("xai-Other");

    const voiceOnly = retell({ version: 4, published: true, llmVersion: 4 });
    await ensureSalesAgent(voiceOnly.client as never, { ...input, voiceId: "xai-Other" });
    const llm = voiceOnly.client.updateLlm.mock.calls[0][1] as Record<string, unknown>;
    expect(llm.model).toBeUndefined();
    expect(llm.model_config).toBeUndefined();
    expect((voiceOnly.client.updateAgent.mock.calls[0][1] as Record<string, unknown>).voice_id).toBe("xai-Other");

    const text = retell({ version: 4, published: true, llmVersion: 4 });
    await ensureSalesAgent(text.client as never, { ...input, model: "claude-5.5-sonnet" });
    expect((text.client.updateLlm.mock.calls[0][1] as Record<string, unknown>).model).toBe("claude-5.5-sonnet");
    expect(text.client.updateAgent.mock.calls[0][1]).not.toHaveProperty("voice_id");
  });

  it("a new agent: gpt-4.1 with the text voice unless a model is named; a speech-to-speech one gets its own voice", () => {
    const base = { baseUrl: "https://app.everdoer.com", functionSecret: "s" };
    const plain = buildSalesAgentConfig(base);
    expect(plain.llm.model).toBe("gpt-4.1");
    expect(plain.agent("l").voice_id).toBe("11labs-Adrian");
    const grok = buildSalesAgentConfig({ ...base, model: "grok-voice-3.0" });
    expect(grok.llm.model).toBeUndefined();
    expect(grok.llm.model_config).toEqual({ type: "s2s", primary: { model: "grok-voice-3.0" } });
    expect(grok.agent("l").voice_id).toBe("xai-Liora");
  });

  it("the live agent is described from what Retell reports", () => {
    expect(describeLiveSalesAgent({ llm: { model_config: { type: "s2s", primary: { model: "grok-voice-3.0" } } }, agent: { voice_id: "xai-Liora", voice_speed: 0.92, version: 5, is_published: true } })).toEqual([
      "Model:  grok-voice-3.0 (speech-to-speech)",
      "Voice:  xai-Liora",
      "Speed:  0.92",
      "Agent:  version 5 (published)",
    ]);
    expect(describeLiveSalesAgent({ llm: { model: "gpt-4.1" }, agent: { voice_id: "11labs-Adrian" } })).toEqual(["Model:  gpt-4.1", "Voice:  11labs-Adrian", "Speed:  1 (not set)", "Agent:  version unknown"]);
  });

  it("--voice and --speed alone: only the voice and its speed are added to what an update sends; the model is untouched", async () => {
    const { client, calls } = retell({ version: 4, published: true, llmVersion: 4 });
    await ensureSalesAgent(client as never, { ...input, voiceId: "xai-Other", voiceSpeed: 0.92 });
    expect(calls).toEqual(["createVersion(base 4)", "updateLlm(llm_1, v5)", "updateAgent(post_call_analysis_data,voice_id,voice_speed,webhook_url)", "publish(v5)"]);
    expect(client.updateAgent.mock.calls[0][1]).toMatchObject({ voice_id: "xai-Other", voice_speed: 0.92 });
    const llm = client.updateLlm.mock.calls[0][1] as Record<string, unknown>;
    expect(llm.model).toBeUndefined();
    expect(llm.model_config).toBeUndefined();
  });

  it("a speed outside Retell's range is never sent", async () => {
    expect([0.5, 0.92, 2].every(validVoiceSpeed)).toBe(true);
    expect([0.4, 2.1, Number.NaN, "1", null].some(validVoiceSpeed)).toBe(false);
    const { client } = retell({ version: 4, published: true, llmVersion: 4 });
    await ensureSalesAgent(client as never, { ...input, voiceSpeed: 3 });
    expect(client.updateAgent.mock.calls[0][1]).not.toHaveProperty("voice_speed");
  });

  it("the voice list: one provider's voices (xai for a Grok model), optionally one gender, in id order", () => {
    const voices = [
      { voice_id: "xai-Zed", voice_name: "Zed", provider: "xai", gender: "male", accent: "American" },
      { voice_id: "xai-Liora", voice_name: "Liora", provider: "xai", gender: "female", accent: "American", preview_audio_url: "https://example.test/liora.mp3" },
      { voice_id: "11labs-Anna", voice_name: "Anna", provider: "elevenlabs", gender: "female" },
      { voice_id: "xai-Ara", voice_name: "Ara", provider: "xai", gender: "female" },
    ];
    expect(describeVoices(voices, { provider: "xai", gender: "female" })).toEqual(["xai-Ara    Ara  (female)", "xai-Liora  Liora  (female, American)  https://example.test/liora.mp3"]);
    expect(describeVoices(voices, { provider: "xai" })).toHaveLength(3);
    expect(describeVoices(voices, { provider: "cartesia" })).toEqual(["No voices matched."]);
  });

  it("the draft is read back when Retell's answer doesn't carry it", async () => {
    const { client, calls } = retell({ version: 4, published: true, llmVersion: 7 }, { draftInAnswer: false });
    await ensureSalesAgent(client as never, input);
    expect(calls).toEqual(["createVersion(base 4)", "updateLlm(llm_1, v8)", "updateAgent(post_call_analysis_data,webhook_url)", "publish(v5)"]);
  });

  it("an agent whose latest version is already a draft is written to as it is, then published: no extra version", async () => {
    const { client, calls } = retell({ version: 6, published: false, llmVersion: 6 });
    const result = await ensureSalesAgent(client as never, input);
    expect(calls).toEqual(["updateLlm(llm_1, v6)", "updateAgent(post_call_analysis_data,webhook_url)", "publish(v6)"]);
    expect(client.createAgentVersion).not.toHaveBeenCalled();
    expect(result.publish).toBe("published");
  });

  it("the agent's engine is never re-sent on an update (that would move the draft off its own LLM version)", async () => {
    const { client } = retell({ version: 4, published: true, llmVersion: 4 });
    await ensureSalesAgent(client as never, input);
    expect(client.updateAgent.mock.calls[0][1]).not.toHaveProperty("response_engine");
  });

  it("the LLM the agent actually runs on is the one updated, even if the setting names another", async () => {
    const { client, calls } = retell({ version: 4, published: true, llmVersion: 4 });
    const result = await ensureSalesAgent(client as never, { ...input, existing: { llmId: "llm_stale", agentId: "agent_1" } });
    expect(calls[1]).toBe("updateLlm(llm_1, v5)");
    expect(result.llmId).toBe("llm_1");
  });

  it("a publish that fails is reported, not thrown: the update is in a draft and says so", async () => {
    const { client, calls } = retell({ version: 4, published: true, llmVersion: 4 }, { publishFails: true });
    const result = await ensureSalesAgent(client as never, input);
    expect(calls).toEqual(["createVersion(base 4)", "updateLlm(llm_1, v5)", "updateAgent(post_call_analysis_data,webhook_url)"]);
    expect(result).toMatchObject({ version: 5, publish: { failed: "Could not publish agent" } });
  });

  it("a refused update is an error, and nothing is published", async () => {
    const { client } = retell({ version: 4, published: true, llmVersion: 4 });
    client.createAgentVersion.mockImplementation(async () => ({}));
    await expect(ensureSalesAgent(client as never, input)).rejects.toThrow(/Cannot update published LLM/);
    expect(client.publishAgentVersion).not.toHaveBeenCalled();
  });

  it("creating from nothing is what it was: one LLM, one agent on it, nothing to publish", async () => {
    const client = { createLlm: vi.fn(async () => ({ llm_id: "llm_new" })), createAgent: vi.fn(async () => ({ agent_id: "agent_new" })), updateLlm: vi.fn(), updateAgent: vi.fn(), getAgent: vi.fn(), createAgentVersion: vi.fn(), publishAgentVersion: vi.fn() };
    const result = await ensureSalesAgent(client as never, { baseUrl: "https://app.everdoer.com", functionSecret: "s" });
    expect(result).toEqual({ llmId: "llm_new", agentId: "agent_new", created: { llm: true, agent: true }, version: null, publish: "not_needed" });
    expect((client.createAgent.mock.calls[0] as unknown[])[0]).toMatchObject({ response_engine: { type: "retell-llm", llm_id: "llm_new" } });
    expect(client.getAgent).not.toHaveBeenCalled();
    expect(client.publishAgentVersion).not.toHaveBeenCalled();
  });
});

describe("the owner's name on calls", () => {
  const base = {
    companyName: "A1 Marine Care",
    customerName: "Kim",
    services: [],
    hoursText: null,
    serviceArea: null,
    transferNumber: null,
    persona: { name: "Marina", tone: null },
    note: null,
    callbackNumber: null,
    voicemail: "leave_message" as const,
    attempt: 1,
  };

  it("says the owner's name instead of \"the owner\" everywhere it talks about them", () => {
    const prompt = buildSalesCallPrompt({ ...base, reason: "owner_request", instructions: "Ask how the shrink wrap went.", ownerName: "Marcus" });
    expect(prompt).toContain("Marcus, the owner of A1 Marine Care, asked you to call Kim");
    expect(prompt).toContain('Marcus owns A1 Marine Care. Whenever you mention the owner, say "Marcus" (for example "Marcus will give you a call back"), never "the owner".');
    expect(prompt).toContain("Marcus's instructions for this call: «Ask how the shrink wrap went.»");
    expect(prompt).toContain("tell them Marcus will call them back");
    expect(prompt).not.toMatch(/tell them the owner/);
    expect(prompt).toContain('say only "Hi, is this Kim?" and then stop talking.');
    expect(prompt).toContain('once they have answered: say "Hey, it\'s Marina with A1 Marine Care. Just so you know, calls are recorded."');
    expect(prompt).not.toContain("the AI assistant over at");
  });

  it("without a name it still says \"the owner\"", () => {
    const prompt = buildSalesCallPrompt({ ...base, reason: "owner_request", instructions: "Ask how it went." });
    expect(prompt).toContain("The owner of A1 Marine Care asked you to call Kim");
    expect(prompt).toContain("tell them the owner will call them back");
    expect(prompt).not.toContain("Whenever you mention the owner");
  });

  it("the owner's name comes from Your AI, else the owner's profile, and goes to Retell as {{owner_name}}", async () => {
    const db = createFakeDb({
      organization_memberships: [{ organization_id: ORG, profile_id: "p1", role: "owner" }],
      profiles: [{ id: "p1", full_name: "Marcus Lebars" }],
    });
    expect(await resolveOwnerName(db.client, scope, { name: "Marina", tone: null, ownerName: "Marc" })).toBe("Marc");
    expect(await resolveOwnerName(db.client, scope, { name: "Marina", tone: null })).toBe("Marcus");
    expect(await resolveOwnerName(createFakeDb({}).client, scope, null)).toBeNull();
    expect(firstNameOf("  dana   r ")).toBe("Dana");

    const { dynamicVariables } = effectiveVoiceForProfile({ apiKey: "k", fromNumber: "+1", agentId: "a" }, null, { companyName: "A1 Marine Care", systemPrompt: "Hi", ownerName: "Marcus" });
    expect(dynamicVariables.owner_name).toBe("Marcus");
  });
});
