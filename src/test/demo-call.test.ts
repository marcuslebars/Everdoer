// @vitest-environment node
/**
 * The call joins the session (docs/live-demo.md → "The call"): the link between a visitor's
 * session and the call they asked for, and the call's state written to that session's events.
 * Proves: the session is used only with the right token, for the one company, while it is open;
 * the token never reaches the lead; the page is told ringing / connected / ended or why not; a
 * call no session asked for writes nothing; nothing here can fail a lead or a call.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

let db: FakeDb;
vi.mock("@/server/supabase/admin", () => ({ createSupabaseAdminClient: () => db.client }));

import { callPlacement, CALL_NOT_PLACED, noteDemoCallState, verifiedDemoSession } from "@/server/services/demo-sessions/call";
import { DEMO_CALL_STATES, parseDemoEventInput } from "@/server/services/demo-sessions/events";
import { resetDemoStreamsForTests } from "@/server/services/demo-sessions/live";
import { findDemoSessionForCall, hashDemoToken, linkDemoSessionToCall, mintDemoToken } from "@/server/services/demo-sessions/store";
import { buildPublicFormEnvelope, publicFormSubmissionSchema } from "@/server/services/lead-intake/public-form-envelope";

const ORG = "11111111-1111-4111-8111-111111111111";
const CO = "22222222-2222-4222-8222-222222222222";
const OTHER_CO = "99999999-9999-4999-8999-999999999999";
const SESSION = "33333333-3333-4333-8333-333333333333";
const CALL = "44444444-4444-4444-8444-444444444444";
const OTHER_CALL = "55555555-5555-4555-8555-555555555555";
const NOW = Date.parse("2026-12-10T15:00:00.000Z");
const ON = { EVERDOER_LIVE_DEMO_ENABLED: "1", EVERDOER_CALLBACK_COMPANY_ID: CO };
const TOKEN = mintDemoToken();

interface Written {
  type: string;
  payload: unknown;
}

function seed(session: Record<string, unknown> = {}): { events: Written[]; ended: string[] } {
  db = createFakeDb({
    demo_sessions: [
      { id: SESSION, organization_id: ORG, company_id: CO, token_hash: hashDemoToken(TOKEN), status: "open", expires_at: new Date(NOW + 3_600_000).toISOString(), last_event_seq: 1, sales_call_id: null, ...session },
    ],
  });
  const events: Written[] = [];
  const ended: string[] = [];
  db.onRpc((name, args) => {
    const row = db.tables.demo_sessions.find((s) => s.id === args.p_session_id && s.status === "open");
    if (!row) return { data: null, error: null };
    row.last_event_seq = Number(row.last_event_seq) + 1;
    if (name === "append_demo_session_event") events.push({ type: String(args.p_type), payload: args.p_payload });
    if (name === "end_demo_session") {
      row.status = "ended";
      ended.push(String(args.p_reason));
    }
    return { data: row.last_event_seq, error: null };
  });
  return { events, ended };
}

afterEach(() => {
  resetDemoStreamsForTests();
  vi.restoreAllMocks();
});

describe("call.state in the catalogue", () => {
  it("takes the four states, with a sentence for the visitor when there is one", () => {
    for (const state of DEMO_CALL_STATES) expect(parseDemoEventInput("call.state", { state }).ok, state).toBe(true);
    expect(parseDemoEventInput("call.state", { state: "not_placed", reason: CALL_NOT_PLACED.later }).ok).toBe(true);
  });

  it("refuses anything else: other states, extra keys, an empty or oversized sentence", () => {
    for (const payload of [{ state: "dialing" }, {}, { state: "ringing", phone: "+17055550142" }, { state: "ended", salesCallId: CALL }, { state: "not_placed", reason: "" }, { state: "not_placed", reason: "x".repeat(201) }]) {
      expect(parseDemoEventInput("call.state", payload).ok, JSON.stringify(payload)).toBe(false);
    }
  });
});

describe("what the visitor is told when the call is queued", () => {
  it("ringing when it was dialled; otherwise why not, in words meant for them", () => {
    expect(callPlacement({ status: "placed" })).toEqual({ state: "ringing" });
    expect(callPlacement({ status: "deferred" })).toEqual({ state: "not_placed", reason: CALL_NOT_PLACED.later });
    expect(callPlacement({ status: "skipped" })).toEqual({ state: "not_placed", reason: CALL_NOT_PLACED.never });
    expect(callPlacement({ status: "already" })).toEqual({ state: "not_placed", reason: CALL_NOT_PLACED.already });
    expect(callPlacement({ status: "failed" })).toEqual({ state: "not_placed", reason: CALL_NOT_PLACED.failed });
    expect(callPlacement(null)).toEqual({ state: "not_placed", reason: CALL_NOT_PLACED.failed });
  });

  it("every sentence fits the event and none is the owner's line", () => {
    for (const sentence of Object.values(CALL_NOT_PLACED)) {
      expect(parseDemoEventInput("call.state", { state: "not_placed", reason: sentence }).ok, sentence).toBe(true);
      expect(sentence).not.toMatch(/Didn't call|I'll text you|the lead/);
    }
  });
});

describe("which session a form may bring", () => {
  const form = { organizationId: ORG, companyId: CO };
  const deps = { env: ON, nowMs: NOW };

  it("the right token, the right company, an open session", async () => {
    seed();
    expect(await verifiedDemoSession(SESSION, TOKEN, form, deps)).toEqual({ id: SESSION, organizationId: ORG, companyId: CO });
  });

  it("not with a wrong token, a missing half, or an unknown session", async () => {
    seed();
    expect(await verifiedDemoSession(SESSION, mintDemoToken(), form, deps)).toBeNull();
    expect(await verifiedDemoSession(SESSION, "evds_short", form, deps)).toBeNull();
    expect(await verifiedDemoSession(SESSION, undefined, form, deps)).toBeNull();
    expect(await verifiedDemoSession(undefined, TOKEN, form, deps)).toBeNull();
    expect(await verifiedDemoSession(OTHER_CALL, TOKEN, form, deps)).toBeNull();
  });

  it("not for any other company's form, even with a valid session and token", async () => {
    seed();
    expect(await verifiedDemoSession(SESSION, TOKEN, { organizationId: ORG, companyId: OTHER_CO }, deps)).toBeNull();
    expect(await verifiedDemoSession(SESSION, TOKEN, { organizationId: "66666666-6666-4666-8666-666666666666", companyId: CO }, deps)).toBeNull();
    expect(await verifiedDemoSession(SESSION, TOKEN, { organizationId: ORG, companyId: null }, deps)).toBeNull();
    // …and not when the sessions' company is a different one from this form's.
    expect(await verifiedDemoSession(SESSION, TOKEN, form, { env: { ...ON, EVERDOER_CALLBACK_COMPANY_ID: OTHER_CO }, nowMs: NOW })).toBeNull();
  });

  it("not when the live demo is off (and then the database isn't asked)", async () => {
    seed();
    expect(await verifiedDemoSession(SESSION, TOKEN, form, { env: { EVERDOER_CALLBACK_COMPANY_ID: CO }, nowMs: NOW })).toBeNull();
    expect(db.queries).toHaveLength(0);
  });

  it("not an ended session, and not one that has run out of time", async () => {
    seed({ status: "ended" });
    expect(await verifiedDemoSession(SESSION, TOKEN, form, deps)).toBeNull();
    seed({ expires_at: new Date(NOW - 1).toISOString() });
    expect(await verifiedDemoSession(SESSION, TOKEN, form, deps)).toBeNull();
  });

  it("a database error is no session, never a failed submission", async () => {
    seed();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.failNext("demo_sessions", "select", { message: "boom" });
    expect(await verifiedDemoSession(SESSION, TOKEN, form, deps)).toBeNull();
  });
});

describe("the form's fields", () => {
  const base = { name: "Sam Carter", phone: "705-555-0142", callConsent: true };

  it("takes the session's id and token, and works exactly as before without them", () => {
    expect(publicFormSubmissionSchema.safeParse({ ...base, demoSessionId: SESSION, demoSessionToken: TOKEN }).success).toBe(true);
    expect(publicFormSubmissionSchema.safeParse(base).success).toBe(true);
    expect(publicFormSubmissionSchema.safeParse({ ...base, demoSessionId: "not-a-uuid" }).success).toBe(false);
    expect(publicFormSubmissionSchema.safeParse({ ...base, demoSessionToken: "x".repeat(101) }).success).toBe(false);
  });

  it("neither the token nor the session id is copied into the lead", () => {
    const parsed = publicFormSubmissionSchema.parse({ ...base, demoSessionId: SESSION, demoSessionToken: TOKEN });
    const envelope = JSON.stringify(buildPublicFormEnvelope(parsed, { formType: "contact", companyName: "Everdoer", companySlug: "everdoer" }));
    expect(envelope).not.toContain(TOKEN);
    expect(envelope).not.toContain(SESSION);
    expect(envelope).not.toContain("demoSession");
  });
});

describe("linking a session to its call", () => {
  const session = { id: SESSION, organizationId: ORG, companyId: CO };

  it("links an open session once; a second call from the same page gets no link", async () => {
    seed();
    expect(await linkDemoSessionToCall(session, CALL)).toBe(true);
    expect(db.tables.demo_sessions[0].sales_call_id).toBe(CALL);
    expect(await linkDemoSessionToCall(session, OTHER_CALL)).toBe(false);
    expect(db.tables.demo_sessions[0].sales_call_id).toBe(CALL);
    expect(await findDemoSessionForCall(CALL)).toBe(SESSION);
    expect(await findDemoSessionForCall(OTHER_CALL)).toBeNull();
  });

  it("never an ended session, another company's, or junk ids", async () => {
    seed({ status: "ended" });
    expect(await linkDemoSessionToCall(session, CALL)).toBe(false);
    seed();
    expect(await linkDemoSessionToCall({ ...session, companyId: OTHER_CO }, CALL)).toBe(false);
    expect(await linkDemoSessionToCall(session, "call_abc")).toBe(false);
    expect(await findDemoSessionForCall("'; drop table demo_sessions; --")).toBeNull();
    expect(db.tables.demo_sessions[0].sales_call_id).toBeNull();
  });

  it("an ended session is not found by its call", async () => {
    seed({ sales_call_id: CALL, status: "ended" });
    expect(await findDemoSessionForCall(CALL)).toBeNull();
  });
});

describe("telling the page where the call has got to", () => {
  it("writes the state to the session that asked for the call", async () => {
    const { events, ended } = seed({ sales_call_id: CALL });
    expect(await noteDemoCallState(CALL, "ringing", undefined, { env: ON })).toBe(true);
    expect(await noteDemoCallState(CALL, "connected", undefined, { env: ON })).toBe(true);
    expect(events).toEqual([
      { type: "call.state", payload: { state: "ringing" } },
      { type: "call.state", payload: { state: "connected" } },
    ]);
    expect(ended).toEqual([]);
  });

  it("when the call ends, says so and ends the session with it; a second 'ended' writes nothing", async () => {
    const { events, ended } = seed({ sales_call_id: CALL });
    expect(await noteDemoCallState(CALL, "ended", undefined, { env: ON })).toBe(true);
    expect(events).toEqual([{ type: "call.state", payload: { state: "ended" } }]);
    expect(ended).toEqual(["call_ended"]);
    expect(db.tables.demo_sessions[0].status).toBe("ended");
    expect(await noteDemoCallState(CALL, "ended", undefined, { env: ON })).toBe(false);
    expect(events).toHaveLength(1);
  });

  it("a call that wasn't placed carries its sentence and leaves the session open (they can still build a preview)", async () => {
    const { events, ended } = seed({ sales_call_id: CALL });
    await noteDemoCallState(CALL, "not_placed", CALL_NOT_PLACED.later, { env: ON });
    expect(events).toEqual([{ type: "call.state", payload: { state: "not_placed", reason: CALL_NOT_PLACED.later } }]);
    expect(ended).toEqual([]);
  });

  it("a call no session asked for writes nothing", async () => {
    const { events } = seed({ sales_call_id: CALL });
    expect(await noteDemoCallState(OTHER_CALL, "connected", undefined, { env: ON })).toBe(false);
    expect(await noteDemoCallState(null, "connected", undefined, { env: ON })).toBe(false);
    expect(await noteDemoCallState(undefined, "ended", undefined, { env: ON })).toBe(false);
    expect(events).toEqual([]);
  });

  it("with the live demo off it doesn't even look", async () => {
    const { events } = seed({ sales_call_id: CALL });
    expect(await noteDemoCallState(CALL, "connected", undefined, { env: { EVERDOER_CALLBACK_COMPANY_ID: CO } })).toBe(false);
    expect(db.queries).toHaveLength(0);
    expect(events).toEqual([]);
  });

  it("never throws: a database error is logged and the call goes on", async () => {
    seed({ sales_call_id: CALL });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.failNext("demo_sessions", "select", { message: "connection reset" });
    await expect(noteDemoCallState(CALL, "connected", undefined, { env: ON })).resolves.toBe(false);
    expect(logged).toHaveBeenCalled();
  });
});
