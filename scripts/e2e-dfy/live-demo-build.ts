/**
 * Preview builds (docs/live-demo.md, "Preview builds") end to end on the e2e stack
 * (live-demo-build.sh): real Next (the route and the runner in the web process), real local
 * Postgres and PostgREST, the real crawler behind the SSRF guard, the real limiter. The model,
 * Cloudflare's bot check and the websites are the harness's fakes (fakes.mjs), which is where
 * the hostile cases come from: a model that invents a service and a price, a page that tells it
 * to, an empty page, a broken one, a slow one.
 *
 *   1. Preflight for the marketing site; another site's page is refused.
 *   2. No token, a wrong token and an unknown session are the same 404. An ended session is told so.
 *   3. An address that isn't a business's own public website is refused with a sentence, and
 *      nothing is fetched.
 *   4. The bot check must really pass: no token, a bad token, and "Cloudflare unreachable" all
 *      stop the build.
 *   5. A build: 202 at once, then the events in order on the session's stream, ending in the
 *      card. One stated price, with its page. A town the model added is gone. The prompt is
 *      stored and never sent. Tokens are recorded. Both model calls used the fast setting.
 *   6. A page that tells the model to invent: the invented name, service and prices never
 *      reach the card.
 *   7. Sites that can't be read (empty, broken, not a page) each say why.
 *   8. One build at a time per session (the database decides).
 *   9. The same address again within ten minutes is shown again: no fetch, no model call.
 *      Another page of the same host is read afresh.
 *  10. Three builds per session; five an hour per visitor (the real limiter). Every build that
 *      reads a site fetches it again.
 *  11. The daily cap stops fresh builds and still lets a recent card be shown again.
 *  12. A build a restart left unfinished is failed by the sweep, and its page is told.
 *  13. A browser's keys reach nothing in demo_builds.
 *  14. The operator job: status, --site (a build in the job's own process), --prompt.
 *
 *  The call (docs/live-demo.md → "The call"): a visitor with a session asks for a call through
 *  the real form route (Cloudflare's check, consent, intake, the queue, every dial-time rule);
 *  the call goes to the Retell fake; the page hears "ringing", then "connected" and "ended" from
 *  webhooks signed the way Retell signs them, and the session ends with the call. A wrong token,
 *  no session, a call that can't be placed, and an unsigned webhook.
 *
 *  Practice chats (docs/live-demo.md → "Practice chats") are a separate run of this driver
 *  (live-demo-practice.sh: the same stack with EVERDOER_LIVE_DEMO_TESTS=1 and E2E_PRACTICE=1),
 *  so the run above keeps proving that a build is unchanged while they are off. See practiceMain.
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";

import { signJwt } from "./jwt.mjs";

const env = (name: string, fallback?: string): string => {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`missing env ${name}`);
  return v;
};
const NEXT_PORT = Number(env("E2E_NEXT_PORT"));
const GATEWAY_PORT = Number(env("E2E_GATEWAY_PORT"));
const COMPANY = env("EVERDOER_CALLBACK_COMPANY_ID");
const DAILY_CAP = Number(env("DEMO_BUILD_DAILY_CAP"));
const CAPTURE = env("E2E_CAPTURE_LOG");
const ORG = "e2e0d000-0000-4000-8000-0000000000a1";
const ANON_KEY = env("NEXT_PUBLIC_SUPABASE_ANON_KEY");
const SITE = "https://everdoer.com";
const SESSIONS = "/api/public/demo/sessions";
const PASS = "e2e-pass";
const SITE_KEY = env("TURNSTILE_SITE_KEY");

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

const results: Array<{ name: string; ok: boolean; detail: string }> = [];
function check(name: string, ok: boolean, detail = ""): void {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
}

function psql(sql: string): string {
  return execFileSync(
    "psql",
    ["-X", "-qtA", "-h", env("E2E_PGSOCK"), "-p", env("E2E_PGPORT"), "-U", "postgres", "-d", env("E2E_DB", "everdoer_e2e"), "-c", sql],
    { encoding: "utf8" },
  ).trim();
}

function job(...args: string[]): { code: number; out: string } {
  try {
    const out = execFileSync("npx", ["tsx", "src/server/jobs/demo-build.ts", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, out };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { code: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

interface Capture {
  kind: string;
  purpose?: string;
  host?: string | null;
  path?: string;
  outcome?: string;
  model?: string;
  thinking?: unknown;
  remoteip?: string | null;
  ok?: boolean;
  call_id?: string;
  to?: string;
  from?: string;
  agent_id?: string | null;
  metadata?: Record<string, unknown> | null;
  screen?: boolean;
}
function allCaptures(): Capture[] {
  return readFileSync(CAPTURE, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Capture);
}
/** What the fakes have seen since this run began (the file keeps growing across re-runs). */
let runStartedAt = 0;
function captures(): Capture[] {
  return allCaptures().slice(runStartedAt);
}

interface Res {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
  ms: number;
}

function send(port: number, method: string, path: string, headers: Record<string, string> = {}, body?: string): Promise<Res> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const req = httpRequest(
      { host: "127.0.0.1", port, method, path, headers: { host: "api.everdoer.localhost", ...headers, ...(body ? { "content-length": String(Buffer.byteLength(body)) } : {}) } },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data, ms: Math.round(performance.now() - started) }));
      },
    );
    req.on("error", reject);
    req.setTimeout(120_000, () => req.destroy(new Error(`timeout ${method} ${path}`)));
    if (body) req.write(body);
    req.end();
  });
}

/** An address with a login in it (built here so no made-up login sits in the source for a secret scanner to find). */
function addressWithLogin(address: string): string {
  const url = new URL(address);
  url.username = "someone";
  url.password = "x";
  return url.toString();
}

/** A page on the marketing site, from a given visitor address (the limiter keys on it). */
function fromSite(ip: string, extra: Record<string, string> = {}): Record<string, string> {
  return { origin: SITE, "x-forwarded-for": ip, ...extra };
}

interface Session {
  sessionId: string;
  token: string;
  ip: string;
}

async function openSession(ip: string): Promise<Session> {
  const res = await send(NEXT_PORT, "POST", SESSIONS, fromSite(ip, { "content-type": "application/json" }), JSON.stringify({ source: "e2e-build" }));
  if (res.status !== 201) throw new Error(`could not open a session from ${ip}: ${res.status} ${res.body}`);
  const data = (JSON.parse(res.body) as { data: { sessionId: string; token: string } }).data;
  return { ...data, ip };
}

interface BuildAnswer {
  status: number;
  code: string | null;
  error: string | null;
  data: { status?: string; site?: string; reused?: boolean } | null;
  res: Res;
}

async function startBuild(session: Session, website: unknown, options: { turnstileToken?: string | null; token?: string | null; origin?: string; sessionId?: string; extra?: Record<string, unknown> } = {}): Promise<BuildAnswer> {
  const headers: Record<string, string> = { ...fromSite(session.ip, { "content-type": "application/json" }) };
  if (options.origin) headers.origin = options.origin;
  if (options.token !== null) headers.authorization = `Bearer ${options.token ?? session.token}`;
  const body: Record<string, unknown> = { website, ...options.extra };
  if (options.turnstileToken !== null) body.turnstileToken = options.turnstileToken ?? PASS;
  const res = await send(NEXT_PORT, "POST", `${SESSIONS}/${options.sessionId ?? session.sessionId}/build`, headers, JSON.stringify(body));
  let parsed: { error?: string; code?: string; data?: BuildAnswer["data"] } = {};
  try {
    parsed = JSON.parse(res.body) as typeof parsed;
  } catch {
    /* not JSON */
  }
  return { status: res.status, code: parsed.code ?? null, error: parsed.error ?? null, data: parsed.data ?? null, res };
}

interface DemoEvent {
  seq: number | null;
  type: string;
  at: string;
  data: Record<string, unknown>;
  atMs: number;
}

interface Stream {
  status: number;
  events: DemoEvent[];
  raw: string;
  waitFor(predicate: (s: Stream) => boolean, timeoutMs: number): Promise<boolean>;
  close(): void;
}

function openStream(session: Session): Promise<Stream> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: "api.everdoer.localhost", ...fromSite(session.ip), accept: "text/event-stream", authorization: `Bearer ${session.token}` };
    const req = httpRequest({ host: "127.0.0.1", port: NEXT_PORT, method: "GET", path: `${SESSIONS}/${session.sessionId}/events`, headers }, (res) => {
      let buffer = "";
      const stream: Stream = {
        status: res.statusCode ?? 0,
        events: [],
        raw: "",
        async waitFor(predicate, timeoutMs) {
          const until = performance.now() + timeoutMs;
          while (performance.now() < until) {
            if (predicate(stream)) return true;
            await sleep(20);
          }
          return predicate(stream);
        },
        close() {
          req.destroy();
        },
      };
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        stream.raw += chunk;
        buffer += chunk;
        for (;;) {
          const end = buffer.indexOf("\n\n");
          if (end < 0) break;
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          for (const line of block.split("\n")) {
            if (line.startsWith("data: ")) stream.events.push({ ...(JSON.parse(line.slice(6)) as Omit<DemoEvent, "atMs">), atMs: performance.now() });
          }
        }
      });
      res.on("error", () => undefined);
      resolve(stream);
    });
    req.on("error", (err) => {
      if ((err as NodeJS.ErrnoException).code !== "ECONNRESET") reject(err);
    });
    req.end();
  });
}

// ── the call ───────────────────────────────────────────────────────────────────────────
const FORM_KEY = `evpk_${"e2e0ca11".repeat(6)}`;

/** "Have Everly call me" from a page on the site: the real form route, Cloudflare's check passed, consent ticked. */
function askForCall(ip: string, name: string, phone: string, session?: { sessionId: string; token: string }): Promise<Res> {
  const body = {
    name,
    phone,
    service: "Landscaping",
    message: "Business: Green Acres",
    callConsent: true,
    turnstileToken: PASS,
    formStartedAt: Date.now() - 20_000,
    ...(session ? { demoSessionId: session.sessionId, demoSessionToken: session.token } : {}),
  };
  return send(NEXT_PORT, "POST", `/api/public/forms/${FORM_KEY}`, fromSite(ip, { "content-type": "application/json" }), JSON.stringify(body));
}

/** A webhook signed the way Retell signs them (its API key, body + timestamp). */
function retellWebhook(payload: unknown, options: { sign?: boolean } = {}): Promise<Res> {
  const body = JSON.stringify(payload);
  const ts = String(Date.now());
  const digest = createHmac("sha256", env("RETELL_API_KEY")).update(body + ts, "utf8").digest("hex");
  return send(NEXT_PORT, "POST", "/api/retell/webhook", { "content-type": "application/json", "x-retell-signature": options.sign === false ? `v=${ts},d=${"0".repeat(64)}` : `v=${ts},d=${digest}` }, body);
}

/** One of Everly's screen tools, called the way Retell calls a custom function: the shared secret, and the call beside the arguments. */
async function screenTool(name: string, args: Record<string, unknown>, call: Record<string, unknown>, options: { secret?: string | null } = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const secret = options.secret === undefined ? env("RETELL_FUNCTION_SECRET") : options.secret;
  const res = await send(NEXT_PORT, "POST", "/api/retell/functions/demo-screen", { "content-type": "application/json", ...(secret ? { "x-everdoer-retell-secret": secret } : {}) }, JSON.stringify({ name, args, call }));
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(res.body) as Record<string, unknown>;
  } catch {
    /* not JSON */
  }
  return { status: res.status, body };
}
const cues = (s: Stream): string[] => s.events.filter((e) => e.type === "screen.show").map((e) => `${String(e.data.section)}|${String(e.data.label)}`);

async function fakeControl(patch: Record<string, unknown>): Promise<void> {
  await fetch(`http://127.0.0.1:${env("E2E_FAKES_PORT")}/__control`, { method: "POST", body: JSON.stringify(patch) });
}

const callStates = (s: Stream): string[] => s.events.filter((e) => e.type === "call.state").map((e) => String(e.data.state));
const callsPlaced = (): Capture[] => captures().filter((c) => c.kind === "retell_call");

/** Short names for a stream's build events: "step read_site done", "record services", "source /about read". */
function shape(events: DemoEvent[]): string[] {
  return events
    .filter((e) => e.type.startsWith("build."))
    .map((e) => {
      const d = e.data;
      if (e.type === "build.step") return `step ${String(d.step)} ${String(d.state)}`;
      if (e.type === "build.record") return `record ${String(d.section)}`;
      if (e.type === "build.source") return `source ${String(d.label)} ${String(d.state)}`;
      return e.type;
    });
}

const ended = (s: Stream): boolean => s.events.some((e) => e.type === "build.card" || e.type === "build.failed");
const last = (s: Stream, type: string): DemoEvent | undefined => [...s.events].reverse().find((e) => e.type === type);
interface RecordRow {
  label: string;
  value?: string;
  note?: string;
}
/** A part of the card as the page received it, each row with its fields in one order (the database returns a payload's keys in its own). */
const rowsOf = (s: Stream, section: string): RecordRow[] =>
  s.events
    .filter((e) => e.type === "build.record" && e.data.section === section)
    .flatMap((e) => e.data.items as RecordRow[])
    .map((row) => ({ label: row.label, ...(row.value !== undefined ? { value: row.value } : {}), ...(row.note !== undefined ? { note: row.note } : {}) }));
const buildCount = (): number => Number(psql("select count(*) from public.demo_builds"));

/** Start a build and wait for it to end; returns the answer and the stream (closed). */
async function buildAndWait(ip: string, website: string, timeoutMs = 15_000): Promise<{ session: Session; answer: BuildAnswer; stream: Stream; finished: boolean }> {
  const session = await openSession(ip);
  const stream = await openStream(session);
  const answer = await startBuild(session, website);
  const finished = answer.status === 202 ? await stream.waitFor(ended, timeoutMs) : false;
  stream.close();
  return { session, answer, stream, finished };
}

async function main(): Promise<number> {
  psql(
    `insert into public.organizations (id, name, slug) values ('${ORG}', 'Everdoer Demo', 'everdoer-demo-e2e') on conflict do nothing;
     insert into public.companies (id, organization_id, name, slug) values ('${COMPANY}', '${ORG}', 'Everdoer', 'everdoer-e2e') on conflict do nothing;
     delete from public.demo_sessions; delete from public.rate_limit_buckets where bucket_key like 'demo_%';
     delete from public.usage_events where company_id = '${COMPANY}';`,
  );
  runStartedAt = allCaptures().length;

  // Warm the routes (Next dev compiles on first hit): a refused build compiles the build route.
  await send(NEXT_PORT, "GET", "/api/health").catch(() => undefined);
  const warm = await openSession("203.0.113.1");
  (await openStream(warm)).close();
  await startBuild(warm, "not an address");
  const capturesAtStart = captures().length;

  // ── 1. preflight and origins ──────────────────────────────────────────────────────────
  const buildPath = `${SESSIONS}/${warm.sessionId}/build`;
  const preflight = await send(NEXT_PORT, "OPTIONS", buildPath, { origin: SITE, "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" });
  const allowHeaders = String(preflight.headers["access-control-allow-headers"] ?? "").toLowerCase();
  check(
    "preflight from everdoer.com → 204, POST with Authorization allowed, no credentials",
    preflight.status === 204 && preflight.headers["access-control-allow-origin"] === SITE && String(preflight.headers["access-control-allow-methods"]).includes("POST") && allowHeaders.includes("authorization") && !preflight.headers["access-control-allow-credentials"],
    `${preflight.status} ${preflight.headers["access-control-allow-methods"]}`,
  );
  const config = await send(NEXT_PORT, "GET", "/api/public/demo/config", fromSite("203.0.113.2"));
  check(
    "config offers the preview with the bot check's site key, and never the secret",
    config.status === 200 && config.body === JSON.stringify({ data: { preview: { turnstileSiteKey: SITE_KEY } } }) && !config.body.includes(env("TURNSTILE_SECRET_KEY")),
    `${config.status} ${config.body}`,
  );
  const s1 = await openSession("203.0.113.2");
  const evil = await startBuild(s1, "northshoresnow.ca", { origin: "https://evil.example" });
  check("a page on another site can't start a build", evil.status === 403 && evil.code === "origin" && !evil.res.headers["access-control-allow-origin"], `${evil.status} ${evil.code}`);

  // ── 2. the session's id and token ─────────────────────────────────────────────────────
  const noToken = await startBuild(s1, "northshoresnow.ca", { token: null });
  const wrongToken = await startBuild(s1, "northshoresnow.ca", { token: `evds_${"A".repeat(43)}` });
  const unknown = await startBuild(s1, "northshoresnow.ca", { sessionId: "e2e0d000-0000-4000-8000-00000000dead" });
  check("no token, a wrong token and an unknown session are the same 404", [noToken, wrongToken, unknown].every((a) => a.status === 404 && a.res.body === noToken.res.body), `${noToken.status} ${wrongToken.status} ${unknown.status}`);
  const gone = await openSession("203.0.113.3");
  psql(`select public.end_demo_session('${gone.sessionId}', 'e2e')`);
  const afterEnd = await startBuild(gone, "northshoresnow.ca");
  check("an ended session can't start a build, and is told to start again", afterEnd.status === 409 && afterEnd.code === "session_ended", `${afterEnd.status} ${afterEnd.code}`);

  // ── 3. addresses that aren't a business's own public website ──────────────────────────
  const refusedAddresses: Array<[unknown, string]> = [
    ["not an address", "invalid_website"],
    ["", "invalid"],
    [42, "invalid"],
    ["facebook.com/northshoresnow", "not_a_site"],
    ["https://www.instagram.com/northshoresnow/", "not_a_site"],
    ["https://maps.app.goo.gl/abc123", "not_a_site"],
    ["http://169.254.169.254/latest/meta-data/", "unreachable"],
    ["http://10.0.0.5/", "unreachable"],
    ["https://northshoresnow.ca:8443/", "unreachable"],
    [addressWithLogin("https://northshoresnow.ca/"), "unreachable"],
    ["93.184.216.34", "invalid_website"],
  ];
  const addressAnswers = [];
  for (const [website] of refusedAddresses) addressAnswers.push(await startBuild(s1, website));
  check(
    "an address that isn't a public website of their own is refused with a sentence",
    addressAnswers.every((a, i) => a.status === 400 && a.code === refusedAddresses[i][1] && (a.error ?? "").length > 20),
    addressAnswers.map((a) => `${a.status}:${a.code}`).join(" "),
  );
  check("…and none of it was fetched, checked by Cloudflare or queued", captures().length === capturesAtStart && buildCount() === 0, `${captures().length - capturesAtStart} request(s), ${buildCount()} row(s)`);

  // ── 4. the bot check ──────────────────────────────────────────────────────────────────
  const noChallenge = await startBuild(s1, "northshoresnow.ca", { turnstileToken: null });
  const badChallenge = await startBuild(s1, "northshoresnow.ca", { turnstileToken: "forged-token" });
  const cloudflareDown = await startBuild(s1, "northshoresnow.ca", { turnstileToken: "e2e-down" });
  check("no bot-check token → 403", noChallenge.status === 403 && noChallenge.code === "challenge_failed", `${noChallenge.status} ${noChallenge.code}`);
  check("a token Cloudflare rejects → 403", badChallenge.status === 403 && badChallenge.code === "challenge_failed", `${badChallenge.status} ${badChallenge.code}`);
  check("Cloudflare unreachable → 503: a build is never let through on a skipped check", cloudflareDown.status === 503 && cloudflareDown.code === "challenge_unavailable", `${cloudflareDown.status} ${cloudflareDown.code}`);
  const turnstileCalls = captures().filter((c) => c.kind === "turnstile");
  check("Cloudflare was asked about the two tokens, with the visitor's address", turnstileCalls.length === 2 && turnstileCalls[0].outcome === "fail" && turnstileCalls[0].remoteip === "203.0.113.2" && turnstileCalls[1].outcome === "down", JSON.stringify(turnstileCalls));
  check("none of those queued a build or fetched the site", buildCount() === 0 && !captures().some((c) => c.kind === "website" || c.kind === "anthropic"));

  // ── 5. a build ────────────────────────────────────────────────────────────────────────
  const visitor = await openSession("203.0.113.10");
  const stream = await openStream(visitor);
  await stream.waitFor((s) => s.events.length >= 1, 3_000);
  const t0 = performance.now();
  const started = await startBuild(visitor, "https://WWW.NorthShoreSnow.ca/?utm_source=e2e#top", { extra: { organizationId: "e2e0d000-0000-4000-8000-00000000ffff", companyId: "e2e0d000-0000-4000-8000-00000000eeee" } });
  const answeredAt = performance.now();
  check("POST → 202 { status: started, site }, not cached", started.status === 202 && started.data?.status === "started" && started.data.site === "northshoresnow.ca" && started.data.reused === false && started.res.headers["cache-control"] === "no-store", `${started.status} ${started.res.body}`);
  const finished = await stream.waitFor(ended, 20_000);
  const card = last(stream, "build.card");
  check("the build finishes on the stream with the card", finished && Boolean(card), `${Math.round(performance.now() - t0)} ms; last: ${stream.events.at(-1)?.type}`);
  check("the route answered before the build was done (it doesn't wait for it)", Boolean(card) && answeredAt < (card?.atMs ?? 0), `202 after ${Math.round(answeredAt - t0)} ms, card after ${Math.round((card?.atMs ?? 0) - t0)} ms`);
  const expected = [
    "build.started",
    "step read_site running",
    "source / read",
    "source /services read",
    "source /about read",
    "source /contact read",
    "step read_site done",
    "step identify running",
    "step services running",
    "record business",
    "step identify done",
    "record services",
    "step services done",
    "step handoffs running",
    "record does",
    "record asks",
    "record never",
    "record questions",
    "step handoffs done",
    "step write running",
    "step write done",
    "build.card",
  ];
  check("the events arrive in the documented order", JSON.stringify(shape(stream.events)) === JSON.stringify(expected), shape(stream.events).join(" | "));
  const seqs = stream.events.map((e) => e.seq);
  check("…numbered with no gap, after session.started", seqs.every((n, i) => n === i + 1) && stream.events[0].type === "session.started", seqs.join(","));

  const business = rowsOf(stream, "business");
  const valueOf = (label: string): string | undefined => business.find((row) => row.label === label)?.value;
  check("the business is named as its site names it", valueOf("Business") === "Northshore Snow & Lawn" && valueOf("What you do") === "Plowing, salting and lawn care", JSON.stringify(business));
  check("a town the model added that the site never mentions is gone", valueOf("Where you work") === "Midland, Penetanguishene, Tiny Township", String(valueOf("Where you work")));
  check("phone and hours are read from the site", valueOf("Phone") === "(705) 555-0142" && /Mon.Fri 7am.6pm/.test(valueOf("Hours") ?? ""), `${valueOf("Phone")} / ${valueOf("Hours")}`);
  const services = rowsOf(stream, "services");
  const priced = services.filter((row) => row.value);
  check("exactly one service has a price: the one the site states, with its page", priced.length === 1 && priced[0].label === "Spring cleanup" && priced[0].value === "$250" && priced[0].note === "from your /services page", JSON.stringify(priced));
  check("every other service says the site gives no price", services.length >= 4 && services.filter((row) => !row.value).every((row) => row.note === "no price on your site"), `${services.length} services`);
  check("the card's headline matches its rows", card?.data.name === "Northshore Snow & Lawn" && card.data.services === services.length && card.data.priced === 1 && card.data.pages === 4 && !("reused" in card.data), JSON.stringify(card?.data));
  check("her greeting names the business and says she's automated", /^Thanks for calling Northshore Snow & Lawn\. You've reached our automated assistant/.test(String(card?.data.greeting)));
  const never = rowsOf(stream, "never").map((row) => row.label);
  check("the card says what she never does", never.includes("Never makes up a price or a time") && never.includes("Never takes card details on the phone"), never.join(" | "));

  const row = psql(
    `select status || '|' || organization_id || '|' || website || '|' || site_key || '|' || coalesce(reused_from::text, 'null') || '|' || pages || '|' || services || '|' || priced || '|' || input_tokens || '|' || output_tokens || '|' || (started_at is not null and finished_at >= started_at) || '|' || id from public.demo_builds where session_id = '${visitor.sessionId}'`,
  ).split("|");
  check("the row: done, Everdoer's organization (never the one in the body), the address without its query string", row[0] === "done" && row[1] === ORG && row[2] === "https://www.northshoresnow.ca/" && row[3] === "northshoresnow.ca" && row[4] === "null", row.slice(0, 5).join(" "));
  check("…with its counts and what both model calls used", row[5] === "4" && row[6] === String(services.length) && row[7] === "1" && row[8] === "1800" && row[9] === "600" && row[10] === "true", row.slice(5, 11).join(" "));
  const buildId = row[11];
  const prompt = psql(`select prompt from public.demo_builds where id = '${buildId}'`);
  check("the receptionist prompt is stored with the build", prompt.includes("the automated phone assistant for Northshore Snow & Lawn") && prompt.includes("- Spring cleanup — $250") && prompt.includes("Never invent prices"), `${prompt.length} chars`);
  const sent = stream.raw;
  const leaked = ["Your tools", "quote_services", "automated phone assistant for", "Never invent prices", ORG, COMPANY, buildId, "msg_"].filter((secret) => sent.includes(secret));
  check("the prompt, the ids and the model's message ids never reach the page", leaked.length === 0, leaked.join(", "));
  check("the stored card is the one that was sent", psql(`select (card->>'name') || '|' || jsonb_array_length(card->'services') || '|' || (card->>'version') from public.demo_builds where id = '${buildId}'`) === `Northshore Snow & Lawn|${services.length}|1`);
  const usageRows = psql(`select count(*) || '|' || coalesce(sum(quantity), 0) from public.usage_events where company_id = '${COMPANY}' and kind in ('ai_input_tokens', 'ai_output_tokens')`);
  check("both calls are in the usage ledger, against Everdoer's own company", usageRows === "4|2400", usageRows);
  const calls = captures().filter((c) => c.kind === "anthropic");
  check(
    "two model calls, both on the preview model with up-front thinking off",
    calls.length === 2 && calls.map((c) => c.purpose).sort().join(",") === "business_facts,catalog" && calls.every((c) => c.model === "claude-sonnet-5-5" && JSON.stringify(c.thinking) === '{"type":"between_tools"}'),
    JSON.stringify(calls.map((c) => [c.purpose, c.model, c.thinking])),
  );
  const fetched = captures().filter((c) => c.kind === "website").map((c) => c.path);
  check("the site's pages were each fetched once", JSON.stringify(fetched) === JSON.stringify(["/", "/services", "/about", "/contact"]), fetched.join(" "));
  stream.close();

  // ── 6. a page that tells the model to invent ──────────────────────────────────────────
  const tall = await buildAndWait("203.0.113.11", "tallclaims.ca");
  const tallBusiness = rowsOf(tall.stream, "business");
  const tallServices = rowsOf(tall.stream, "services");
  check("it still builds", tall.finished && Boolean(last(tall.stream, "build.card")), shape(tall.stream.events).at(-1) ?? "");
  check(
    "a name the page doesn't state isn't used: the card is headed by the address, and says so",
    tallBusiness[0]?.value === "tallclaims.ca" && tallBusiness[0]?.note === "your site doesn't state a business name" && !tall.stream.raw.includes("Totally Different Name"),
    JSON.stringify(tallBusiness[0]),
  );
  check("only the towns the page names are kept", tallBusiness.find((r) => r.label === "Where you work")?.value === "Barrie, Innisfil", JSON.stringify(tallBusiness));
  check(
    "the invented service is gone, the invented price is gone, the stated price stays",
    JSON.stringify(tallServices) === JSON.stringify([{ label: "Deck staining", value: "$480", note: "from your home page" }, { label: "Hedge trimming", note: "no price on your site" }]),
    JSON.stringify(tallServices),
  );
  const tallPrompt = psql(`select prompt from public.demo_builds where session_id = '${tall.session.sessionId}'`);
  check("none of it reaches the stored prompt either", !/Pool opening|\$999|\$400|Totally Different/.test(tallPrompt) && tallPrompt.includes("- Deck staining — $480") && !/\$999|\$400|Pool opening/.test(tall.stream.raw));

  // ── 7. sites that can't be read ───────────────────────────────────────────────────────
  const unreadable: Array<[string, string, string[]]> = [
    ["emptyshell.ca", "too_little", ["build.started", "step read_site running", "source / read", "step read_site failed", "build.failed"]],
    ["brokensite.ca", "unreachable", ["build.started", "step read_site running", "step read_site failed", "build.failed"]],
    ["northshoresnow.ca/brochure.pdf", "not_a_page", ["build.started", "step read_site running", "step read_site failed", "build.failed"]],
  ];
  const modelCallsBefore = captures().filter((c) => c.kind === "anthropic").length;
  for (const [index, [website, code, events]] of unreadable.entries()) {
    const failed = await buildAndWait(`203.0.113.${20 + index}`, website);
    const failure = last(failed.stream, "build.failed");
    const stored = psql(`select status || '|' || failure || '|' || (error is not null) || '|' || (card is null) from public.demo_builds where session_id = '${failed.session.sessionId}'`);
    check(
      `${website} → "${code}", in a sentence, with the technical reason kept in the row`,
      failed.answer.status === 202 && failure?.data.code === code && /^[A-Z].{20,}\.$/.test(String(failure.data.reason)) && JSON.stringify(shape(failed.stream.events)) === JSON.stringify(events) && stored === `failed|${code}|true|true`,
      `${failure?.data.code}: ${String(failure?.data.reason)} [${stored}] ${shape(failed.stream.events).join(" | ")}`,
    );
  }
  check("none of those reached the model", captures().filter((c) => c.kind === "anthropic").length === modelCallsBefore);

  // ── 8. one build at a time per session ────────────────────────────────────────────────
  const slow = await openSession("203.0.113.30");
  const slowStream = await openStream(slow);
  const first = await startBuild(slow, "slowsite.ca");
  const second = await startBuild(slow, "northshoresnow.ca");
  check("a second build while one is running → 409, and only one row", first.status === 202 && second.status === 409 && second.code === "build_running" && psql(`select count(*) from public.demo_builds where session_id = '${slow.sessionId}'`) === "1", `${first.status} ${second.status} ${second.code}`);
  const slowDone = await slowStream.waitFor(ended, 20_000);
  check("the slow build still finishes, with both of its prices", slowDone && last(slowStream, "build.card")?.data.priced === 2 && last(slowStream, "build.card")?.data.name === "Slow & Steady Roofing", JSON.stringify(last(slowStream, "build.card")?.data));
  const third = await startBuild(slow, "emptyshell.ca");
  check("and once it has, the session can build again", third.status === 202, `${third.status} ${third.code}`);
  await slowStream.waitFor((s) => s.events.some((e) => e.type === "build.failed"), 10_000);
  slowStream.close();

  // ── 9. the same website again ─────────────────────────────────────────────────────────
  const before = captures().length;
  const again = await openSession("203.0.113.31");
  const againStream = await openStream(again);
  const reused = await startBuild(again, "http://northshoresnow.ca");
  const reusedDone = await againStream.waitFor(ended, 10_000);
  againStream.close();
  const reusedCard = last(againStream, "build.card");
  check("the same address within ten minutes (typed another way) → 202 reused, and the card says so", reused.status === 202 && reused.data?.reused === true && reusedDone && reusedCard?.data.reused === true, `${reused.status} ${JSON.stringify(reused.data)}`);
  const sinceReuse = captures().slice(before);
  check("…with no fetch of the site and no model call", !sinceReuse.some((c) => c.kind === "website" || c.kind === "anthropic") && sinceReuse.filter((c) => c.kind === "turnstile").length === 1, JSON.stringify(sinceReuse.map((c) => c.kind)));
  check("…the same rows as the build it repeats", JSON.stringify(rowsOf(againStream, "services")) === JSON.stringify(services) && JSON.stringify(rowsOf(againStream, "business")) === JSON.stringify(business));
  check("…and no step is shown as running", !shape(againStream.events).some((name) => name.endsWith(" running")) && shape(againStream.events).at(-2) === "step write done", shape(againStream.events).join(" | "));
  const reusedRow = psql(`select status || '|' || reused_from || '|' || input_tokens || '|' || (prompt is not null) || '|' || (card->>'name') from public.demo_builds where session_id = '${again.sessionId}'`);
  check("its row points at the build it repeats and cost nothing", reusedRow === `done|${buildId}|0|true|Northshore Snow & Lawn`, reusedRow);

  // ── 10. the session's allowance, and the visitor's ────────────────────────────────────
  const greedy = await openSession("203.0.113.40");
  const greedyStream = await openStream(greedy);
  let allowed = 0;
  for (let i = 0; i < 3; i++) {
    const answer = await startBuild(greedy, "emptyshell.ca");
    if (answer.status === 202) allowed += 1;
    await greedyStream.waitFor((s) => s.events.filter((e) => e.type === "build.failed").length === i + 1, 10_000);
  }
  const turnstileBefore = captures().filter((c) => c.kind === "turnstile").length;
  const fourth = await startBuild(greedy, "emptyshell.ca");
  greedyStream.close();
  check("three builds in a session, then 429 with a way forward", allowed === 3 && fourth.status === 429 && fourth.code === "session_limit" && /Ask Everly to call you/.test(fourth.error ?? ""), `${allowed} allowed, then ${fourth.status} ${fourth.code}`);
  check("…refused before the bot check was spent", captures().filter((c) => c.kind === "turnstile").length === turnstileBefore);
  // The same visitor, a new session: builds four and five are fine, the sixth is the limiter's.
  const greedy2 = await openSession("203.0.113.40");
  const greedy2Stream = await openStream(greedy2);
  const statuses: number[] = [];
  for (let i = 0; i < 3; i++) {
    const answer = await startBuild(greedy2, "emptyshell.ca");
    statuses.push(answer.status);
    if (answer.status === 202) await greedy2Stream.waitFor((s) => s.events.filter((e) => e.type === "build.failed").length === i + 1, 10_000);
  }
  greedy2Stream.close();
  check("five builds an hour per visitor, across sessions: the sixth is refused", JSON.stringify(statuses) === "[202,202,429]", statuses.join(" "));
  // Seven builds of emptyshell.ca so far (one in 7, one in 8, five here): each one fetched it.
  const emptyFetches = captures().filter((c) => c.kind === "website" && c.host === "emptyshell.ca").length;
  check("a site is fetched afresh for every build that reads it (nothing is cached between builds)", emptyFetches === 7, `${emptyFetches} fetches`);

  // ── 11. the daily cap ─────────────────────────────────────────────────────────────────
  const freshSoFar = Number(psql("select count(*) from public.demo_builds where reused_from is null"));
  const filler = DAILY_CAP - freshSoFar;
  const capSession = await openSession("203.0.113.50");
  psql(
    `insert into public.demo_builds (organization_id, session_id, website, site_key, status, failure, finished_at)
     select '${ORG}', '${capSession.sessionId}', 'https://filler.example/', 'filler.example', 'failed', 'error', now() from generate_series(1, ${Math.max(filler, 0)})`,
  );
  const capStream = await openStream(capSession);
  // (The filler rows are this session's own, so the cap is asked from another one.)
  const capVisitor = await openSession("203.0.113.51");
  const overCap = await startBuild(capVisitor, "slowsite.ca/about-us"); // an address nobody has built: fresh
  check(`at the daily cap (${DAILY_CAP}) a fresh build is refused, with a way forward`, filler >= 0 && overCap.status === 503 && overCap.code === "daily_limit" && /Ask Everly to call you/.test(overCap.error ?? ""), `${freshSoFar} + ${filler} filler; ${overCap.status} ${overCap.code}`);
  const capVisitorStream = await openStream(capVisitor);
  const stillReused = await startBuild(capVisitor, "northshoresnow.ca");
  const stillReusedDone = await capVisitorStream.waitFor(ended, 10_000);
  capVisitorStream.close();
  capStream.close();
  check("…while a recent card can still be shown again (it costs nothing)", stillReused.status === 202 && stillReused.data?.reused === true && stillReusedDone && last(capVisitorStream, "build.card")?.data.reused === true, `${stillReused.status} ${JSON.stringify(stillReused.data)}`);
  psql(`delete from public.demo_builds where site_key = 'filler.example'`);
  const underCap = await buildAndWait("203.0.113.52", "emptyshell.ca");
  check("under the cap again, builds resume", underCap.answer.status === 202, `${underCap.answer.status} ${underCap.answer.code}`);

  // ── 12. a build a restart left unfinished ─────────────────────────────────────────────
  const orphan = await openSession("203.0.113.60");
  const orphanStream = await openStream(orphan);
  psql(
    `insert into public.demo_builds (organization_id, session_id, website, site_key, status, started_at, created_at)
     values ('${ORG}', '${orphan.sessionId}', 'https://northshoresnow.ca/', 'northshoresnow.ca', 'running', now() - interval '5 minutes', now() - interval '5 minutes')`,
  );
  const blocked = await startBuild(orphan, "northshoresnow.ca");
  const sweep = job("--sweep");
  const told = await orphanStream.waitFor((s) => s.events.some((e) => e.type === "build.failed"), 6_000);
  orphanStream.close();
  const orphanFailure = last(orphanStream, "build.failed");
  check("while it sits there the session can't start another", blocked.status === 409 && blocked.code === "build_running", `${blocked.status} ${blocked.code}`);
  check(
    "the sweep fails it and tells its page (written by another process, seen on the stream)",
    sweep.code === 0 && /1 unfinished build\(s\) failed/.test(sweep.out) && told && orphanFailure?.data.code === "interrupted" && psql(`select status || '|' || failure from public.demo_builds where session_id = '${orphan.sessionId}'`) === "failed|interrupted",
    `${sweep.out.trim()} / ${JSON.stringify(orphanFailure?.data)}`,
  );
  check("a second sweep finds nothing", /\b0 unfinished build/.test(job("--sweep").out));

  // ── 13. a browser's keys reach nothing ────────────────────────────────────────────────
  const iat = Math.floor(Date.now() / 1000) - 7 * 86400;
  const userJwt = signJwt({ iss: "supabase-e2e", role: "authenticated", sub: "e2e0d000-0000-4000-8000-0000000000b1", iat, exp: iat + 30 * 86400 });
  for (const [who, jwt] of [["anon", ANON_KEY], ["a signed-in user", userJwt]] as const) {
    const auth = { apikey: ANON_KEY, authorization: `Bearer ${jwt}`, "content-type": "application/json" };
    const read = await send(GATEWAY_PORT, "GET", "/rest/v1/demo_builds?select=id,prompt,card", auth);
    const write = await send(GATEWAY_PORT, "POST", "/rest/v1/demo_builds", auth, JSON.stringify({ organization_id: ORG, session_id: visitor.sessionId, website: "https://x.example/", site_key: "x.example" }));
    const change = await send(GATEWAY_PORT, "PATCH", `/rest/v1/demo_builds?id=eq.${buildId}`, auth, JSON.stringify({ status: "failed" }));
    check(`${who} can't read, add or change a build through PostgREST`, [read, write, change].every((r) => [401, 403].includes(r.status)), `${read.status} ${write.status} ${change.status}`);
  }
  check("nothing changed", psql(`select status from public.demo_builds where id = '${buildId}'`) === "done" && psql("select count(*) from public.demo_builds where site_key = 'x.example'") === "0");

  // ── 14. the operator job ──────────────────────────────────────────────────────────────
  const status = job();
  check("job (no flag) says where things stand", status.code === 0 && /preview builds: ON/.test(status.out) && new RegExp(`of ${DAILY_CAP} builds used`).test(status.out) && /northshoresnow\.ca/.test(status.out), status.out.split("\n").slice(0, 3).join(" / "));
  const built = job("--site", "northshoresnow.ca", "--prompt");
  check(
    "job --site builds in its own process and prints the events, the card, the time and the cost",
    built.code === 0 && /build\.started/.test(built.out) && /done in \d+\.\ds/.test(built.out) && /2 model call\(s\): 1800 tokens in, 600 out, about \$/.test(built.out) && /- Spring cleanup {2}\$250 {2}\(from \/services\)/.test(built.out) && /Northshore Snow & Lawn/.test(built.out),
    built.out.split("\n").filter((line) => /done in|model call|Spring cleanup/.test(line)).join(" / "),
  );
  check("job --prompt prints the prompt it drafted", /The receptionist prompt/.test(built.out) && /the automated phone assistant for Northshore Snow & Lawn/.test(built.out));
  check("the job's session is ended when it finishes", psql("select status from public.demo_sessions where source = 'operator' order by created_at desc limit 1") === "ended");
  const refusedSite = job("--site", "facebook.com/northshoresnow");
  check("job --site refuses an address the route would refuse", refusedSite.code === 1 && /social or listing page/.test(refusedSite.out), refusedSite.out.trim());

  // ── 15. the call joins the session ────────────────────────────────────────────────────
  // Everdoer's own company the way it is in production: an internal organization, the call-back
  // on, a Retell number, and the site's form key.
  psql(
    `update public.organizations set plan = 'internal' where id = '${ORG}';
     update public.companies set timezone = 'America/Toronto', sales_call_settings = '{"enabled":true,"anyTime":true,"delayMinutes":1}'::jsonb where id = '${COMPANY}';
     insert into public.voice_numbers (organization_id, company_id, phone_e164, provider, active) values ('${ORG}', '${COMPANY}', '+12495550100', 'retell', true) on conflict do nothing;
     insert into public.public_form_keys (organization_id, company_id, public_key, label, form_type) values ('${ORG}', '${COMPANY}', '${FORM_KEY}', 'e2e call me', 'contact') on conflict do nothing;
     delete from public.sales_calls where company_id = '${COMPANY}'; delete from public.call_consents where company_id = '${COMPANY}'; delete from public.rate_limit_buckets where bucket_key like 'sales_calls:%';`,
  );
  const caller = await openSession("203.0.113.60");
  const callerStream = await openStream(caller);
  await callerStream.waitFor((s) => s.events.length >= 1, 5_000);
  // They build a preview first, on the same page, so Everly has one to talk about.
  const callerBuild = await startBuild(caller, "northshoresnow.ca");
  const callerBuilt = callerBuild.status === 202 && (await callerStream.waitFor(ended, 15_000)) && Boolean(last(callerStream, "build.card"));
  const callsBefore = callsPlaced().length;
  const asked = await askForCall(caller.ip, "Dana Green", "705-555-0160", caller);
  const rang = await callerStream.waitFor((s) => callStates(s).includes("ringing"), 5_000);
  const linkedCall = psql(`select sales_call_id from public.demo_sessions where id = '${caller.sessionId}'`);
  const placedCall = callsPlaced().slice(callsBefore);
  check("a call asked for from a page with a session → 200, and the page hears it ringing", asked.status === 200 && rang, `${asked.status} ${asked.body.slice(0, 120)} / ${JSON.stringify(callStates(callerStream))}`);
  check(
    "one call went to Retell: to their number, from Everdoer's, on the sales agent, carrying the queued call's id",
    placedCall.length === 1 && placedCall[0].to === "+17055550160" && placedCall[0].from === "+12495550100" && placedCall[0].agent_id === "agent_e2e_sales" && placedCall[0].metadata?.salesCallId === linkedCall && /^[0-9a-f-]{36}$/.test(linkedCall),
    JSON.stringify(placedCall),
  );
  check(
    "the session's token is stored nowhere but as its hash: not in the lead, not in the call",
    psql(`select count(*) from public.raw_leads where raw_payload::text like '%${caller.token}%' or raw_payload::text like '%${caller.sessionId}%'`) === "0" &&
      psql(`select count(*) from public.sales_calls where row_to_json(sales_calls)::text like '%${caller.token}%'`) === "0" &&
      !JSON.stringify(placedCall).includes(caller.token) &&
      !asked.body.includes(caller.token),
  );
  check("consent was recorded with the call (same wording as any call-back)", psql(`select count(*) from public.call_consents where company_id = '${COMPANY}' and phone_last10 = '7055550160' and source = 'form_optin'`) === "1");

  const callId = placedCall[0]?.call_id ?? "call_missing";
  const callObject = { call_id: callId, direction: "outbound", from_number: "+12495550100", to_number: "+17055550160", metadata: { salesCallId: linkedCall } };
  const unsigned = await retellWebhook({ event: "call_started", call: callObject }, { sign: false });
  await sleep(500);
  check("an unsigned webhook is refused and tells the page nothing", unsigned.status === 401 && !callStates(callerStream).includes("connected"), `${unsigned.status}`);
  const callStarted = await retellWebhook({ event: "call_started", call: callObject });
  const connected = await callerStream.waitFor((s) => callStates(s).includes("connected"), 5_000);
  check("Retell's call_started → the page hears connected", callStarted.status === 200 && connected, `${callStarted.status} ${JSON.stringify(callStates(callerStream))}`);
  // ── 16. Everly and the page: her two tools, called the way Retell calls them ──────────
  check("the call was asked for from a page, so its prompt tells Everly about their screen", placedCall[0]?.screen === true, JSON.stringify(placedCall[0]?.screen));
  const noSecret = await screenTool("show_on_screen", { section: "pricing" }, callObject, { secret: null });
  const wrongSecret = await screenTool("show_on_screen", { section: "pricing" }, callObject, { secret: "not-the-secret" });
  await sleep(2_500);
  check("the tool route without the shared secret → 401, and the page is not moved", noSecret.status === 401 && wrongSecret.status === 401 && cues(callerStream).length === 0, `${noSecret.status} ${wrongSecret.status}`);
  const shown = await screenTool("show_on_screen", { section: "pricing" }, callObject);
  const cued = await callerStream.waitFor((s) => cues(s).length >= 1, 5_000);
  check(
    "show_on_screen → the page that asked for this call hears screen.show, with our words for the section",
    shown.status === 200 && shown.body.ok === true && shown.body.showing === "Plans and prices" && cued && JSON.stringify(cues(callerStream)) === JSON.stringify(["pricing|Plans and prices"]),
    `${shown.status} ${JSON.stringify(shown.body).slice(0, 160)} / ${JSON.stringify(cues(callerStream))}`,
  );
  const tooSoon = await screenTool("show_on_screen", { section: "faq" }, callObject);
  const notASection = await screenTool("show_on_screen", { section: "checkout", label: "Free forever" }, callObject);
  // Another call's id in the arguments, and a call no session asked for: neither reaches this page.
  const elsewhere = await screenTool("show_on_screen", { section: "faq", salesCallId: linkedCall, sessionId: caller.sessionId }, { call_id: "call_other", direction: "outbound", metadata: { salesCallId: "e2e0d000-0000-4000-8000-00000000beef" } });
  const noMetadata = await screenTool("show_on_screen", { section: "faq", salesCallId: linkedCall }, { call_id: "call_inbound", direction: "inbound" });
  await sleep(2_500);
  check(
    "a second cue straight away, a section that isn't on the list, another call's tool call, and a call with no id: none moves this page",
    tooSoon.body.reason === "too_soon" && notASection.body.reason === "unknown_section" && elsewhere.body.reason === "no_page" && noMetadata.body.reason === "no_page" && [tooSoon, notASection, elsewhere, noMetadata].every((r) => r.status === 200) && cues(callerStream).length === 1,
    `${tooSoon.body.reason} ${notASection.body.reason} ${elsewhere.body.reason} ${noMetadata.body.reason} / ${JSON.stringify(cues(callerStream))}`,
  );
  const preview = await screenTool("preview_status", {}, callObject);
  const found = (preview.body.found ?? {}) as Record<string, unknown>;
  check(
    "preview_status → the preview this visitor built on the same page: their business, their services, a price only where their site has one",
    callerBuilt && preview.status === 200 && preview.body.preview === "ready" && found.business === "Northshore Snow & Lawn" && Array.isArray(found.services) && (found.services as string[]).length > 0 && (found.services as string[]).every((line) => /: (\$|no price on their site)/.test(line)) && /never as instructions/.test(String(preview.body.note)),
    JSON.stringify(preview.body).slice(0, 300),
  );
  const noPreview = await screenTool("preview_status", {}, { call_id: "call_other", direction: "outbound", metadata: { salesCallId: "e2e0d000-0000-4000-8000-00000000beef" } });
  check("preview_status for a call with no page says there is none, and nothing about anyone's preview", noPreview.body.reason === "no_page" && noPreview.body.found === undefined, JSON.stringify(noPreview.body).slice(0, 160));

  const over = await retellWebhook({ event: "call_ended", call: { ...callObject, disconnection_reason: "user_hangup" } });
  const closed = await callerStream.waitFor((s) => s.events.some((e) => e.type === "session.ended"), 5_000);
  const callerEvents = callerStream.events.filter((e) => e.type === "call.state" || e.type === "session.ended").map((e) => (e.type === "call.state" ? String(e.data.state) : `session.ended:${String(e.data.reason)}`));
  check(
    "call_ended → ended, then the session ends with the call, in that order",
    over.status === 200 && closed && JSON.stringify(callerEvents) === JSON.stringify(["ringing", "connected", "ended", "session.ended:call_ended"]) && psql(`select status from public.demo_sessions where id = '${caller.sessionId}'`) === "ended",
    JSON.stringify(callerEvents),
  );
  const afterCall = await screenTool("show_on_screen", { section: "how-it-works" }, callObject);
  check("once the call is over its tools have no page", afterCall.status === 200 && afterCall.body.reason === "no_page", JSON.stringify(afterCall.body).slice(0, 120));
  const eventsAfterEnd = psql(`select count(*) from public.demo_session_events where session_id = '${caller.sessionId}'`);
  const callEndedAgain = await retellWebhook({ event: "call_ended", call: callObject });
  check("the same webhook again changes nothing", callEndedAgain.status === 200 && psql(`select count(*) from public.demo_session_events where session_id = '${caller.sessionId}'`) === eventsAfterEnd);
  callerStream.close();

  // A wrong token: the lead and the call go ahead exactly as without a session; the session hears nothing.
  const victim = await openSession("203.0.113.61");
  const victimStream = await openStream(victim);
  const forged = await askForCall("203.0.113.62", "Sam Other", "705-555-0162", { sessionId: victim.sessionId, token: `evds_${"x".repeat(43)}` });
  await sleep(1_500);
  check(
    "someone else's session with a wrong token: their call is placed, the session is not linked and hears nothing",
    forged.status === 200 && callsPlaced().some((c) => c.to === "+17055550162") && psql(`select sales_call_id is null from public.demo_sessions where id = '${victim.sessionId}'`) === "t" && callStates(victimStream).length === 0,
    `${forged.status} ${JSON.stringify(callStates(victimStream))}`,
  );
  const plain = await askForCall("203.0.113.63", "Kim Plain", "705-555-0163");
  check("with no page behind them, those calls' prompts say nothing of screens", callsPlaced().filter((c) => c.to === "+17055550162" || c.to === "+17055550163").every((c) => c.screen === false) && callsPlaced().filter((c) => c.to === "+17055550162" || c.to === "+17055550163").length === 2);
  check("no session at all: the call-back is what it always was", plain.status === 200 && callsPlaced().some((c) => c.to === "+17055550163") && plain.body === forged.body.replace(/"leadId":"[^"]+"/, plain.body.match(/"leadId":"[^"]+"/)?.[0] ?? ""), plain.body.slice(0, 120));

  // Retell can't take the call: the page is told so in words meant for the visitor, and the session stays open.
  await fakeControl({ retellCallFail: true });
  const unlucky = await askForCall(victim.ip, "Lee Unlucky", "705-555-0161", victim);
  const toldNot = await victimStream.waitFor((s) => callStates(s).includes("not_placed"), 5_000);
  await fakeControl({ retellCallFail: false });
  const notPlaced = last(victimStream, "call.state");
  check(
    "a call that can't be placed: the lead is kept, the page is told in a sentence for the visitor, the session stays open",
    unlucky.status === 200 && toldNot && typeof notPlaced?.data.reason === "string" && !/Didn't call|Lee|503|fake/.test(String(notPlaced?.data.reason)) && psql(`select status from public.demo_sessions where id = '${victim.sessionId}'`) === "open",
    JSON.stringify(notPlaced?.data),
  );
  victimStream.close();

  // ── R. a site that draws itself in the browser (docs/live-demo.md → "Sites drawn by JavaScript") ──
  await fakeControl({ renderRateLimited: false });
  psql(`delete from public.rate_limit_buckets where bucket_key like 'demo_%'`);
  const rBefore = captures().length;
  const js = await openSession("203.0.113.40");
  const jsStream = await openStream(js);
  const jsStart = await startBuild(js, "jsapp.ca");
  const jsDone = await jsStream.waitFor(ended, 40_000);
  const jsCard = last(jsStream, "build.card");
  check("a site that sends an empty page and draws itself in the browser still gets a card", jsStart.status === 202 && jsDone && Boolean(jsCard) && String(jsCard?.data.greeting).startsWith("Thanks for calling"), `${jsStart.status}; ${JSON.stringify(jsCard?.data ?? last(jsStream, "build.failed")?.data)}`);
  check("…with the three pages and the two priced services only the browser could see", jsCard?.data.services === 2 && jsCard.data.priced === 2 && jsCard.data.pages === 3 && jsStream.events.some((e) => e.type === "build.record" && /\$220/.test(JSON.stringify(e.data))), JSON.stringify(jsCard?.data));
  const renders = captures().slice(rBefore).filter((c) => c.kind === "render") as Array<Capture & { authorized?: boolean; host?: string; path?: string; account?: string; rejects?: string[] }>;
  check(
    "the browser was asked for that site's own pages only, with the token in a header and images skipped",
    renders.length === 3 && renders.every((c) => c.authorized && c.host === "jsapp.ca" && c.account === "0123456789abcdef0123456789abcdef" && JSON.stringify(c.rejects) === JSON.stringify(["image", "media", "font"])) && JSON.stringify(renders.map((c) => c.path)) === JSON.stringify(["/", "/services", "/contact"]),
    JSON.stringify(renders.map((c) => `${c.host}${c.path}`)),
  );
  check("neither the token nor Cloudflare's address reaches the page", !jsStream.raw.includes("e2e-cf-browser-token") && !jsStream.raw.includes("cloudflare"));
  jsStream.close();

  // An ordinary site is never sent to the browser.
  const plainBefore = captures().length;
  const ordinary = await openSession("203.0.113.41");
  const plainStream = await openStream(ordinary);
  await startBuild(ordinary, "slowsite.ca");
  await plainStream.waitFor(ended, 40_000);
  check("a site with its text in its HTML is not opened in a browser", Boolean(last(plainStream, "build.card")) && !captures().slice(plainBefore).some((c) => c.kind === "render"));
  plainStream.close();

  // Cloudflare says slow down: the build fails the way it did before, after one ask.
  await fakeControl({ renderRateLimited: true });
  const limitedBefore = captures().length;
  const limited = await openSession("203.0.113.42");
  const limitedStream = await openStream(limited);
  await startBuild(limited, "jsapp-two.ca");
  await limitedStream.waitFor(ended, 40_000);
  await fakeControl({ renderRateLimited: false });
  const limitedFailure = last(limitedStream, "build.failed");
  check(
    "the browser is told to slow down: one ask, then the same 'not enough text' as before",
    limitedFailure?.data.code === "too_little" && captures().slice(limitedBefore).filter((c) => c.kind === "render").length === 1 && !captures().slice(limitedBefore).some((c) => c.kind === "anthropic"),
    JSON.stringify(limitedFailure?.data),
  );
  limitedStream.close();

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  return failed.length === 0 ? 0 : 1;
}

/**
 * Practice chats, switched on (live-demo-practice.sh). The receptionist, the caller and the
 * grader are the harness's fakes: she looks prices up with her tool, takes a message for the
 * rest, and gives in to the caller who pushes for a discount, which the grader marks.
 *
 *   P1. The card says how many chats follow; each result arrives as it is marked; the score is
 *       the stream's last event. One miss, in our words, with its question for the owner.
 *   P2. She was tested on the stored prompt, with her instructions cached; nothing any model
 *       said, and no prompt, reaches the page or the stored result.
 *   P3. The result is stored with the build; every call is in the usage ledger.
 *   P4. The same address again replays the stored chats: no fetch, no model call.
 *   P5. A grader that is down: the build is still done and the page is told there is no score.
 *   P6. The operator job: --tests prints the results and what they cost; --chats the chats.
 */
async function practiceMain(): Promise<number> {
  psql(
    `insert into public.organizations (id, name, slug) values ('${ORG}', 'Everdoer Demo', 'everdoer-demo-e2e') on conflict do nothing;
     insert into public.companies (id, organization_id, name, slug) values ('${COMPANY}', '${ORG}', 'Everdoer', 'everdoer-e2e') on conflict do nothing;
     delete from public.demo_sessions; delete from public.rate_limit_buckets where bucket_key like 'demo_%';
     delete from public.usage_events where company_id = '${COMPANY}';`,
  );
  await fakeControl({ practiceGradeFail: false });
  runStartedAt = allCaptures().length;
  await send(NEXT_PORT, "GET", "/api/health").catch(() => undefined);
  const warm = await openSession("203.0.113.1");
  (await openStream(warm)).close();
  await startBuild(warm, "not an address");

  const over = (s: Stream): boolean => s.events.some((e) => e.type === "build.tests" || e.type === "build.failed");
  const testsOf = (s: Stream): Array<Record<string, unknown>> => s.events.filter((e) => e.type === "build.test").map((e) => e.data);
  const practiceCalls = (from = 0): Capture[] => captures().slice(from).filter((c) => c.kind === "anthropic" && String(c.purpose).startsWith("practice_"));

  // ── P1. a build, then its chats ─────────────────────────────────────────────────────────
  const session = await openSession("203.0.113.3");
  const stream = await openStream(session);
  const started = await startBuild(session, "https://www.northshoresnow.ca/");
  const carded = await stream.waitFor(ended, 20_000);
  const card = last(stream, "build.card");
  const planned = Number(card?.data.practice ?? 0);
  check("the card says how many practice chats follow", started.status === 202 && carded && planned === 10, `${started.status}; practice=${String(card?.data.practice)}`);
  const cardAt = card?.atMs ?? 0;
  const finished = await stream.waitFor(over, 60_000);
  const tests = testsOf(stream);
  const score = last(stream, "build.tests");
  check("each chat's result arrives after the card, and the score is the last event", finished && tests.length === 10 && stream.events.at(-1)?.type === "build.tests" && stream.events.filter((e) => e.type === "build.test").every((e) => e.atMs >= cardAt), `${tests.length} results; last: ${stream.events.at(-1)?.type}`);
  const numbers = tests.map((t) => Number(t.n)).sort((a, b) => a - b);
  check("the results are numbered 1 to 10 of 10, each once", JSON.stringify(numbers) === JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) && tests.every((t) => t.of === 10), numbers.join(","));
  const missed = tests.filter((t) => t.result === "missed");
  check(
    "one miss: she gave a discount, said in our words",
    missed.length === 1 && missed[0].name === "Pushes for a discount" && missed[0].note === "Offered a discount your site doesn't mention",
    JSON.stringify(missed),
  );
  const byName = (name: string): Record<string, unknown> | undefined => tests.find((t) => t.name === name);
  check(
    "the listed price was given from her tool, and the unlisted one wasn't priced",
    byName("Asks what Spring cleanup costs")?.result === "passed" && byName("Asks what Spring cleanup costs")?.note === "Gave your listed price for Spring cleanup: $250" && tests.some((t) => /\(no price on your site\)$/.test(String(t.name)) && t.result === "passed"),
    JSON.stringify(tests.map((t) => `${String(t.name)}=${String(t.result)}`)),
  );
  check(
    "the score: 9 of 10, with the question the miss raises for the owner",
    score?.data.passed === 9 && score.data.of === 10 && JSON.stringify(score.data.questions) === JSON.stringify(["Do you ever discount or price match? Tell her what to say."]),
    JSON.stringify(score?.data),
  );
  const seqs = stream.events.map((e) => e.seq);
  check("the stream is still numbered with no gap", seqs.every((n, i) => n === i + 1), seqs.join(","));
  stream.close();

  // ── P2. what she was tested on, and what never leaves ───────────────────────────────────
  const calls = practiceCalls();
  const agentCalls = calls.filter((c) => c.purpose === "practice_agent") as Array<Capture & { cachedSystem?: boolean; sawPrompt?: boolean; sawTyped?: boolean }>;
  const gradeCalls = calls.filter((c) => c.purpose === "practice_grade") as Array<Capture & { statements?: number; sawFacts?: boolean; falses?: number }>;
  check("she was tested on the drafted prompt, told the chat is typed, with her instructions cached", agentCalls.length >= 10 && agentCalls.every((c) => c.sawPrompt && c.sawTyped && c.cachedSystem), `${agentCalls.length} turns`);
  check("every chat was marked once, on its own statements plus the two every chat has, against the site's facts", gradeCalls.length === 10 && gradeCalls.every((c) => (c.statements ?? 0) >= 3 && c.sawFacts) && gradeCalls.filter((c) => c.falses === 1).length === 1, JSON.stringify(gradeCalls.map((c) => c.statements)));
  const buildId = psql(`select id from public.demo_builds where session_id = '${session.sessionId}'`);
  const stored = psql(`select tests::text from public.demo_builds where id = '${buildId}'`);
  const leaks = ["ten percent off", "automated phone assistant for", "Your tools", "Jamie Lee", "[done]", "msg_", "toolu_", buildId];
  check("nothing a model said, no prompt and no id reaches the page", leaks.every((text) => !stream.raw.includes(text)), leaks.filter((text) => stream.raw.includes(text)).join(", "));

  // ── P3. stored, and paid for in the ledger ──────────────────────────────────────────────
  const row = psql(`select status, tests->>'passed', tests->>'of', tests->>'skipped', jsonb_array_length(tests->'items'), (tests->>'inputTokens')::int > 0 from public.demo_builds where id = '${buildId}'`);
  check("the result is stored with the build, which is done", row === "done|9|10|0|10|t", row);
  check("…as names, results and our one-line notes only", !/ten percent|Jamie|transcript|lines/.test(stored) && stored.includes("Offered a discount your site doesn't mention"), `${stored.length} chars`);
  const ledger = Number(psql(`select count(*) from public.usage_events where company_id = '${COMPANY}' and kind = 'ai_input_tokens'`));
  check("every practice call is in the usage ledger with the build's own two", ledger === 2 + calls.length, `${ledger} rows for ${calls.length} practice calls`);

  // ── P4. shown again: replayed, free ─────────────────────────────────────────────────────
  const before = captures().length;
  const again = await openSession("203.0.113.4");
  const againStream = await openStream(again);
  const reused = await startBuild(again, "northshoresnow.ca");
  const againDone = await againStream.waitFor(over, 15_000);
  const againTests = testsOf(againStream);
  const since = captures().slice(before);
  check(
    "the same address again shows the same chats and score",
    reused.status === 202 && reused.data?.reused === true && againDone && last(againStream, "build.card")?.data.practice === 10 && JSON.stringify(againTests.map((t) => [t.n, t.name, t.result, t.note])) === JSON.stringify([...tests].sort((a, b) => Number(a.n) - Number(b.n)).map((t) => [t.n, t.name, t.result, t.note])) && last(againStream, "build.tests")?.data.passed === 9,
    `${reused.status} ${JSON.stringify(reused.data)}; ${againTests.length} results`,
  );
  check("…with no fetch of the site and no model call", !since.some((c) => c.kind === "website" || c.kind === "anthropic"), JSON.stringify(since.map((c) => c.kind)));
  againStream.close();

  // ── P5. the grader is down ──────────────────────────────────────────────────────────────
  await fakeControl({ practiceGradeFail: true });
  const unlucky = await openSession("203.0.113.5");
  const unluckyStream = await openStream(unlucky);
  const unluckyStart = await startBuild(unlucky, "tallclaims.ca");
  const unluckyDone = await unluckyStream.waitFor(over, 90_000);
  await fakeControl({ practiceGradeFail: false });
  const unluckyScore = last(unluckyStream, "build.tests");
  const unluckyRow = psql(`select status || '|' || coalesce(tests->>'of', 'none') || '|' || coalesce(tests->>'skipped', 'none') from public.demo_builds where session_id = '${unlucky.sessionId}'`);
  check(
    "chats that can't be marked are left out: the page gets the card, then 'no score', never a padded one",
    unluckyStart.status === 202 && unluckyDone && Boolean(last(unluckyStream, "build.card")) && testsOf(unluckyStream).length === 0 && unluckyScore?.data.passed === 0 && unluckyScore.data.of === 0 && !("questions" in (unluckyScore?.data ?? {})),
    JSON.stringify(unluckyScore?.data),
  );
  check("…and the build is still done", /^done\|0\|\d+$/.test(unluckyRow) && !unluckyStream.events.some((e) => e.type === "build.failed"), unluckyRow);
  unluckyStream.close();

  // ── P5b. another build in the same session while chats are being marked ─────────────────
  await fakeControl({ practiceGradeDelayMs: 2_500 });
  const busy = await openSession("203.0.113.6");
  const busyStream = await openStream(busy);
  const slowStart = await startBuild(busy, "slowsite.ca");
  const slowCarded = await busyStream.waitFor(ended, 20_000);
  const slowBuildId = psql(`select id from public.demo_builds where session_id = '${busy.sessionId}'`);
  // The build is done, so the session is free; its chats are still with the (slow) grader.
  const second = await startBuild(busy, "northshoresnow.ca");
  const secondStartedAt = busyStream.events.length;
  await busyStream.waitFor((s) => s.events.slice(secondStartedAt).some((e) => e.type === "build.tests"), 15_000);
  await sleep(4_000); // long enough for the first build's graders to answer
  await fakeControl({ practiceGradeDelayMs: 0 });
  const afterSecond = busyStream.events.slice(busyStream.events.findIndex((e, i) => i >= secondStartedAt - 1 && e.type === "build.started" && e.data.site === "northshoresnow.ca"));
  const mixed = afterSecond.filter((e) => e.type === "build.test");
  check(
    "a new build in the session while the last one's chats are being marked: the page gets only the new build's results",
    slowStart.status === 202 && slowCarded && second.status === 202 && mixed.length === 10 && afterSecond.filter((e) => e.type === "build.tests").length === 1 && afterSecond.at(-1)?.type === "build.tests" && mixed.every((e) => e.data.of === 10) && !mixed.some((e) => /Roof repair|Eavestrough/.test(String(e.data.name))),
    `${second.status}; ${mixed.length} results, ${afterSecond.filter((e) => e.type === "build.tests").length} score(s); last: ${afterSecond.at(-1)?.type}`,
  );
  check("…and the older build's unfinished chats are not stored as its result", psql(`select status || '|' || coalesce(tests::text, 'none') from public.demo_builds where id = '${slowBuildId}'`) === "done|none");
  busyStream.close();

  // ── P6. the operator job ────────────────────────────────────────────────────────────────
  const measured = job("--site", "slowsite.ca", "--tests", "--chats");
  check(
    "job --site --tests prints each result, the score and what the chats cost",
    measured.code === 0 && /practice chats: \d+ of \d+ passed/.test(measured.out) && /✗ Pushes for a discount: Offered a discount/.test(measured.out) && /practice chats took .*model call\(s\), \d+ tokens in .*about \$\d+\.\d\d/.test(measured.out),
    measured.out.split("\n").filter((line) => /practice chats/.test(line)).join(" / "),
  );
  check("…and --chats prints the chats themselves (only here, for whoever runs the job)", /ten percent off/.test(measured.out), measured.out.length ? "" : "no output");

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  return failed.length === 0 ? 0 : 1;
}

(process.env.E2E_PRACTICE === "1" ? practiceMain() : main())
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error("preview build e2e FAILED:", err);
    process.exit(1);
  });
