// @vitest-environment node
/**
 * The public live-demo routes (docs/live-demo.md):
 *   POST /api/public/demo/sessions                      open a session
 *   GET  /api/public/demo/sessions/[sessionId]/events   read its events as a stream
 * Proves: off unless switched on; only the marketing site's pages may call from a browser; the
 * tenant never comes from the request; the token is required, in a header, and a wrong token
 * looks exactly like an unknown session; limits are applied; the stream replays, resumes,
 * closes, and gives its slot back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

let db: FakeDb;
vi.mock("@/server/supabase/admin", () => ({ createSupabaseAdminClient: () => db.client }));

const enforceRateLimit = vi.fn();
let visitorIp = "203.0.113.9";
vi.mock("@/server/services/rate-limit", () => ({
  clientIp: () => visitorIp,
  trustedClientIp: () => visitorIp,
  enforceRateLimit: (...args: unknown[]) => enforceRateLimit(...args),
}));

import { GET as eventsGET, HEAD as eventsHEAD, OPTIONS as eventsOPTIONS } from "@/app/api/public/demo/sessions/[sessionId]/events/route";
import { OPTIONS as sessionsOPTIONS, POST as sessionsPOST } from "@/app/api/public/demo/sessions/route";
import { demoStreamCounts, resetDemoStreamsForTests } from "@/server/services/demo-sessions/live";
import { DEMO_TOKEN_RE, hashDemoToken, mintDemoToken, resetDemoOwnerCacheForTests } from "@/server/services/demo-sessions/store";

const ORG = "11111111-1111-4111-8111-111111111111";
const CO = "22222222-2222-4222-8222-222222222222";
const SESSION = "33333333-3333-4333-8333-333333333333";
const API = "https://api.everdoer.com";
const SITE = "https://everdoer.com";

interface RpcCall {
  name: string;
  args: Record<string, unknown>;
}
let rpcCalls: RpcCall[] = [];

function seed(tables: Record<string, Array<Record<string, unknown>>> = {}): void {
  db = createFakeDb({ companies: [{ id: CO, organization_id: ORG, name: "Everdoer" }], demo_sessions: [], demo_session_events: [], ...tables });
  rpcCalls = [];
  db.onRpc((name, args) => {
    rpcCalls.push({ name, args });
    if (name === "open_demo_session") {
      db.tables.demo_sessions.push({
        id: SESSION,
        organization_id: args.p_organization_id,
        company_id: args.p_company_id,
        token_hash: args.p_token_hash,
        status: "open",
        expires_at: args.p_expires_at,
        last_event_seq: 1,
      });
      db.tables.demo_session_events.push({ session_id: SESSION, organization_id: args.p_organization_id, seq: 1, type: "session.started", payload: {}, created_at: "2026-12-10T15:00:00.000Z" });
      return { data: SESSION, error: null };
    }
    return { data: null, error: null };
  });
}

function switchOn(): void {
  vi.stubEnv("EVERDOER_LIVE_DEMO_ENABLED", "1");
  vi.stubEnv("EVERDOER_CALLBACK_COMPANY_ID", CO);
}

function post(body?: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${API}/api/public/demo/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: SITE, ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  visitorIp = "203.0.113.9";
  seed();
  resetDemoOwnerCacheForTests();
  resetDemoStreamsForTests();
  enforceRateLimit.mockReset();
  enforceRateLimit.mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/public/demo/sessions", () => {
  it("is off unless switched on: 404, and nothing is read or written", async () => {
    for (const env of [{}, { EVERDOER_LIVE_DEMO_ENABLED: "1" }, { EVERDOER_CALLBACK_COMPANY_ID: CO }, { EVERDOER_LIVE_DEMO_ENABLED: "true", EVERDOER_CALLBACK_COMPANY_ID: CO }]) {
      vi.unstubAllEnvs();
      vi.stubEnv("EVERDOER_LIVE_DEMO_ENABLED", "");
      vi.stubEnv("EVERDOER_CALLBACK_COMPANY_ID", "");
      Object.entries(env).forEach(([k, v]) => vi.stubEnv(k, v));
      const res = await sessionsPOST(post({}));
      expect(res.status, JSON.stringify(env)).toBe(404);
    }
    expect(enforceRateLimit).not.toHaveBeenCalled();
    expect(db.queries).toEqual([]);
    expect(rpcCalls).toEqual([]);
  });

  it("opens a session for Everdoer's company and returns the token once", async () => {
    switchOn();
    const res = await sessionsPOST(post({ source: "home" }));
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    const { data } = (await res.json()) as { data: { sessionId: string; token: string; expiresAt: string; eventsPath: string } };
    expect(data.sessionId).toBe(SESSION);
    expect(data.token).toMatch(DEMO_TOKEN_RE);
    expect(data.eventsPath).toBe(`/api/public/demo/sessions/${SESSION}/events`);
    expect(Date.parse(data.expiresAt)).toBeGreaterThan(Date.now());
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].args).toMatchObject({ p_organization_id: ORG, p_company_id: CO, p_token_hash: hashDemoToken(data.token), p_source: "home" });
  });

  it("takes the tenant from the server, never the request", async () => {
    switchOn();
    const res = await sessionsPOST(
      post({ organizationId: "99999999-9999-4999-8999-999999999999", companyId: "88888888-8888-4888-8888-888888888888", p_company_id: "x", source: "home", token: "evds_mine", expiresAt: "2099-01-01" }),
    );
    expect(res.status).toBe(201);
    expect(rpcCalls[0].args.p_organization_id).toBe(ORG);
    expect(rpcCalls[0].args.p_company_id).toBe(CO);
    expect(JSON.stringify(rpcCalls[0].args)).not.toContain("99999999");
    expect(JSON.stringify(rpcCalls[0].args)).not.toContain("evds_mine");
    expect(Date.parse(String(rpcCalls[0].args.p_expires_at))).toBeLessThan(Date.now() + 13 * 3_600_000);
  });

  it("needs no body, and drops a source that isn't a short label", async () => {
    switchOn();
    expect((await sessionsPOST(post())).status).toBe(201);
    expect(rpcCalls[0].args).not.toHaveProperty("p_source");
    seed();
    expect((await sessionsPOST(post({ source: "https://everdoer.com/?email=a@b.c" }))).status).toBe(201);
    expect(rpcCalls[0].args).not.toHaveProperty("p_source");
  });

  it("refuses a browser on another website, before any limit or write", async () => {
    switchOn();
    const res = await sessionsPOST(post({}, { origin: "https://evil.example" }));
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(enforceRateLimit).not.toHaveBeenCalled();
    expect(rpcCalls).toEqual([]);
  });

  it("allows the sites in EVERDOER_SITE_ORIGINS, and a caller with no Origin (not a browser on another site)", async () => {
    switchOn();
    vi.stubEnv("EVERDOER_SITE_ORIGINS", "https://staging.everdoer.com, http://localhost:5173/");
    expect((await sessionsPOST(post({}, { origin: "http://localhost:5173" }))).status).toBe(201);
    seed();
    expect((await sessionsPOST(post({}, { origin: SITE }))).status).toBe(403); // the default list no longer applies
    seed();
    const noOrigin = await sessionsPOST(new Request(`${API}/api/public/demo/sessions`, { method: "POST" }));
    expect(noOrigin.status).toBe(201);
    expect(noOrigin.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("applies a per-visitor limit, then an overall one", async () => {
    switchOn();
    await sessionsPOST(post({}));
    expect(enforceRateLimit.mock.calls.map((c) => (c[1] as { scope: string; limit: number; windowSeconds: number; keyParts: string[] }))).toEqual([
      expect.objectContaining({ scope: "demo_session_open", limit: 12, windowSeconds: 600, keyParts: ["203.0.113.9"] }),
      expect.objectContaining({ scope: "demo_session_open_all", limit: 600, windowSeconds: 3600, keyParts: ["all"] }),
    ]);

    seed();
    const limited = new Response(JSON.stringify({ error: "Too many requests." }), { status: 429 });
    enforceRateLimit.mockResolvedValueOnce(limited);
    expect(await sessionsPOST(post({}))).toBe(limited);
    enforceRateLimit.mockResolvedValueOnce(null).mockResolvedValueOnce(limited);
    expect(await sessionsPOST(post({}))).toBe(limited);
    expect(rpcCalls).toEqual([]);
  });

  it("refuses an oversized or malformed body with nothing written", async () => {
    switchOn();
    expect((await sessionsPOST(post({ source: "home" }, { "content-length": "999999" }))).status).toBe(413);
    expect((await sessionsPOST(post(JSON.stringify({ pad: "x".repeat(3000) })))).status).toBe(413);
    expect((await sessionsPOST(post("{not json"))).status).toBe(400);
    expect((await sessionsPOST(post(["home"]))).status).toBe(400);
    expect((await sessionsPOST(post('"home"'))).status).toBe(400);
    expect(rpcCalls).toEqual([]);
  });

  it("answers 503 when the configured company doesn't exist", async () => {
    switchOn();
    seed({ companies: [] });
    const res = await sessionsPOST(post({}));
    expect(res.status).toBe(503);
    expect(rpcCalls).toEqual([]);
  });

  it("answers a generic 500 (with CORS, without internals) when the database fails", async () => {
    switchOn();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.onRpc(() => ({ data: null, error: { message: 'permission denied for function open_demo_session (token_hash "abc")' } }));
    const res = await sessionsPOST(post({}));
    expect(res.status).toBe(500);
    expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
    const body = (await res.json()) as { error: string; errorId?: string };
    expect(body.error).not.toMatch(/permission|token_hash|open_demo_session/);
    expect(body.errorId).toMatch(/^[0-9a-f]{8}$/);
  });

  it("answers the preflight for the marketing site only", () => {
    const ok = sessionsOPTIONS(new Request(`${API}/api/public/demo/sessions`, { method: "OPTIONS", headers: { origin: SITE } }));
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(ok.headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
    expect(ok.headers.get("access-control-allow-headers")).toContain("Content-Type");
    expect(ok.headers.get("vary")).toBe("Origin");
    const other = sessionsOPTIONS(new Request(`${API}/api/public/demo/sessions`, { method: "OPTIONS", headers: { origin: "https://evil.example" } }));
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("GET /api/public/demo/sessions/[sessionId]/events", () => {
  const TOKEN = mintDemoToken();
  const future = (): string => new Date(Date.now() + 3_600_000).toISOString();

  function withSession(overrides: Record<string, unknown> = {}, events: Array<Record<string, unknown>> = []): void {
    seed({
      demo_sessions: [{ id: SESSION, organization_id: ORG, company_id: CO, token_hash: hashDemoToken(TOKEN), status: "open", expires_at: future(), last_event_seq: 3, ...overrides }],
      demo_session_events: [
        { session_id: SESSION, organization_id: ORG, seq: 1, type: "session.started", payload: {}, created_at: "2026-12-10T15:00:01.000Z" },
        { session_id: SESSION, organization_id: ORG, seq: 2, type: "screen.show", payload: { section: "what-it-is", label: "What it does" }, created_at: "2026-12-10T15:00:02.000Z" },
        { session_id: SESSION, organization_id: ORG, seq: 3, type: "screen.show", payload: { section: "pricing" }, created_at: "2026-12-10T15:00:03.000Z" },
        ...events,
      ],
    });
  }

  function get(options: { id?: string; token?: string | null; headers?: Record<string, string>; query?: string; signal?: AbortSignal } = {}): [Request, { params: { sessionId: string } }] {
    const id = options.id ?? SESSION;
    const headers: Record<string, string> = { origin: SITE, ...options.headers };
    if (options.token !== null) headers.authorization = `Bearer ${options.token ?? TOKEN}`;
    return [new Request(`${API}/api/public/demo/sessions/${id}/events${options.query ?? ""}`, { headers, signal: options.signal }), { params: { sessionId: id } }];
  }

  /** Read the stream until `until` appears (or it closes). */
  async function readUntil(res: Response, until: string): Promise<string> {
    const reader = res.body?.getReader();
    if (!reader) throw new Error("no body");
    const decoder = new TextDecoder();
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      if (text.includes(until)) break;
    }
    reader.releaseLock();
    return text;
  }

  async function readAll(res: Response): Promise<string> {
    return await res.text();
  }

  function ids(text: string): string[] {
    return [...text.matchAll(/^id: (\d+)$/gm)].map((m) => m[1]);
  }

  it("is off unless switched on", async () => {
    withSession();
    const res = await eventsGET(...get());
    expect(res.status).toBe(404);
    expect(db.queries).toEqual([]);
    expect(enforceRateLimit).not.toHaveBeenCalled();
  });

  it("streams every stored event, then stays open", async () => {
    switchOn();
    withSession();
    const controller = new AbortController();
    const res = await eventsGET(...get({ signal: controller.signal }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(res.headers.get("x-accel-buffering")).toBe("no");
    expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(demoStreamCounts(SESSION)).toEqual({ total: 1, session: 1, visitors: 1 });

    const text = await readUntil(res, "id: 3\n");
    expect(text.startsWith("retry: 3000\n\n")).toBe(true);
    expect(ids(text)).toEqual(["1", "2", "3"]);
    expect(text).toContain('event: screen.show\ndata: {"seq":2,"type":"screen.show","at":"2026-12-10T15:00:02.000Z","data":{"section":"what-it-is","label":"What it does"}}');

    // The visitor leaves: the stream ends and its slot is free again.
    controller.abort();
    await res.body?.cancel().catch(() => undefined);
    await vi.waitFor(() => expect(demoStreamCounts(SESSION)).toEqual({ total: 0, session: 0, visitors: 0 }));
  });

  it("carries on after Last-Event-ID (or ?after=); the header wins", async () => {
    switchOn();
    withSession();
    const a = new AbortController();
    const afterHeader = await eventsGET(...get({ headers: { "last-event-id": "2" }, signal: a.signal }));
    expect(ids(await readUntil(afterHeader, "id: 3\n"))).toEqual(["3"]);
    a.abort();

    const b = new AbortController();
    const afterQuery = await eventsGET(...get({ query: "?after=1", signal: b.signal }));
    expect(ids(await readUntil(afterQuery, "id: 3\n"))).toEqual(["2", "3"]);
    b.abort();

    const c = new AbortController();
    const both = await eventsGET(...get({ headers: { "last-event-id": "2" }, query: "?after=0", signal: c.signal }));
    expect(ids(await readUntil(both, "id: 3\n"))).toEqual(["3"]);
    c.abort();

    const d = new AbortController();
    const junk = await eventsGET(...get({ headers: { "last-event-id": "2; drop table" }, signal: d.signal }));
    expect(ids(await readUntil(junk, "id: 3\n"))).toEqual(["1", "2", "3"]);
    d.abort();
  });

  it("gives the same 404 for no token, a wrong token, an unknown session and a malformed id", async () => {
    switchOn();
    withSession();
    const answers: string[] = [];
    for (const request of [
      get({ token: null }),
      get({ token: mintDemoToken() }),
      get({ token: "evds_short" }),
      get({ id: "44444444-4444-4444-8444-444444444444" }),
      get({ id: "not-a-uuid" }),
      get({ token: null, query: `?token=${TOKEN}` }), // the token is never read from the address
      get({ token: null, headers: { authorization: `Basic ${TOKEN}` } }),
      get({ token: null, headers: { cookie: `token=${TOKEN}` } }),
    ]) {
      const res = await eventsGET(...request);
      expect(res.status).toBe(404);
      answers.push(await res.text());
    }
    expect(new Set(answers).size).toBe(1);
    expect(demoStreamCounts().total).toBe(0);
  });

  it("refuses a browser on another website", async () => {
    switchOn();
    withSession();
    const res = await eventsGET(...get({ headers: { origin: "https://evil.example" } }));
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(db.queries).toEqual([]);
  });

  it("limits opens per visitor before looking anything up, and per session after", async () => {
    switchOn();
    withSession();
    const limited = new Response("slow down", { status: 429 });
    enforceRateLimit.mockResolvedValueOnce(limited);
    expect(await eventsGET(...get())).toBe(limited);
    expect(db.queries).toEqual([]);

    enforceRateLimit.mockResolvedValueOnce(null).mockResolvedValueOnce(limited);
    expect(await eventsGET(...get())).toBe(limited);
    expect(demoStreamCounts().total).toBe(0);
    expect(enforceRateLimit.mock.calls.map((c) => (c[1] as { scope: string; keyParts: string[] }))).toEqual([
      expect.objectContaining({ scope: "demo_stream_open", keyParts: ["203.0.113.9"] }),
      expect.objectContaining({ scope: "demo_stream_open", keyParts: ["203.0.113.9"] }),
      expect.objectContaining({ scope: "demo_stream_open_session", keyParts: [SESSION] }),
    ]);
  });

  it("allows three open streams for one session; the fourth waits its turn", async () => {
    switchOn();
    withSession();
    const controllers = [new AbortController(), new AbortController(), new AbortController()];
    const open: Response[] = [];
    for (const c of controllers) open.push(await eventsGET(...get({ signal: c.signal })));
    expect(open.map((r) => r.status)).toEqual([200, 200, 200]);

    const fourth = await eventsGET(...get());
    expect(fourth.status).toBe(429);
    expect(fourth.headers.get("retry-after")).toBe("5");

    controllers[0].abort();
    await vi.waitFor(() => expect(demoStreamCounts(SESSION).session).toBe(2));
    const d = new AbortController();
    expect((await eventsGET(...get({ signal: d.signal }))).status).toBe(200);
    [controllers[1], controllers[2], d].forEach((c) => c.abort());
    await vi.waitFor(() => expect(demoStreamCounts().total).toBe(0));
  });

  it("allows six open streams for one visitor, whatever the sessions; another visitor is unaffected", async () => {
    switchOn();
    const SECOND = "33333333-3333-4333-8333-333333333334";
    const THIRD = "33333333-3333-4333-8333-333333333335";
    seed({
      demo_sessions: [SESSION, SECOND, THIRD].map((id) => ({ id, organization_id: ORG, company_id: CO, token_hash: hashDemoToken(TOKEN), status: "open", expires_at: future(), last_event_seq: 0 })),
    });
    const controllers: AbortController[] = [];
    const openOn = async (id: string): Promise<number> => {
      const c = new AbortController();
      controllers.push(c);
      return (await eventsGET(...get({ id, signal: c.signal }))).status;
    };
    expect([await openOn(SESSION), await openOn(SESSION), await openOn(SESSION), await openOn(SECOND), await openOn(SECOND), await openOn(SECOND)]).toEqual([200, 200, 200, 200, 200, 200]);
    const seventh = await eventsGET(...get({ id: THIRD }));
    expect(seventh.status).toBe(429);
    expect(seventh.headers.get("retry-after")).toBe("5");

    visitorIp = "203.0.113.10";
    expect(await openOn(THIRD)).toBe(200);
    controllers.forEach((c) => c.abort());
    await vi.waitFor(() => expect(demoStreamCounts()).toEqual({ total: 0, session: 0, visitors: 0 }));
  });

  it("refuses HEAD without opening a stream", async () => {
    switchOn();
    withSession();
    const res = eventsHEAD(new Request(`${API}/api/public/demo/sessions/${SESSION}/events`, { method: "HEAD", headers: { origin: SITE, authorization: `Bearer ${TOKEN}` } }));
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, OPTIONS");
    expect(demoStreamCounts().total).toBe(0);
    expect(db.queries).toEqual([]);
  });

  it("replays an ended session through its ending, then closes by itself", async () => {
    switchOn();
    withSession({ status: "ended" }, [
      { session_id: SESSION, organization_id: ORG, seq: 4, type: "session.ended", payload: { reason: "call_ended" }, created_at: "2026-12-10T15:05:00.000Z" },
    ]);
    const res = await eventsGET(...get());
    expect(res.status).toBe(200);
    const text = await readAll(res);
    expect(ids(text)).toEqual(["1", "2", "3", "4"]);
    expect(text.trimEnd().endsWith('data: {"seq":4,"type":"session.ended","at":"2026-12-10T15:05:00.000Z","data":{"reason":"call_ended"}}')).toBe(true);
    expect(demoStreamCounts().total).toBe(0);
  });

  it("tells a visitor whose session ran out of time, then closes", async () => {
    switchOn();
    withSession({ expires_at: new Date(Date.now() - 60_000).toISOString() });
    const res = await eventsGET(...get({ headers: { "last-event-id": "3" } }));
    expect(res.status).toBe(200);
    const text = await readAll(res);
    expect(ids(text)).toEqual([]);
    expect(text).toMatch(/event: session\.ended\ndata: \{"seq":null,"type":"session\.ended","at":"[^"]+","data":\{"reason":"expired"\}\}\n\n$/);
    expect(demoStreamCounts().total).toBe(0);
  });

  it("answers a generic 500 when the lookup fails", async () => {
    switchOn();
    withSession();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.failNext("demo_sessions", "select", { message: "connection reset by peer" });
    const res = await eventsGET(...get());
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("connection reset");
    expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(demoStreamCounts().total).toBe(0);
  });

  it("answers the preflight with the headers the page sends", () => {
    const res = eventsOPTIONS(new Request(`${API}/api/public/demo/sessions/${SESSION}/events`, { method: "OPTIONS", headers: { origin: SITE } }));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(res.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
    expect(res.headers.get("access-control-allow-headers")).toBe("Authorization, Content-Type, Last-Event-ID");
  });
});
