// @vitest-environment node
/**
 * Live demo sessions, the service layer (docs/live-demo.md): tokens, whose sessions they are,
 * opening / finding / ending a session, appending and listing events, and the retention sweep.
 * The database functions themselves are proven against real Postgres in
 * scripts/sql-tests/zz_demo_sessions.test.sql; here they are stood in for.
 */
import { createHash } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

let db: FakeDb;
vi.mock("@/server/supabase/admin", () => ({ createSupabaseAdminClient: () => db.client }));

import { demoStreamCounts, registerDemoStream, resetDemoStreamsForTests } from "@/server/services/demo-sessions/live";
import {
  appendDemoEvent,
  createDemoSession,
  DEMO_TOKEN_RE,
  endDemoSession,
  findDemoSession,
  hashDemoToken,
  isDemoSessionId,
  listDemoEventsAfter,
  mintDemoToken,
  purgeDemoSessions,
  readDemoSessionState,
  resetDemoOwnerCacheForTests,
  resolveDemoOwner,
} from "@/server/services/demo-sessions/store";

const ORG = "11111111-1111-4111-8111-111111111111";
const CO = "22222222-2222-4222-8222-222222222222";
const SESSION = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";
const ENV = { EVERDOER_CALLBACK_COMPANY_ID: CO };
const NOW = Date.parse("2026-12-10T15:00:00.000Z");

interface RpcCall {
  name: string;
  args: Record<string, unknown>;
}

function seed(tables: Record<string, Array<Record<string, unknown>>> = {}): RpcCall[] {
  db = createFakeDb({
    companies: [{ id: CO, organization_id: ORG, name: "Everdoer" }],
    demo_sessions: [],
    demo_session_events: [],
    ...tables,
  });
  const calls: RpcCall[] = [];
  let nextSession = 0;
  db.onRpc((name, args) => {
    calls.push({ name, args });
    if (name === "open_demo_session") {
      nextSession += 1;
      const id = nextSession === 1 ? SESSION : `5555555${nextSession}-5555-4555-8555-555555555555`;
      db.tables.demo_sessions.push({
        id,
        organization_id: args.p_organization_id,
        company_id: args.p_company_id,
        token_hash: args.p_token_hash,
        status: "open",
        expires_at: args.p_expires_at,
        source: args.p_source ?? null,
        last_event_seq: 1,
      });
      return { data: id, error: null };
    }
    if (name === "append_demo_session_event") {
      const session = db.tables.demo_sessions.find((s) => s.id === args.p_session_id && s.status === "open");
      if (!session) return { data: null, error: null };
      session.last_event_seq = Number(session.last_event_seq) + 1;
      return { data: session.last_event_seq, error: null };
    }
    if (name === "end_demo_session") {
      const session = db.tables.demo_sessions.find((s) => s.id === args.p_session_id && s.status === "open");
      if (!session) return { data: null, error: null };
      session.status = "ended";
      session.last_event_seq = Number(session.last_event_seq) + 1;
      return { data: session.last_event_seq, error: null };
    }
    return { data: null, error: null };
  });
  return calls;
}

beforeEach(() => {
  resetDemoOwnerCacheForTests();
  resetDemoStreamsForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("tokens", () => {
  it("mints a long random token and keeps only its sha256", () => {
    const a = mintDemoToken();
    const b = mintDemoToken();
    expect(a).toMatch(DEMO_TOKEN_RE);
    expect(a).not.toBe(b);
    expect(hashDemoToken(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashDemoToken(a)).toBe(createHash("sha256").update(a).digest("hex"));
    expect(hashDemoToken(a)).not.toBe(hashDemoToken(b));
  });

  it("knows a session id from junk", () => {
    expect(isDemoSessionId(SESSION)).toBe(true);
    for (const junk of ["", "abc", `${SESSION}x`, `${SESSION}/events`, "33333333333343338333333333333333", null, 7]) {
      expect(isDemoSessionId(junk)).toBe(false);
    }
  });
});

describe("whose sessions these are", () => {
  it("is Everdoer's own company, with the organization read from the database", async () => {
    seed();
    expect(await resolveDemoOwner(db.client, ENV, NOW)).toEqual({ organizationId: ORG, companyId: CO });
  });

  it("is nobody when the company id is unset, malformed or names no company", async () => {
    seed();
    expect(await resolveDemoOwner(db.client, {}, NOW)).toBeNull();
    expect(await resolveDemoOwner(db.client, { EVERDOER_CALLBACK_COMPANY_ID: "not-a-uuid" }, NOW)).toBeNull();
    expect(await resolveDemoOwner(db.client, { EVERDOER_CALLBACK_COMPANY_ID: OTHER }, NOW)).toBeNull();
  });

  it("is looked up once, then remembered for five minutes", async () => {
    seed();
    await resolveDemoOwner(db.client, ENV, NOW);
    await resolveDemoOwner(db.client, ENV, NOW + 60_000);
    expect(db.queries.filter((q) => q.table === "companies")).toHaveLength(1);
    await resolveDemoOwner(db.client, ENV, NOW + 5 * 60_000);
    expect(db.queries.filter((q) => q.table === "companies")).toHaveLength(2);
  });

  it("is looked up again when the configured company changes", async () => {
    seed({ companies: [{ id: CO, organization_id: ORG }, { id: OTHER, organization_id: "99999999-9999-4999-8999-999999999999" }] });
    await resolveDemoOwner(db.client, ENV, NOW);
    expect(await resolveDemoOwner(db.client, { EVERDOER_CALLBACK_COMPANY_ID: OTHER }, NOW)).toEqual({
      organizationId: "99999999-9999-4999-8999-999999999999",
      companyId: OTHER,
    });
  });
});

describe("opening a session", () => {
  it("opens it for Everdoer's company with a hash of the token, and hands the token back once", async () => {
    const calls = seed();
    const session = await createDemoSession({ source: "home" }, { env: ENV, now: () => NOW });
    expect(session).not.toBeNull();
    expect(session?.id).toBe(SESSION);
    expect(session?.token).toMatch(DEMO_TOKEN_RE);
    expect(session?.expiresAt).toBe(new Date(NOW + 120 * 60_000).toISOString());
    expect(calls).toEqual([
      {
        name: "open_demo_session",
        args: {
          p_organization_id: ORG,
          p_company_id: CO,
          p_token_hash: hashDemoToken(session?.token ?? ""),
          p_expires_at: new Date(NOW + 120 * 60_000).toISOString(),
          p_source: "home",
        },
      },
    ]);
    // The token itself is nowhere in what was sent to the database.
    expect(JSON.stringify(calls)).not.toContain(session?.token ?? "?");
  });

  it("honours DEMO_SESSION_TTL_MINUTES", async () => {
    seed();
    const session = await createDemoSession({}, { env: { ...ENV, DEMO_SESSION_TTL_MINUTES: "15" }, now: () => NOW });
    expect(session?.expiresAt).toBe(new Date(NOW + 15 * 60_000).toISOString());
  });

  it("drops a source that isn't a short label (never stores an address)", async () => {
    for (const source of ["https://everdoer.com/?email=a@b.c", "Home Page", "x".repeat(41), "", null, undefined]) {
      const calls = seed();
      resetDemoOwnerCacheForTests();
      await createDemoSession({ source }, { env: ENV, now: () => NOW });
      expect(calls[0].args).not.toHaveProperty("p_source");
    }
  });

  it("opens nothing when no Everdoer company is configured", async () => {
    const calls = seed();
    expect(await createDemoSession({}, { env: {}, now: () => NOW })).toBeNull();
    expect(calls).toEqual([]);
  });

  it("fails loudly when the database refuses", async () => {
    seed();
    db.onRpc(() => ({ data: null, error: { message: "function open_demo_session does not exist" } }));
    await expect(createDemoSession({}, { env: ENV, now: () => NOW })).rejects.toThrow(/open_demo_session failed: function open_demo_session does not exist/);
    db.onRpc(() => ({ data: "nope", error: null }));
    await expect(createDemoSession({}, { env: ENV, now: () => NOW })).rejects.toThrow(/returned no session id/);
  });
});

describe("finding a session", () => {
  async function opened(): Promise<{ id: string; token: string }> {
    seed();
    const session = await createDemoSession({}, { env: ENV, now: () => NOW });
    if (!session) throw new Error("no session");
    return session;
  }

  it("needs the id AND the token", async () => {
    const { id, token } = await opened();
    expect(await findDemoSession(id, token)).toEqual({
      id,
      organizationId: ORG,
      companyId: CO,
      status: "open",
      expiresAtMs: NOW + 120 * 60_000,
      lastEventSeq: 1,
    });
    expect(await findDemoSession(id, mintDemoToken())).toBeNull(); // a well-formed token that isn't this session's
    expect(await findDemoSession(OTHER, token)).toBeNull(); // the right token on another id
  });

  it("asks the database nothing for a malformed id or token", async () => {
    const { id, token } = await opened();
    const before = db.queries.length;
    expect(await findDemoSession("not-a-uuid", token)).toBeNull();
    expect(await findDemoSession(id, "")).toBeNull();
    expect(await findDemoSession(id, "evds_short")).toBeNull();
    expect(await findDemoSession(id, `${token}x`)).toBeNull();
    expect(await findDemoSession(id, hashDemoToken(token))).toBeNull(); // the stored hash is not a token
    expect(db.queries.length).toBe(before);
  });

  it("reports an ended session as ended", async () => {
    const { id, token } = await opened();
    db.tables.demo_sessions[0].status = "ended";
    expect((await findDemoSession(id, token))?.status).toBe("ended");
    expect(await readDemoSessionState({ id, organizationId: ORG })).toEqual({ status: "ended", expiresAtMs: NOW + 120 * 60_000 });
  });

  it("reads a session's state pinned to its own organization", async () => {
    const { id } = await opened();
    expect(await readDemoSessionState({ id, organizationId: "99999999-9999-4999-8999-999999999999" })).toBeNull();
    const query = db.queries[db.queries.length - 1];
    expect(query.filters.map((f) => f.column)).toEqual(["id", "organization_id"]);
  });
});

describe("events", () => {
  it("lists a session's events after a number, oldest first, pinned to the session and its org", async () => {
    seed({
      demo_session_events: [
        // As PostgREST returns a timestamptz: microseconds and an offset.
        { session_id: SESSION, organization_id: ORG, seq: 3, type: "screen.show", payload: { section: "pricing" }, created_at: "2026-12-10T15:00:03.123456+00:00" },
        { session_id: SESSION, organization_id: ORG, seq: 1, type: "session.started", payload: {}, created_at: "2026-12-10T15:00:01.000Z" },
        { session_id: SESSION, organization_id: ORG, seq: 2, type: "screen.show", payload: ["odd"], created_at: "2026-12-10T15:00:02.000Z" },
        { session_id: OTHER, organization_id: ORG, seq: 2, type: "screen.show", payload: { section: "someone-elses" }, created_at: "2026-12-10T15:00:02.000Z" },
      ],
    });
    const events = await listDemoEventsAfter({ id: SESSION, organizationId: ORG }, 1, 100);
    expect(events).toEqual([
      // A payload that isn't an object (it can't be: the database checks) still comes out as one.
      { seq: 2, type: "screen.show", at: "2026-12-10T15:00:02.000Z", data: {} },
      // …and the page gets plain ISO.
      { seq: 3, type: "screen.show", at: "2026-12-10T15:00:03.123Z", data: { section: "pricing" } },
    ]);
    const query = db.queries[db.queries.length - 1];
    expect(query.table).toBe("demo_session_events");
    expect(query.filters).toEqual([
      { kind: "eq", column: "session_id", value: SESSION },
      { kind: "eq", column: "organization_id", value: ORG },
      { kind: "gt", column: "seq", value: 1 },
    ]);
    expect(await listDemoEventsAfter({ id: SESSION, organizationId: ORG }, 0, 2)).toHaveLength(2);
  });

  it("appends a catalogue event, with the event cap, and nudges this instance's streams", async () => {
    const calls = seed({ demo_sessions: [{ id: SESSION, organization_id: ORG, company_id: CO, status: "open", last_event_seq: 1 }] });
    const wake = vi.fn();
    const otherWake = vi.fn();
    registerDemoStream(SESSION, wake);
    registerDemoStream(OTHER, otherWake);

    const result = await appendDemoEvent(SESSION, "screen.show", { section: "pricing", label: " Plans and prices " });
    expect(result).toEqual({ ok: true, seq: 2 });
    expect(calls).toEqual([
      {
        name: "append_demo_session_event",
        args: { p_session_id: SESSION, p_type: "screen.show", p_payload: { section: "pricing", label: "Plans and prices" }, p_max_events: 500 },
      },
    ]);
    expect(wake).toHaveBeenCalledTimes(1);
    expect(otherWake).not.toHaveBeenCalled();
  });

  it("writes nothing for an event that isn't in the catalogue", async () => {
    const calls = seed({ demo_sessions: [{ id: SESSION, organization_id: ORG, company_id: CO, status: "open", last_event_seq: 1 }] });
    const wake = vi.fn();
    registerDemoStream(SESSION, wake);
    expect(await appendDemoEvent(SESSION, "screen.show", { section: "Not A Label" })).toMatchObject({ ok: false, reason: "invalid_payload" });
    expect(await appendDemoEvent(SESSION, "screen.show", { section: "pricing", extra: 1 })).toMatchObject({ ok: false, reason: "invalid_payload" });
    // session.* kinds belong to the database functions (the cast stands in for a careless caller).
    expect(await appendDemoEvent(SESSION, "session.ended" as "screen.show", { reason: "x" })).toEqual({ ok: false, reason: "unknown_type" });
    expect(calls).toEqual([]);
    expect(wake).not.toHaveBeenCalled();
  });

  it("says closed when the database wrote nothing, and nudges nobody", async () => {
    const calls = seed({ demo_sessions: [{ id: SESSION, organization_id: ORG, company_id: CO, status: "ended", last_event_seq: 4 }] });
    const wake = vi.fn();
    registerDemoStream(SESSION, wake);
    expect(await appendDemoEvent(SESSION, "screen.show", { section: "pricing" })).toEqual({ ok: false, reason: "closed" });
    expect(calls).toHaveLength(1);
    expect(await appendDemoEvent("not-a-uuid", "screen.show", { section: "pricing" })).toEqual({ ok: false, reason: "closed" });
    expect(calls).toHaveLength(1); // a malformed id never reaches the database
    expect(wake).not.toHaveBeenCalled();
  });

  it("throws when the database errors (the caller decides what a failure means)", async () => {
    seed();
    db.onRpc(() => ({ data: null, error: { message: "connection reset" } }));
    await expect(appendDemoEvent(SESSION, "screen.show", { section: "pricing" })).rejects.toThrow(/append_demo_session_event failed: connection reset/);
    await expect(endDemoSession(SESSION)).rejects.toThrow(/end_demo_session failed: connection reset/);
  });

  it("ends a session once, with a reason, and nudges its streams so they close", async () => {
    const calls = seed({ demo_sessions: [{ id: SESSION, organization_id: ORG, company_id: CO, status: "open", last_event_seq: 2 }] });
    const wake = vi.fn();
    registerDemoStream(SESSION, wake);
    expect(await endDemoSession(SESSION, "call_ended")).toBe(3);
    expect(calls[0]).toEqual({ name: "end_demo_session", args: { p_session_id: SESSION, p_reason: "call_ended" } });
    expect(wake).toHaveBeenCalledTimes(1);
    expect(await endDemoSession(SESSION, "call_ended")).toBeNull();
    expect(wake).toHaveBeenCalledTimes(1);
    expect(await endDemoSession("not-a-uuid")).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it("replaces a reason that isn't a short label", async () => {
    const calls = seed({ demo_sessions: [{ id: SESSION, organization_id: ORG, company_id: CO, status: "open", last_event_seq: 1 }] });
    await endDemoSession(SESSION, "Because <b>reasons</b>");
    expect(calls[0].args.p_reason).toBe("ended");
  });
});

describe("retention", () => {
  const day = 86_400_000;
  function sessions() {
    return [
      { id: "a0000000-0000-4000-8000-000000000001", organization_id: ORG, expires_at: new Date(NOW - 31 * day).toISOString() },
      { id: "a0000000-0000-4000-8000-000000000002", organization_id: ORG, expires_at: new Date(NOW - 45 * day).toISOString() },
      { id: "a0000000-0000-4000-8000-000000000003", organization_id: ORG, expires_at: new Date(NOW - 29 * day).toISOString() },
      { id: "a0000000-0000-4000-8000-000000000004", organization_id: ORG, expires_at: new Date(NOW + 60_000).toISOString() },
    ];
  }

  it("deletes sessions that expired more than 30 days ago, and only those", async () => {
    seed({ demo_sessions: sessions() });
    expect(await purgeDemoSessions(db.client, NOW, { env: {} })).toBe(2);
    expect(db.tables.demo_sessions.map((s) => String(s.id).slice(-1))).toEqual(["3", "4"]);
    expect(await purgeDemoSessions(db.client, NOW, { env: {} })).toBe(0);
  });

  it("honours DEMO_SESSION_RETENTION_DAYS and works in bounded batches", async () => {
    seed({ demo_sessions: sessions() });
    expect(await purgeDemoSessions(db.client, NOW, { env: { DEMO_SESSION_RETENTION_DAYS: "40" } })).toBe(1);
    expect(db.tables.demo_sessions).toHaveLength(3);
    seed({ demo_sessions: sessions() });
    expect(await purgeDemoSessions(db.client, NOW, { env: {}, batch: 1 })).toBe(1);
    expect(db.tables.demo_sessions).toHaveLength(3);
  });

  it("only counts on a dry run", async () => {
    seed({ demo_sessions: sessions() });
    expect(await purgeDemoSessions(db.client, NOW, { env: {}, dryRun: true })).toBe(2);
    expect(db.tables.demo_sessions).toHaveLength(4);
  });

  it("never throws: a failure is logged and counts as nothing deleted", async () => {
    seed({ demo_sessions: sessions() });
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.failNext("demo_sessions", "select", { message: 'relation "demo_sessions" does not exist' });
    expect(await purgeDemoSessions(db.client, NOW, { env: {} })).toBe(0);
    db.failNext("demo_sessions", "delete", { message: "deadlock" });
    expect(await purgeDemoSessions(db.client, NOW, { env: {} })).toBe(0);
    expect(errors).toHaveBeenCalledTimes(2);
    expect(db.tables.demo_sessions).toHaveLength(4);
  });
});

describe("this instance's streams", () => {
  it("gives each session, each visitor and the instance a limit, and gives slots back", () => {
    const limits = { perSession: 2, perVisitor: 3, perInstance: 4 };
    const from = (visitor: string | null) => ({ visitor, limits });
    const a = registerDemoStream(SESSION, () => undefined, from("203.0.113.1"));
    const b = registerDemoStream(SESSION, () => undefined, from("203.0.113.1"));
    // The session has its two.
    expect(registerDemoStream(SESSION, () => undefined, from("203.0.113.2"))).toEqual({ refused: "session_busy" });
    const c = registerDemoStream(OTHER, () => undefined, from("203.0.113.1"));
    // That visitor has their three (on any sessions).
    expect(registerDemoStream("66666666-6666-4666-8666-666666666666", () => undefined, from("203.0.113.1"))).toEqual({ refused: "visitor_busy" });
    const d = registerDemoStream("66666666-6666-4666-8666-666666666666", () => undefined, from("203.0.113.2"));
    // The instance has its four.
    expect(registerDemoStream("77777777-7777-4777-8777-777777777777", () => undefined, from("203.0.113.3"))).toEqual({ refused: "instance_busy" });
    expect(demoStreamCounts(SESSION)).toEqual({ total: 4, session: 2, visitors: 2 });

    if ("release" in a) {
      a.release();
      a.release(); // twice is once
    }
    expect(demoStreamCounts(SESSION)).toEqual({ total: 3, session: 1, visitors: 2 });
    expect("release" in registerDemoStream(SESSION, () => undefined, from("203.0.113.1"))).toBe(true);
    for (const slot of [b, c, d]) if ("release" in slot) slot.release();
    expect(demoStreamCounts(OTHER)).toEqual({ total: 1, session: 0, visitors: 1 });
  });

  it("counts visitors with no known address together (a shared, not an unlimited, allowance)", () => {
    const limits = { perSession: 9, perVisitor: 2, perInstance: 9 };
    registerDemoStream(SESSION, () => undefined, { visitor: null, limits });
    registerDemoStream(OTHER, () => undefined, { visitor: "  ", limits });
    expect(registerDemoStream("66666666-6666-4666-8666-666666666666", () => undefined, { limits })).toEqual({ refused: "visitor_busy" });
  });

  it("a stream that throws when nudged doesn't stop the others", async () => {
    seed({ demo_sessions: [{ id: SESSION, organization_id: ORG, company_id: CO, status: "open", last_event_seq: 1 }] });
    const good = vi.fn();
    registerDemoStream(SESSION, () => {
      throw new Error("closing");
    });
    registerDemoStream(SESSION, good);
    expect(await appendDemoEvent(SESSION, "screen.show", { section: "pricing" })).toEqual({ ok: true, seq: 2 });
    expect(good).toHaveBeenCalledTimes(1);
  });
});
