/**
 * Live demo sessions (docs/live-demo.md) end to end on the e2e stack (live-demo.sh): real Next
 * (middleware + route handlers in their real runtime), real local Postgres and PostgREST.
 * Requests go straight to Next with the Origin a page on everdoer.com sends.
 *
 *   1. Preflights answer for the marketing site only; a page on another site is refused.
 *   2. Opening a session: the row belongs to the configured company, only the token's sha256 is
 *      stored, event 1 is 'session.started'.
 *   3. Through PostgREST with a browser's keys (anon, and a signed-in user): the two tables and
 *      the three functions are out of reach.
 *   4. The stream: first event arrives at once (nothing buffers it); an event written by ANOTHER
 *      process (this driver, then the operator job) arrives within a couple of seconds.
 *   5. Forty appends at once: numbered with no gap or repeat, delivered in order.
 *   6. Reconnecting with Last-Event-ID / ?after= carries on where it left off.
 *   7. No token, a wrong token and an unknown session are the same 404.
 *   8. Three streams per session; the fourth is refused until one of them goes away (the server
 *      notices the browser leaving). Six per visitor across sessions. A HEAD request is refused
 *      and holds no slot.
 *   9. A quiet stream gets a keep-alive comment.
 *  10. Ending a session closes its streams with 'session.ended'; nothing can be written after.
 *  11. A session that ran out of time says so and closes.
 *  12. The thirteenth session from one visitor in ten minutes is refused (the real limiter).
 *  13. The operator job: --open, --emit, --end, and --purge (dry run, then --apply).
 *  14. The preview-build route answers 404 here: it has its own switch, which this run leaves
 *      off (live-demo-build.sh is the run with it on).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";

import { appendDemoEvent, endDemoSession } from "@/server/services/demo-sessions/store";

import { signJwt } from "./jwt.mjs";

const env = (name: string, fallback?: string): string => {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`missing env ${name}`);
  return v;
};
const NEXT_PORT = Number(env("E2E_NEXT_PORT"));
const GATEWAY_PORT = Number(env("E2E_GATEWAY_PORT"));
const COMPANY = env("EVERDOER_CALLBACK_COMPANY_ID");
const ORG = "e2e0d000-0000-4000-8000-0000000000a1";
const ANON_KEY = env("NEXT_PUBLIC_SUPABASE_ANON_KEY");
const SITE = "https://everdoer.com";
const SESSIONS = "/api/public/demo/sessions";
const CONFIG = "/api/public/demo/config";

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
    const out = execFileSync("npx", ["tsx", "src/server/jobs/demo-session.ts", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { code: 0, out };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { code: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

interface Res {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

function send(port: number, method: string, path: string, headers: Record<string, string> = {}, body?: string): Promise<Res> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: "127.0.0.1", port, method, path, headers: { host: "api.everdoer.localhost", ...headers, ...(body ? { "content-length": String(Buffer.byteLength(body)) } : {}) } },
      (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data }));
      },
    );
    req.on("error", reject);
    req.setTimeout(120_000, () => req.destroy(new Error(`timeout ${method} ${path}`)));
    if (body) req.write(body);
    req.end();
  });
}

/** A page on the marketing site, from a given visitor address (the limiter keys on it). */
function fromSite(ip: string, extra: Record<string, string> = {}): Record<string, string> {
  return { origin: SITE, "x-forwarded-for": ip, ...extra };
}

async function openSession(ip: string, source = "e2e"): Promise<{ status: number; res: Res; sessionId: string; token: string; expiresAt: string }> {
  const res = await send(NEXT_PORT, "POST", SESSIONS, fromSite(ip, { "content-type": "application/json" }), JSON.stringify({ source }));
  const data = res.status === 201 ? (JSON.parse(res.body) as { data: { sessionId: string; token: string; expiresAt: string } }).data : { sessionId: "", token: "", expiresAt: "" };
  return { status: res.status, res, ...data };
}

interface SseMessage {
  id: string | null;
  event: string | null;
  data: { seq: number | null; type: string; at: string; data: Record<string, unknown> } | null;
  atMs: number;
}

interface Stream {
  status: number;
  headers: IncomingHttpHeaders;
  messages: SseMessage[];
  comments: number;
  raw: string;
  /** performance.now() at the first byte of the body. */
  firstByteAt: number | null;
  /** True once the SERVER ended the response. */
  ended: boolean;
  body: string;
  waitFor(predicate: (s: Stream) => boolean, timeoutMs: number): Promise<boolean>;
  close(): void;
}

function openStream(sessionId: string, token: string | null, options: { ip?: string; headers?: Record<string, string>; query?: string } = {}): Promise<Stream> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: "api.everdoer.localhost", ...fromSite(options.ip ?? "203.0.113.20"), accept: "text/event-stream", ...options.headers };
    if (token) headers.authorization = `Bearer ${token}`;
    const req = httpRequest({ host: "127.0.0.1", port: NEXT_PORT, method: "GET", path: `${SESSIONS}/${sessionId}/events${options.query ?? ""}`, headers }, (res) => {
      let buffer = "";
      const stream: Stream = {
        status: res.statusCode ?? 0,
        headers: res.headers,
        messages: [],
        comments: 0,
        raw: "",
        firstByteAt: null,
        ended: false,
        body: "",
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
        stream.firstByteAt ??= performance.now();
        stream.raw += chunk;
        stream.body += chunk;
        buffer += chunk;
        for (;;) {
          const end = buffer.indexOf("\n\n");
          if (end < 0) break;
          const block = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (block.startsWith(":")) {
            stream.comments += 1;
            continue;
          }
          const message: SseMessage = { id: null, event: null, data: null, atMs: performance.now() };
          for (const line of block.split("\n")) {
            if (line.startsWith("id: ")) message.id = line.slice(4);
            else if (line.startsWith("event: ")) message.event = line.slice(7);
            else if (line.startsWith("data: ")) message.data = JSON.parse(line.slice(6)) as SseMessage["data"];
          }
          if (message.event) stream.messages.push(message);
        }
      });
      res.on("end", () => (stream.ended = true));
      res.on("error", () => undefined);
      resolve(stream);
    });
    req.on("error", (err) => {
      // close() destroys the request: not an error worth reporting.
      if ((err as NodeJS.ErrnoException).code !== "ECONNRESET") reject(err);
    });
    req.end();
  });
}

const seqs = (s: Stream): number[] => s.messages.map((m) => m.data?.seq).filter((n): n is number => typeof n === "number");

async function main(): Promise<number> {
  // The company the sessions belong to (EVERDOER_CALLBACK_COMPANY_ID, set before Next started).
  psql(
    `insert into public.organizations (id, name, slug) values ('${ORG}', 'Everdoer Demo', 'everdoer-demo-e2e') on conflict do nothing;
     insert into public.companies (id, organization_id, name, slug) values ('${COMPANY}', '${ORG}', 'Everdoer', 'everdoer-e2e') on conflict do nothing;
     delete from public.demo_sessions; delete from public.rate_limit_buckets where bucket_key like 'demo_%';`,
  );

  // Warm the routes (Next dev compiles on first hit).
  await send(NEXT_PORT, "GET", "/api/health").catch(() => undefined);
  await send(NEXT_PORT, "OPTIONS", SESSIONS, { origin: SITE }).catch(() => undefined);
  const warm = await openSession("203.0.113.1", "warm");
  if (warm.status === 201) (await openStream(warm.sessionId, warm.token, { ip: "203.0.113.1" })).close();

  // ── 1. preflights and origins ─────────────────────────────────────────────────────────
  const preflight = await send(NEXT_PORT, "OPTIONS", SESSIONS, { origin: SITE, "access-control-request-method": "POST", "access-control-request-headers": "content-type" });
  check("preflight (open) from everdoer.com → 204 with that origin allowed", preflight.status === 204 && preflight.headers["access-control-allow-origin"] === SITE, `${preflight.status} ${preflight.headers["access-control-allow-origin"]}`);
  const preflightEvents = await send(NEXT_PORT, "OPTIONS", `${SESSIONS}/${warm.sessionId}/events`, { origin: SITE, "access-control-request-method": "GET", "access-control-request-headers": "authorization,last-event-id" });
  const allowHeaders = String(preflightEvents.headers["access-control-allow-headers"] ?? "").toLowerCase();
  check("preflight (events) allows Authorization and Last-Event-ID", preflightEvents.status === 204 && allowHeaders.includes("authorization") && allowHeaders.includes("last-event-id"), `${preflightEvents.status} ${allowHeaders}`);
  check("no route ever allows credentials (no cookies ride along)", !preflight.headers["access-control-allow-credentials"] && !preflightEvents.headers["access-control-allow-credentials"]);
  const preflightEvil = await send(NEXT_PORT, "OPTIONS", SESSIONS, { origin: "https://evil.example", "access-control-request-method": "POST" });
  check("preflight from another site gets no allowed origin", !preflightEvil.headers["access-control-allow-origin"], `${preflightEvil.headers["access-control-allow-origin"]}`);
  const evil = await send(NEXT_PORT, "POST", SESSIONS, { origin: "https://evil.example", "x-forwarded-for": "203.0.113.2", "content-type": "application/json" }, "{}");
  check("a page on another site can't open a session", evil.status === 403, `${evil.status}`);
  // ── 1b. what is on: the page's first question (docs/live-demo.md → "The routes") ────────
  const fixedBefore = psql("select (select count(*) from public.rate_limit_buckets) || '|' || (select count(*) from public.demo_sessions)");
  const config = await send(NEXT_PORT, "GET", CONFIG, fromSite("203.0.113.2"));
  check(
    "config → 200: the live demo is on and no preview is offered (its switch is off in this run)",
    config.status === 200 && config.body === '{"data":{"preview":null}}' && config.headers["access-control-allow-origin"] === SITE,
    `${config.status} ${config.body}`,
  );
  check(
    "…a browser may keep that answer for a minute, per origin",
    config.headers["cache-control"] === "public, max-age=60" && String(config.headers.vary ?? "").toLowerCase().includes("origin"),
    `${config.headers["cache-control"]} vary=${config.headers.vary}`,
  );
  const configEvil = await send(NEXT_PORT, "GET", CONFIG, { origin: "https://evil.example", "x-forwarded-for": "203.0.113.2" });
  check("config tells a page on another site nothing", configEvil.status === 403 && !configEvil.headers["access-control-allow-origin"] && !configEvil.body.includes("preview"), `${configEvil.status} ${configEvil.body}`);
  const asked = await Promise.all(Array.from({ length: 40 }, () => send(NEXT_PORT, "GET", CONFIG, fromSite("203.0.113.2"))));
  const fixedAfter = psql("select (select count(*) from public.rate_limit_buckets) || '|' || (select count(*) from public.demo_sessions)");
  check("asking 40 more times is never limited and writes nothing (no limiter row, no session)", asked.every((r) => r.status === 200) && fixedAfter === fixedBefore, `${asked.filter((r) => r.status !== 200).length} refused; ${fixedBefore} → ${fixedAfter}`);

  // ── 14. preview builds have their own switch (off in this run) ─────────────────────────
  const buildOff = await send(NEXT_PORT, "POST", `${SESSIONS}/${warm.sessionId}/build`, fromSite("203.0.113.2", { "content-type": "application/json", authorization: `Bearer ${warm.token}` }), JSON.stringify({ website: "northshoresnow.ca", turnstileToken: "x" }));
  check("the preview-build route is off until its own switch is set → 404, nothing queued", buildOff.status === 404 && psql("select count(*) from public.demo_builds") === "0", `${buildOff.status}`);

  // ── 2. opening a session ──────────────────────────────────────────────────────────────
  const s1 = await openSession("203.0.113.3", "home");
  check("POST opens a session → 201 with id, token, expiry", s1.status === 201 && /^evds_[A-Za-z0-9_-]{43}$/.test(s1.token) && Date.parse(s1.expiresAt) > Date.now(), `${s1.status}`);
  check("the answer is never cached and allows the site's origin", s1.res.headers["cache-control"] === "no-store" && s1.res.headers["access-control-allow-origin"] === SITE);
  const row = psql(`select organization_id || '|' || company_id || '|' || token_hash || '|' || status || '|' || coalesce(source, '') || '|' || last_event_seq from public.demo_sessions where id = '${s1.sessionId}'`).split("|");
  check("the row belongs to the configured Everdoer company", row[0] === ORG && row[1] === COMPANY, row.slice(0, 2).join(" "));
  check("only the token's sha256 is stored", row[2] === createHash("sha256").update(s1.token).digest("hex") && !psql(`select count(*) from public.demo_sessions where token_hash like 'evds_%'`).startsWith("1"));
  check("status open, source label kept, event 1 written", row[3] === "open" && row[4] === "home" && row[5] === "1" && psql(`select type from public.demo_session_events where session_id = '${s1.sessionId}' and seq = 1`) === "session.started");
  const smuggle = await send(NEXT_PORT, "POST", SESSIONS, fromSite("203.0.113.4", { "content-type": "application/json" }), JSON.stringify({ organizationId: "e2e0d000-0000-4000-8000-00000000ffff", companyId: "e2e0d000-0000-4000-8000-00000000eeee", source: "https://x.example/?email=a@b.c" }));
  const smuggled = smuggle.status === 201 ? (JSON.parse(smuggle.body) as { data: { sessionId: string } }).data.sessionId : "";
  check("tenant fields and an address in the body are ignored", smuggle.status === 201 && psql(`select company_id || '|' || coalesce(source, 'null') from public.demo_sessions where id = '${smuggled}'`) === `${COMPANY}|null`);

  // ── 3. a browser's keys reach nothing ─────────────────────────────────────────────────
  const iat = Math.floor(Date.now() / 1000) - 7 * 86400;
  const userJwt = signJwt({ iss: "supabase-e2e", role: "authenticated", sub: "e2e0d000-0000-4000-8000-0000000000b1", iat, exp: iat + 30 * 86400 });
  for (const [who, jwt] of [["anon", ANON_KEY], ["a signed-in user", userJwt]] as const) {
    const auth = { apikey: ANON_KEY, authorization: `Bearer ${jwt}`, "content-type": "application/json" };
    const readSessions = await send(GATEWAY_PORT, "GET", "/rest/v1/demo_sessions?select=id,token_hash", auth);
    const readEvents = await send(GATEWAY_PORT, "GET", "/rest/v1/demo_session_events?select=seq,payload", auth);
    check(`${who} can't read sessions or events through PostgREST`, [401, 403].includes(readSessions.status) && [401, 403].includes(readEvents.status), `${readSessions.status} ${readEvents.status}`);
    const rpc = await send(GATEWAY_PORT, "POST", "/rest/v1/rpc/append_demo_session_event", auth, JSON.stringify({ p_session_id: s1.sessionId, p_type: "screen.show", p_payload: { section: "hacked" } }));
    const rpcEnd = await send(GATEWAY_PORT, "POST", "/rest/v1/rpc/end_demo_session", auth, JSON.stringify({ p_session_id: s1.sessionId }));
    const rpcOpen = await send(GATEWAY_PORT, "POST", "/rest/v1/rpc/open_demo_session", auth, JSON.stringify({ p_organization_id: ORG, p_company_id: COMPANY, p_token_hash: "a".repeat(64), p_expires_at: new Date(Date.now() + 3_600_000).toISOString() }));
    check(`${who} can't call append / end / open`, [rpc, rpcEnd, rpcOpen].every((r) => [401, 403, 404].includes(r.status)), `${rpc.status} ${rpcEnd.status} ${rpcOpen.status}`);
    const insert = await send(GATEWAY_PORT, "POST", "/rest/v1/demo_session_events", auth, JSON.stringify({ organization_id: ORG, session_id: s1.sessionId, seq: 2, type: "screen.show" }));
    check(`${who} can't insert an event`, [401, 403].includes(insert.status), `${insert.status}`);
  }
  check("nothing got in", psql(`select count(*) || '|' || (select status from public.demo_sessions where id = '${s1.sessionId}') from public.demo_session_events where session_id = '${s1.sessionId}'`) === "1|open");

  // ── 4. the stream ─────────────────────────────────────────────────────────────────────
  const t0 = performance.now();
  const a = await openStream(s1.sessionId, s1.token);
  check("stream → 200 text/event-stream, not cached, not compressed", a.status === 200 && String(a.headers["content-type"]).startsWith("text/event-stream") && String(a.headers["cache-control"]).includes("no-transform") && !a.headers["content-encoding"], `${a.status} ${a.headers["content-type"]} ${a.headers["cache-control"]} enc=${a.headers["content-encoding"]}`);
  await a.waitFor((s) => s.messages.length >= 1, 3_000);
  const firstMs = a.firstByteAt === null ? -1 : Math.round(a.firstByteAt - t0);
  check("the first event arrives at once (nothing buffers the stream)", a.messages[0]?.event === "session.started" && a.messages[0]?.id === "1" && firstMs >= 0 && firstMs < 2_000, `${firstMs} ms`);
  check("it starts with the reconnect delay", a.raw.startsWith("retry: 3000\n\n"));

  // An idle stream on another session, checked for its keep-alive at the end.
  const quiet = await openSession("203.0.113.5", "quiet");
  const quietStream = await openStream(quiet.sessionId, quiet.token, { ip: "203.0.113.5" });
  const quietOpenedAt = performance.now();

  const wroteAt = performance.now();
  const appended = await appendDemoEvent(s1.sessionId, "screen.show", { section: "pricing", label: "Plans and prices" });
  await a.waitFor((s) => seqs(s).includes(2), 4_000);
  const cue = a.messages.find((m) => m.data?.seq === 2);
  // Written by THIS process, so the web server finds it on its timer (every 2 s while quiet).
  check("an event written by another process arrives within 3.5 s", appended.ok === true && cue?.event === "screen.show" && cue.data?.data.section === "pricing" && cue.data?.data.label === "Plans and prices" && cue.atMs - wroteAt < 3_500, cue ? `${Math.round(cue.atMs - wroteAt)} ms` : "never arrived");
  check("event times are plain ISO", /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(cue?.data?.at ?? ""), cue?.data?.at ?? "");

  const emitted = job("--emit", s1.sessionId, "screen.show", "section=what-it-is", "label=What it does");
  await a.waitFor((s) => seqs(s).includes(3), 6_000);
  check("the operator job writes an event and the page gets it", emitted.code === 0 && a.messages.find((m) => m.data?.seq === 3)?.data?.data.label === "What it does", emitted.out.trim().split("\n").pop() ?? "");
  const refused = job("--emit", s1.sessionId, "screen.show", "section=Not A Label");
  check("the job refuses an event that isn't in the catalogue's shape", refused.code === 1 && /invalid_payload/.test(refused.out) && psql(`select last_event_seq from public.demo_sessions where id = '${s1.sessionId}'`) === "3");

  // ── 5. forty appends at once ──────────────────────────────────────────────────────────
  const burst = await Promise.all(Array.from({ length: 40 }, (_, i) => appendDemoEvent(s1.sessionId, "screen.show", { section: `burst-${i}` })));
  const burstSeqs = burst.map((r) => (r.ok === true ? r.seq : -1)).sort((x, y) => x - y);
  check("40 appends at once are numbered 4..43, no gap, no repeat", burstSeqs.join(",") === Array.from({ length: 40 }, (_, i) => i + 4).join(","), `${burstSeqs[0]}..${burstSeqs[39]}`);
  await a.waitFor((s) => seqs(s).includes(43), 6_000);
  check("the stream delivers all of them, in order", seqs(a).join(",") === Array.from({ length: 43 }, (_, i) => i + 1).join(","), `${seqs(a).length} events`);

  // ── 6. reconnecting ───────────────────────────────────────────────────────────────────
  const b = await openStream(s1.sessionId, s1.token, { headers: { "last-event-id": "41" } });
  await b.waitFor((s) => seqs(s).includes(43), 3_000);
  check("Last-Event-ID: 41 → only 42 and 43", seqs(b).join(",") === "42,43", seqs(b).join(","));
  const c = await openStream(s1.sessionId, s1.token, { query: "?after=42" });
  await c.waitFor((s) => seqs(s).includes(43), 3_000);
  check("?after=42 → only 43", seqs(c).join(",") === "43", seqs(c).join(","));

  // ── 7. the token ──────────────────────────────────────────────────────────────────────
  const denials: Res[] = [];
  for (const [sessionId, token, query] of [
    [s1.sessionId, null, ""],
    [s1.sessionId, `evds_${"A".repeat(43)}`, ""],
    [s1.sessionId, quiet.token, ""], // a real token, for another session
    ["e2e0d000-0000-4000-8000-00000000dead", s1.token, ""],
    [s1.sessionId, null, `?token=${s1.token}`], // never read from the address
  ] as const) {
    const res = await send(NEXT_PORT, "GET", `${SESSIONS}/${sessionId}/events${query}`, { ...fromSite("203.0.113.6"), ...(token ? { authorization: `Bearer ${token}` } : {}) });
    denials.push(res);
  }
  check("no token, a wrong token, another session's token, an unknown session, a token in the address: the same 404", denials.every((r) => r.status === 404 && r.body === denials[0].body), denials.map((r) => r.status).join(" "));
  const evilStream = await send(NEXT_PORT, "GET", `${SESSIONS}/${s1.sessionId}/events`, { origin: "https://evil.example", "x-forwarded-for": "203.0.113.6", authorization: `Bearer ${s1.token}` });
  check("a page on another site can't read a stream even with the token", evilStream.status === 403, `${evilStream.status}`);

  // ── 8. three streams per session ──────────────────────────────────────────────────────
  // a, b and c are open on s1.
  const fourth = await send(NEXT_PORT, "GET", `${SESSIONS}/${s1.sessionId}/events`, { ...fromSite("203.0.113.20"), authorization: `Bearer ${s1.token}` });
  check("a fourth stream on one session → 429 with Retry-After", fourth.status === 429 && fourth.headers["retry-after"] === "5", `${fourth.status}`);
  b.close();
  let reopened: Stream | null = null;
  const closedAt = performance.now();
  while (performance.now() - closedAt < 5_000) {
    const attempt = await openStream(s1.sessionId, s1.token, { headers: { "last-event-id": "43" } });
    if (attempt.status === 200) {
      reopened = attempt;
      break;
    }
    attempt.close();
    await sleep(150);
  }
  check("once a browser leaves, its place is free again (within 5 s)", reopened !== null, reopened ? `${Math.round(performance.now() - closedAt)} ms` : "still refused");

  // HEAD: Next would answer it by running GET and dropping the body (a stream nobody reads).
  const headSession = await openSession("203.0.113.9", "head");
  const heads: number[] = [];
  for (let i = 0; i < 4; i++) heads.push((await send(NEXT_PORT, "HEAD", `${SESSIONS}/${headSession.sessionId}/events`, { ...fromSite("203.0.113.9"), authorization: `Bearer ${headSession.token}` })).status);
  const afterHeads = await openStream(headSession.sessionId, headSession.token, { ip: "203.0.113.9" });
  check("HEAD is refused (405) and holds no slot: a stream opens straight after four of them", heads.every((h) => h === 405) && afterHeads.status === 200, `${heads.join(" ")} then ${afterHeads.status}`);
  afterHeads.close();

  // Six streams per visitor, whatever the sessions.
  const visitor = "203.0.113.30";
  const theirs = [await openSession(visitor, "v1"), await openSession(visitor, "v2"), await openSession(visitor, "v3")];
  const held: Stream[] = [];
  for (const session of [theirs[0], theirs[0], theirs[0], theirs[1], theirs[1], theirs[1]]) held.push(await openStream(session.sessionId, session.token, { ip: visitor }));
  const seventh = await send(NEXT_PORT, "GET", `${SESSIONS}/${theirs[2].sessionId}/events`, { ...fromSite(visitor), authorization: `Bearer ${theirs[2].token}` });
  const neighbour = await openStream(theirs[2].sessionId, theirs[2].token, { ip: "203.0.113.31" });
  check("a visitor's seventh stream is refused; someone else reading the same session is not", held.every((h) => h.status === 200) && seventh.status === 429 && neighbour.status === 200, `${held.map((h) => h.status).join(" ")} | ${seventh.status} | ${neighbour.status}`);
  [...held, neighbour].forEach((h) => h.close());

  // ── 10. ending ────────────────────────────────────────────────────────────────────────
  const endSeq = await endDemoSession(s1.sessionId, "operator");
  const open = [a, c, ...(reopened ? [reopened] : [])];
  await Promise.all(open.map((s) => s.waitFor((x) => x.ended, 5_000)));
  check("ending a session sends 'session.ended' and the server closes every stream", endSeq === 44 && open.every((s) => s.ended && s.messages[s.messages.length - 1]?.event === "session.ended" && s.messages[s.messages.length - 1]?.data?.data.reason === "operator"), `seq ${endSeq}; ${open.map((s) => s.ended).join(",")}`);
  const afterEnd = await appendDemoEvent(s1.sessionId, "screen.show", { section: "too-late" });
  check("nothing can be written to an ended session", afterEnd.ok === false && afterEnd.reason === "closed");
  const replay = await openStream(s1.sessionId, s1.token, { headers: { "last-event-id": "42" } });
  await replay.waitFor((s) => s.ended, 4_000);
  check("a late reconnect replays through the ending and is closed", replay.ended && seqs(replay).join(",") === "43,44" && replay.messages[1]?.event === "session.ended", seqs(replay).join(","));
  check("ending twice writes one event", (await endDemoSession(s1.sessionId, "operator")) === null && psql(`select count(*) from public.demo_session_events where session_id = '${s1.sessionId}' and type = 'session.ended'`) === "1");

  // ── 11. out of time ───────────────────────────────────────────────────────────────────
  const old = await openSession("203.0.113.7", "old");
  psql(`update public.demo_sessions set created_at = now() - interval '3 hours', expires_at = now() - interval '1 minute' where id = '${old.sessionId}'`);
  const expired = await openStream(old.sessionId, old.token, { ip: "203.0.113.7" });
  await expired.waitFor((s) => s.ended, 4_000);
  const lastExpired = expired.messages[expired.messages.length - 1];
  check("a session out of time: replay, then 'session.ended' (expired, not stored, no id), closed", expired.status === 200 && expired.ended && lastExpired?.event === "session.ended" && lastExpired.id === null && lastExpired.data?.seq === null && lastExpired.data?.data.reason === "expired" && seqs(expired).join(",") === "1", `${expired.messages.map((m) => m.event).join(",")}`);
  const lateWrite = await appendDemoEvent(old.sessionId, "screen.show", { section: "too-late" });
  check("nothing can be written to a session out of time", lateWrite.ok === false && lateWrite.reason === "closed" && psql(`select count(*) from public.demo_session_events where session_id = '${old.sessionId}'`) === "1");

  // ── 12. the limiter ───────────────────────────────────────────────────────────────────
  const statuses: number[] = [];
  let thirteenth: Res | null = null;
  for (let i = 0; i < 13; i++) {
    const res = await openSession("198.51.100.77", "limit");
    statuses.push(res.status);
    if (i === 12) thirteenth = res.res;
  }
  check("twelve sessions from one visitor in ten minutes, the thirteenth is refused", statuses.slice(0, 12).every((s) => s === 201) && statuses[12] === 429, statuses.join(" "));
  check("the refusal carries Retry-After and the site's origin", thirteenth?.headers["retry-after"] === "600" && thirteenth?.headers["access-control-allow-origin"] === SITE);
  check("another visitor is not affected", (await openSession("198.51.100.78", "limit")).status === 201);

  // ── 13. the operator job ──────────────────────────────────────────────────────────────
  const status = job();
  check("job (no flag) says it is on and whose sessions these are", status.code === 0 && /public routes: ON/.test(status.out) && status.out.includes(COMPANY), status.out.trim().split("\n")[0] ?? "");
  const opened = job("--open");
  const openedId = /opened ([0-9a-f-]{36})/.exec(opened.out)?.[1] ?? "";
  const openedToken = /token: (evds_[A-Za-z0-9_-]{43})/.exec(opened.out)?.[1] ?? "";
  check("job --open prints an id, a token and a curl line", opened.code === 0 && openedId !== "" && openedToken !== "" && opened.out.includes(`curl -N -H "Authorization: Bearer ${openedToken}"`));
  const jobStream = await openStream(openedId, openedToken, { ip: "203.0.113.8" });
  await jobStream.waitFor((s) => s.messages.length >= 1, 3_000);
  const ended = job("--end", openedId);
  await jobStream.waitFor((s) => s.ended, 5_000);
  check("job --end closes that session's stream", ended.code === 0 && jobStream.ended && jobStream.messages[jobStream.messages.length - 1]?.data?.data.reason === "operator", ended.out.trim());
  check("job --end on it again says there is nothing to end", job("--end", openedId).code === 1);

  psql(
    `insert into public.demo_sessions (id, organization_id, company_id, token_hash, created_at, expires_at, last_event_seq)
       values ('e2e0d000-0000-4000-8000-0000000001d1', '${ORG}', '${COMPANY}', repeat('d', 64), now() - interval '50 days', now() - interval '40 days', 1);
     insert into public.demo_session_events (organization_id, session_id, seq, type) values ('${ORG}', 'e2e0d000-0000-4000-8000-0000000001d1', 1, 'session.started');`,
  );
  const before = psql("select count(*) from public.demo_sessions");
  const dry = job("--purge");
  check("job --purge (dry run) counts the session past retention and deletes nothing", dry.code === 0 && /\b1 session\(s\) expired more than 30 day/.test(dry.out) && psql("select count(*) from public.demo_sessions") === before, dry.out.trim().split("\n")[0] ?? "");
  const applied = job("--purge", "--apply");
  check("job --purge --apply deletes it and its events, and nothing else", applied.code === 0 && /deleted 1 session/.test(applied.out) && psql("select count(*) from public.demo_sessions") === String(Number(before) - 1) && psql("select count(*) from public.demo_session_events where session_id = 'e2e0d000-0000-4000-8000-0000000001d1'") === "0", applied.out.trim());

  // ── 9. keep-alive (last: the quiet stream has been idle since step 4) ─────────────────
  const idleFor = 17_000 - (performance.now() - quietOpenedAt);
  if (idleFor > 0) {
    console.log(`waiting ${Math.ceil(idleFor / 1000)} s for the quiet stream's keep-alive…`);
    await sleep(idleFor);
  }
  check("a quiet stream gets a keep-alive comment and stays open", quietStream.comments >= 1 && !quietStream.ended && quietStream.messages.length === 1, `${quietStream.comments} comment(s) in ${Math.round((performance.now() - quietOpenedAt) / 1000)} s`);
  quietStream.close();
  jobStream.close();

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  return failed.length === 0 ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error("live demo e2e FAILED:", err);
    process.exit(1);
  });
