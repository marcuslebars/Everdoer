// @vitest-environment node
/**
 * POST /api/public/demo/sessions/[sessionId]/build (docs/live-demo.md, "Preview builds"): the
 * one route in a live demo that spends money before anyone has paid. Proves every refusal comes
 * before a build is queued, in the documented order; that the tenant comes from the session and
 * never the request; that the bot check must really pass; that a recent card is shown again for
 * free; and that the build is started without being waited for, with its slot given back.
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

const verifyTurnstile = vi.fn();
vi.mock("@/server/services/turnstile", () => ({ verifyTurnstile: (...args: unknown[]) => verifyTurnstile(...args) }));

const runPreviewBuild = vi.fn();
vi.mock("@/server/services/demo-sessions/build", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/demo-sessions/build")>()),
  runPreviewBuild: (...args: unknown[]) => runPreviewBuild(...args),
}));

import { NextResponse } from "next/server";

import { OPTIONS, POST } from "@/app/api/public/demo/sessions/[sessionId]/build/route";
import { NO_BUSINESS_FACTS } from "@/server/ai/business-reader";
import { resetBuildSlotsForTests, runningBuilds, takeBuildSlot } from "@/server/services/demo-sessions/build";
import { buildAgentCard } from "@/server/services/demo-sessions/card";
import { DEMO_BUILD_TIMEOUT_MS, DEMO_BUILDS_PER_INSTANCE, DEMO_BUILDS_PER_SESSION } from "@/server/services/demo-sessions/config";
import { PRACTICE_TIMEOUT_MS } from "@/server/services/demo-sessions/practice";
import { hashDemoToken, mintDemoToken } from "@/server/services/demo-sessions/store";

const ORG = "11111111-1111-4111-8111-111111111111";
const CO = "22222222-2222-4222-8222-222222222222";
const SESSION = "33333333-3333-4333-8333-333333333333";
const OTHER_SESSION = "44444444-4444-4444-8444-444444444444";
const API = "https://api.everdoer.com";
const SITE = "https://everdoer.com";
const TOKEN = mintDemoToken();

const CARD = buildAgentCard({
  homepageUrl: "https://northshoresnow.ca/",
  crawl: { pages: [{ url: "https://northshoresnow.ca/", text: "Spring cleanup — $250 per visit." }], hoursText: null, phones: [], description: null },
  business: NO_BUSINESS_FACTS,
  drafts: [{ name: "Spring cleanup", description: null, pricingType: "flat", baseCents: 25_000 }],
});

type Row = Record<string, unknown>;

function seed(options: { session?: Row; builds?: Row[] } = {}): void {
  db = createFakeDb({
    companies: [{ id: CO, organization_id: ORG, name: "Everdoer" }],
    demo_sessions: [
      {
        id: SESSION,
        organization_id: ORG,
        company_id: CO,
        token_hash: hashDemoToken(TOKEN),
        status: "open",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        last_event_seq: 1,
        ...options.session,
      },
    ],
    demo_builds: options.builds ?? [],
  });
}

function oldBuild(overrides: Row = {}): Row {
  return { id: `b-${Math.random().toString(36).slice(2, 8)}`, organization_id: ORG, session_id: OTHER_SESSION, site_key: "elsewhere.ca", status: "done", reused_from: null, created_at: new Date(Date.now() - 60_000).toISOString(), ...overrides };
}

function switchOn(): void {
  vi.stubEnv("EVERDOER_LIVE_DEMO_ENABLED", "1");
  vi.stubEnv("EVERDOER_LIVE_DEMO_BUILDS", "1");
  vi.stubEnv("EVERDOER_CALLBACK_COMPANY_ID", CO);
  vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
  vi.stubEnv("TURNSTILE_SECRET_KEY", "ts-secret");
  vi.stubEnv("DEMO_BUILD_DAILY_CAP", "");
  vi.stubEnv("EVERDOER_LIVE_DEMO_TESTS", "");
}

interface Call {
  body?: unknown;
  token?: string | null;
  origin?: string | null;
  sessionId?: string;
}

function call(options: Call = {}): Promise<NextResponse> {
  const sessionId = options.sessionId ?? SESSION;
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.origin !== null) headers.origin = options.origin ?? SITE;
  if (options.token !== null) headers.authorization = `Bearer ${options.token ?? TOKEN}`;
  const body = options.body === undefined ? { website: "northshoresnow.ca", turnstileToken: "tt-ok" } : options.body;
  const request = new Request(`${API}/api/public/demo/sessions/${sessionId}/build`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
  return POST(request, { params: { sessionId } });
}

async function refusal(response: NextResponse): Promise<{ status: number; code: string | undefined; error: string }> {
  const body = (await response.json()) as { error: string; code?: string };
  return { status: response.status, code: body.code, error: body.error };
}

const builds = (): Row[] => db.tables.demo_builds;
const limitScopes = (): string[] => enforceRateLimit.mock.calls.map((args) => (args[1] as { scope: string }).scope);

beforeEach(() => {
  visitorIp = "203.0.113.9";
  seed();
  resetBuildSlotsForTests();
  enforceRateLimit.mockReset();
  enforceRateLimit.mockResolvedValue(null);
  verifyTurnstile.mockReset();
  verifyTurnstile.mockResolvedValue({ ok: true });
  runPreviewBuild.mockReset();
  runPreviewBuild.mockResolvedValue({ status: "done", card: CARD, reused: false });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("starting a build", () => {
  it("queues it for the session's own tenant, starts it without waiting, and says only that it started", async () => {
    switchOn();
    let finishBuild: (value: unknown) => void = () => undefined;
    runPreviewBuild.mockReturnValue(new Promise((resolve) => (finishBuild = resolve)));

    const response = await call({ body: { website: "https://www.NorthShoreSnow.ca/services?utm=1#top", turnstileToken: "tt-ok", organizationId: "evil-org", companyId: "evil-co", sessionId: OTHER_SESSION } });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ data: { status: "started", site: "northshoresnow.ca", reused: false } });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();

    // The row: the session's organization, the address without its query string.
    expect(builds()).toHaveLength(1);
    expect(builds()[0]).toMatchObject({ organization_id: ORG, session_id: SESSION, website: "https://www.northshoresnow.ca/services", site_key: "northshoresnow.ca" });
    expect(builds()[0]).not.toHaveProperty("reused_from");
    expect(JSON.stringify(builds())).not.toContain("evil");

    // The runner got the job and is still going: the route didn't wait, and its slot is held.
    expect(runPreviewBuild).toHaveBeenCalledTimes(1);
    expect(runPreviewBuild.mock.calls[0]).toEqual([{ buildId: builds()[0].id, session: { id: SESSION, organizationId: ORG, companyId: CO }, website: "https://www.northshoresnow.ca/services" }]);
    expect(runningBuilds()).toBe(1);
    finishBuild({ status: "done", card: CARD, reused: false });
    await vi.waitFor(() => expect(runningBuilds()).toBe(0));

    // The bot check saw the visitor's token; both limits were applied to the visitor's address.
    expect(verifyTurnstile).toHaveBeenCalledTimes(1);
    expect(verifyTurnstile.mock.calls[0][1]).toBe("tt-ok");
    expect(enforceRateLimit.mock.calls.map((args) => args[1])).toEqual([
      expect.objectContaining({ scope: "demo_build_route", limit: 30, windowSeconds: 600, keyParts: ["203.0.113.9"] }),
      expect.objectContaining({ scope: "demo_build_start", limit: 5, windowSeconds: 3600, keyParts: ["203.0.113.9"], logContext: { organizationId: ORG, companyId: CO } }),
    ]);
  });

  it("gives the slot back a minute after the time limit even if the runner never returns", async () => {
    switchOn();
    vi.useFakeTimers();
    runPreviewBuild.mockReturnValue(new Promise(() => undefined)); // a run that hangs for good
    expect((await call()).status).toBe(202);
    expect(runningBuilds()).toBe(1);
    await vi.advanceTimersByTimeAsync(DEMO_BUILD_TIMEOUT_MS + 59_999);
    expect(runningBuilds()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(runningBuilds()).toBe(0);
    vi.useRealTimers();
  });

  it("gives the slot back when the runner fails, and never lets that reach the caller", async () => {
    switchOn();
    runPreviewBuild.mockRejectedValue(new Error("the runner should never throw, but if it does"));
    const response = await call();
    expect(response.status).toBe(202);
    await vi.waitFor(() => expect(runningBuilds()).toBe(0));
  });

  it("answers a preflight for the marketing site only", () => {
    const allowed = OPTIONS(new Request(`${API}/api/public/demo/sessions/${SESSION}/build`, { method: "OPTIONS", headers: { origin: SITE } }));
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(allowed.headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
    expect(allowed.headers.get("access-control-allow-headers")).toContain("Authorization");
    const other = OPTIONS(new Request(`${API}/api/public/demo/sessions/${SESSION}/build`, { method: "OPTIONS", headers: { origin: "https://evil.example" } }));
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("refusals, in order, each before anything is queued", () => {
  afterEach(() => {
    expect(builds()).toEqual([]);
    expect(runPreviewBuild).not.toHaveBeenCalled();
    expect(runningBuilds()).toBe(0);
  });

  it("1. is off unless BOTH switches are on: 404, and nothing is read", async () => {
    const full = { EVERDOER_LIVE_DEMO_ENABLED: "1", EVERDOER_LIVE_DEMO_BUILDS: "1", EVERDOER_CALLBACK_COMPANY_ID: CO };
    const partial: Array<Record<string, string>> = [
      {},
      { ...full, EVERDOER_LIVE_DEMO_BUILDS: "" },
      { ...full, EVERDOER_LIVE_DEMO_BUILDS: "true" },
      { ...full, EVERDOER_LIVE_DEMO_ENABLED: "" },
      { ...full, EVERDOER_CALLBACK_COMPANY_ID: "" },
    ];
    for (const env of partial) {
      vi.unstubAllEnvs();
      for (const name of Object.keys(full)) vi.stubEnv(name, "");
      vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
      vi.stubEnv("TURNSTILE_SECRET_KEY", "ts-secret");
      Object.entries(env).forEach(([name, value]) => vi.stubEnv(name, value));
      const response = await call();
      expect(response.status, JSON.stringify(env)).toBe(404);
      expect(await response.json()).toEqual({ error: "Not found." });
    }
    expect(enforceRateLimit).not.toHaveBeenCalled();
    expect(verifyTurnstile).not.toHaveBeenCalled();
    expect(db.queries).toEqual([]);
  });

  it("2. refuses a browser on another website", async () => {
    switchOn();
    expect(await refusal(await call({ origin: "https://evil.example" }))).toMatchObject({ status: 403, code: "origin" });
    expect(enforceRateLimit).not.toHaveBeenCalled();
    expect(db.queries).toEqual([]);
  });

  it("3. applies the loose per-visitor limit before looking anything up", async () => {
    switchOn();
    enforceRateLimit.mockResolvedValueOnce(NextResponse.json({ error: "Too many requests. Please slow down and try again shortly." }, { status: 429 }));
    expect((await call()).status).toBe(429);
    expect(limitScopes()).toEqual(["demo_build_route"]);
    expect(db.queries).toEqual([]);
  });

  it("4. needs the session's id AND its token; a wrong token looks like an unknown session", async () => {
    switchOn();
    const answers = [
      await call({ sessionId: "not-a-uuid" }),
      await call({ token: null }),
      await call({ token: "evds_short" }),
      await call({ token: mintDemoToken() }), // well formed, someone else's
      await call({ sessionId: OTHER_SESSION }), // unknown session, a real token
    ];
    for (const response of answers) {
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "Not found." });
    }
    expect(verifyTurnstile).not.toHaveBeenCalled();
    // The first three never reached the database.
    expect(db.queries.filter((q) => q.table === "demo_sessions")).toHaveLength(2);
  });

  it("4b. refuses a session that has ended or run out of time", async () => {
    switchOn();
    seed({ session: { status: "ended" } });
    expect(await refusal(await call())).toMatchObject({ status: 409, code: "session_ended" });
    seed({ session: { expires_at: new Date(Date.now() - 1_000).toISOString() } });
    expect(await refusal(await call())).toMatchObject({ status: 409, code: "session_ended" });
    expect(verifyTurnstile).not.toHaveBeenCalled();
  });

  it("5. refuses a body that is too large, isn't JSON, or has no address", async () => {
    switchOn();
    expect(await refusal(await call({ body: { website: "northshoresnow.ca", turnstileToken: "t".repeat(7_000) } }))).toMatchObject({ status: 413, code: "too_large" });
    expect(await refusal(await call({ body: "{not json" }))).toMatchObject({ status: 400, code: "invalid" });
    for (const body of [{}, { website: "" }, { website: 7 }, { website: ["northshoresnow.ca"] }, { url: "northshoresnow.ca" }, { website: "northshoresnow.ca", turnstileToken: "" }]) {
      expect(await refusal(await call({ body })), JSON.stringify(body)).toMatchObject({ status: 400, code: "invalid" });
    }
    expect(verifyTurnstile).not.toHaveBeenCalled();
  });

  it("5b. refuses an address it won't read, with a sentence that says what to enter", async () => {
    switchOn();
    const cases: Array<[string, string, RegExp]> = [
      ["not an address", "invalid_website", /like yourbusiness\.ca/],
      ["facebook.com/northshoresnow", "not_a_site", /your business's own website/],
      ["http://169.254.169.254/latest/meta-data/", "unreachable", /public website/],
      ["http://10.0.0.5/admin", "unreachable", /public website/],
      ["http://localhost:3000/", "invalid_website", /like yourbusiness\.ca/],
      ["https://northshoresnow.ca:8443/", "unreachable", /public website/],
    ];
    for (const [website, code, sentence] of cases) {
      const answer = await refusal(await call({ body: { website, turnstileToken: "tt-ok" } }));
      expect(answer, website).toMatchObject({ status: 400, code });
      expect(answer.error, website).toMatch(sentence);
    }
    // None of them cost the visitor a bot check or a build from their allowance.
    expect(verifyTurnstile).not.toHaveBeenCalled();
    expect(limitScopes().filter((scope) => scope === "demo_build_start")).toEqual([]);
    expect(db.queries.filter((q) => q.table === "demo_builds")).toEqual([]);
  });

  it("6. never runs unguarded: no model key, or no bot-check secret, means no builds", async () => {
    switchOn();
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await refusal(await call())).toMatchObject({ status: 503, code: "unavailable" });
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    // (Without the secret verifyTurnstile would wave everyone through: the route must not get that far.)
    expect(await refusal(await call())).toMatchObject({ status: 503, code: "unavailable" });
    expect(verifyTurnstile).not.toHaveBeenCalled();
    expect(db.queries.filter((q) => q.table === "demo_builds")).toEqual([]);
  });

  it("7. stops a session at its allowance, before asking the visitor to prove anything", async () => {
    switchOn();
    const used = Array.from({ length: DEMO_BUILDS_PER_SESSION }, (_, i) => oldBuild({ id: `b-${i}`, session_id: SESSION, status: i === 0 ? "failed" : "done" }));
    seed({ builds: used });
    expect(await refusal(await call())).toMatchObject({ status: 429, code: "session_limit" });
    expect(verifyTurnstile).not.toHaveBeenCalled();
    db.tables.demo_builds.length = 0;
  });

  it("8. needs the bot check to really pass", async () => {
    switchOn();
    for (const result of [
      { ok: false, reason: "missing_token" },
      { ok: false, reason: "invalid_token" },
    ]) {
      verifyTurnstile.mockResolvedValueOnce(result);
      expect(await refusal(await call()), JSON.stringify(result)).toMatchObject({ status: 403, code: "challenge_failed" });
    }
    // Cloudflare couldn't be reached: a form is let through on that; a build is not.
    verifyTurnstile.mockResolvedValueOnce({ ok: true, degraded: true });
    const soft = await call();
    expect(await refusal(soft)).toMatchObject({ status: 503, code: "challenge_unavailable" });
    expect(soft.headers.get("retry-after")).toBe("10");
    // A failed check doesn't use up one of the visitor's builds.
    expect(limitScopes().filter((scope) => scope === "demo_build_start")).toEqual([]);
    // No token at all still reaches the verifier (which refuses it), never skips it.
    verifyTurnstile.mockResolvedValueOnce({ ok: false, reason: "missing_token" });
    await call({ body: { website: "northshoresnow.ca" } });
    expect(verifyTurnstile).toHaveBeenLastCalledWith(expect.anything(), undefined);
  });

  it("9. applies the visitor's build limit", async () => {
    switchOn();
    enforceRateLimit.mockImplementation(async (_request: Request, options: { scope: string }) =>
      options.scope === "demo_build_start" ? NextResponse.json({ error: "Too many requests. Please slow down and try again shortly." }, { status: 429 }) : null,
    );
    expect((await call()).status).toBe(429);
    expect(limitScopes()).toEqual(["demo_build_route", "demo_build_start"]);
  });

  it("11. stops at the daily cap, everyone together", async () => {
    switchOn();
    vi.stubEnv("DEMO_BUILD_DAILY_CAP", "3");
    seed({ builds: [oldBuild(), oldBuild({ status: "failed" }), oldBuild({ status: "running" })] });
    const answer = await refusal(await call());
    expect(answer).toMatchObject({ status: 503, code: "daily_limit" });
    expect(answer.error).toMatch(/Ask Everly to call you instead/);
    db.tables.demo_builds.length = 0;
  });

  it("11b. counts only builds that read a website in the last day, and refuses when it can't count", async () => {
    switchOn();
    vi.stubEnv("DEMO_BUILD_DAILY_CAP", "0"); // none at all
    expect(await refusal(await call())).toMatchObject({ status: 503, code: "daily_limit" });

    vi.stubEnv("DEMO_BUILD_DAILY_CAP", "3");
    db.failNext("demo_builds", "select"); // the session's own count
    expect((await call()).status).toBe(500);
    // The daily count fails (the session count before it succeeds): refuse, never build blind.
    const select = db.client as unknown as { from: (table: string) => unknown };
    const from = select.from.bind(select);
    let buildReads = 0;
    vi.spyOn(select, "from").mockImplementation((table: string) => {
      if (table === "demo_builds" && ++buildReads === 3) db.failNext("demo_builds", "select", { message: "connection reset" });
      return from(table);
    });
    expect(await refusal(await call())).toMatchObject({ status: 503, code: "daily_limit" });
  });

  it("12. says it is busy when this instance is building as many as it will", async () => {
    switchOn();
    const held = Array.from({ length: DEMO_BUILDS_PER_INSTANCE }, () => takeBuildSlot());
    const response = await call();
    expect(await refusal(response)).toMatchObject({ status: 503, code: "busy" });
    expect(response.headers.get("retry-after")).toBe("30");
    held.forEach((release) => release?.());
  });

  it("13. lets the database refuse a second build while one is running, and gives the slot back", async () => {
    switchOn();
    db.failNext("demo_builds", "insert", { code: "23505", message: "duplicate key value violates unique constraint" });
    expect(await refusal(await call())).toMatchObject({ status: 409, code: "build_running" });
  });

  it("answers a failure of its own plainly, with the slot given back and the page still able to read it", async () => {
    switchOn();
    db.failNext("demo_builds", "insert", { code: "XX000", message: "connection reset" });
    const response = await call();
    expect(response.status).toBe(500);
    expect(response.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(JSON.stringify(await response.json())).not.toContain("connection reset");
  });
});

describe("the daily cap and what doesn't count toward it", () => {
  it("lets a build through under the cap, whatever happened yesterday or was only shown again", async () => {
    switchOn();
    vi.stubEnv("DEMO_BUILD_DAILY_CAP", "3");
    seed({
      builds: [
        oldBuild(),
        oldBuild(),
        oldBuild({ created_at: new Date(Date.now() - 90_000_000).toISOString() }), // more than a day ago
        oldBuild({ reused_from: "b-x" }), // shown again: free
        oldBuild({ reused_from: "b-x" }),
      ],
    });
    expect((await call()).status).toBe(202);
  });

  it("uses 60 a day when nothing is set", async () => {
    switchOn();
    seed({ builds: Array.from({ length: 59 }, () => oldBuild()) });
    expect((await call()).status).toBe(202);
    seed({ builds: Array.from({ length: 60 }, () => oldBuild()) });
    expect(await refusal(await call())).toMatchObject({ status: 503, code: "daily_limit" });
  });
});

describe("a website that was just built", () => {
  const recent = (overrides: Row = {}): Row =>
    oldBuild({ id: "b-recent", site_key: "northshoresnow.ca", website: "https://northshoresnow.ca/", status: "done", card: CARD, finished_at: new Date(Date.now() - 120_000).toISOString(), ...overrides });

  it("is shown again instead of being read again, even when the daily cap is used up", async () => {
    switchOn();
    vi.stubEnv("DEMO_BUILD_DAILY_CAP", "1");
    seed({ builds: [recent()] });
    runPreviewBuild.mockResolvedValue({ status: "done", card: CARD, reused: true });
    const response = await call({ body: { website: "WWW.northshoresnow.ca", turnstileToken: "tt-ok" } });
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ data: { status: "started", site: "northshoresnow.ca", reused: true } });
    const mine = builds().find((row) => row.session_id === SESSION);
    expect(mine).toMatchObject({ reused_from: "b-recent", site_key: "northshoresnow.ca" });
    expect(runPreviewBuild.mock.calls[0][0]).toMatchObject({ buildId: mine?.id, reuse: { card: CARD } });
    // Still behind the bot check and the visitor's limit.
    expect(verifyTurnstile).toHaveBeenCalledTimes(1);
    expect(limitScopes()).toEqual(["demo_build_route", "demo_build_start"]);
  });

  const TESTS = {
    version: 1,
    items: [{ id: "discount", name: "Pushes for a discount", result: "missed", note: "Offered a discount your site doesn't mention" }],
    passed: 0,
    of: 1,
    skipped: 0,
    questions: [],
    inputTokens: 12_000,
    outputTokens: 900,
    ms: 18_000,
  };

  it("comes with its practice chats only when they are switched on", async () => {
    switchOn();
    seed({ builds: [recent({ tests: TESTS })] });
    await call();
    expect(runPreviewBuild.mock.calls[0][0]).toMatchObject({ reuse: { card: CARD, tests: null } });

    runPreviewBuild.mockClear();
    vi.stubEnv("EVERDOER_LIVE_DEMO_TESTS", "1");
    seed({ builds: [recent({ tests: TESTS })] });
    await call();
    expect(runPreviewBuild.mock.calls[0][0]).toMatchObject({ reuse: { card: CARD, tests: TESTS } });
  });

  it("holds its slot for the practice chats' time too, when they are switched on", async () => {
    switchOn();
    vi.stubEnv("EVERDOER_LIVE_DEMO_TESTS", "1");
    vi.useFakeTimers();
    runPreviewBuild.mockReturnValue(new Promise(() => undefined));
    expect((await call()).status).toBe(202);
    await vi.advanceTimersByTimeAsync(DEMO_BUILD_TIMEOUT_MS + 60_000 + PRACTICE_TIMEOUT_MS - 1);
    expect(runningBuilds()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(runningBuilds()).toBe(0);
    vi.useRealTimers();
  });

  it("is read afresh at another address of the same host (one host can hold many businesses)", async () => {
    switchOn();
    seed({ builds: [recent()] });
    const response = await call({ body: { website: "northshoresnow.ca/other-business", turnstileToken: "tt-ok" } });
    expect(await response.json()).toMatchObject({ data: { status: "started", reused: false } });
    expect(runPreviewBuild.mock.calls[0][0]).not.toHaveProperty("reuse");
  });

  it("is read again once the card is more than ten minutes old, or was itself a repeat", async () => {
    switchOn();
    seed({ builds: [recent({ finished_at: new Date(Date.now() - 660_000).toISOString() })] });
    expect(await (await call()).json()).toMatchObject({ data: { reused: false } });
    expect(runPreviewBuild.mock.calls[0][0]).not.toHaveProperty("reuse");

    seed({ builds: [recent({ reused_from: "b-older" })] });
    expect(await (await call()).json()).toMatchObject({ data: { reused: false } });
  });

  it("is built fresh when the lookup fails", async () => {
    switchOn();
    seed({ builds: [recent()] });
    const select = db.client as unknown as { from: (table: string) => unknown };
    const from = select.from.bind(select);
    let buildReads = 0;
    vi.spyOn(select, "from").mockImplementation((table: string) => {
      if (table === "demo_builds" && ++buildReads === 2) db.failNext("demo_builds", "select", { message: "connection reset" });
      return from(table);
    });
    expect(await (await call()).json()).toMatchObject({ data: { status: "started", reused: false } });
  });
});
