/**
 * Live demo settings (docs/live-demo.md). Everything is read from the environment at call time,
 * so a change needs a restart of the web service and nothing else. PURE.
 */
import { doneForYouSiteOrigins } from "@/server/services/done-for-you/config";
import { everdoerCallbackCompanyId } from "@/server/services/sales-calls/everdoer-callback";

type Env = Record<string, string | undefined>;

/**
 * The one switch. Off (the default) = the public live-demo routes answer 404 and nothing is
 * written. On needs BOTH EVERDOER_LIVE_DEMO_ENABLED=1 and EVERDOER_CALLBACK_COMPANY_ID (the
 * Everdoer company the sessions belong to).
 */
export function liveDemoEnabled(env: Env = process.env): boolean {
  return env.EVERDOER_LIVE_DEMO_ENABLED?.trim() === "1" && everdoerCallbackCompanyId(env) !== null;
}

function wholeNumber(raw: string | undefined, fallback: number, min: number, max: number): number {
  const text = raw?.trim() ?? "";
  if (!/^\d{1,6}$/.test(text)) return fallback;
  return Math.min(max, Math.max(min, Number(text)));
}

/** How long a session stays open: DEMO_SESSION_TTL_MINUTES (5 to 720), default 120. */
export function demoSessionTtlMs(env: Env = process.env): number {
  return wholeNumber(env.DEMO_SESSION_TTL_MINUTES, 120, 5, 720) * 60_000;
}

/** Sessions are deleted this many days after they expire: DEMO_SESSION_RETENTION_DAYS (1 to 365), default 30. */
export function demoSessionRetentionDays(env: Env = process.env): number {
  return wholeNumber(env.DEMO_SESSION_RETENTION_DAYS, 30, 1, 365);
}

// ── Preview builds ───────────────────────────────────────────────────────────

/**
 * The preview build's own switch, on top of the live demo's: EVERDOER_LIVE_DEMO_BUILDS=1. Off
 * (the default) = the build route answers 404. A build spends money (model tokens), so it also
 * needs ANTHROPIC_API_KEY and TURNSTILE_SECRET_KEY to be set: without either the route says the
 * preview isn't available instead of running unguarded.
 */
export function previewBuildsEnabled(env: Env = process.env): boolean {
  return liveDemoEnabled(env) && env.EVERDOER_LIVE_DEMO_BUILDS?.trim() === "1";
}

/**
 * The site key the page's bot check is drawn with: TURNSTILE_SITE_KEY, else
 * VITE_TURNSTILE_SITE_KEY (the same two variables, in the same order, as
 * dfy/site-public.ts → turnstileSiteKey). It pairs with TURNSTILE_SECRET_KEY and is public by
 * design: every page that shows the check prints it.
 */
export function demoTurnstileSiteKey(env: Env = process.env): string | null {
  return env.TURNSTILE_SITE_KEY?.trim() || env.VITE_TURNSTILE_SITE_KEY?.trim() || null;
}

/**
 * Would a preview build be accepted for a visitor right now, limits and the daily cap aside?
 * Both switches, the two secrets a build never runs without (the build route answers 503
 * without them, read the same way) and a site key for the page's bot check: with no key the page
 * can't get a token, so every build would be refused.
 */
export function previewOffered(env: Env = process.env): boolean {
  return previewBuildsEnabled(env) && Boolean(env.ANTHROPIC_API_KEY) && Boolean(env.TURNSTILE_SECRET_KEY) && demoTurnstileSiteKey(env) !== null;
}

/**
 * Practice chats after a build (practice.ts), on top of the builds' switch:
 * EVERDOER_LIVE_DEMO_TESTS=1. Off by default: they are most of a build's model cost (about
 * forty short calls), so they are switched on only once that cost has been measured
 * (`job:demo-build -- --site … --tests`).
 */
export function practiceChatsEnabled(env: Env = process.env): boolean {
  return previewBuildsEnabled(env) && env.EVERDOER_LIVE_DEMO_TESTS?.trim() === "1";
}

/** Builds allowed in any 24 hours, everyone together: DEMO_BUILD_DAILY_CAP (0 to 5000), default 60. 0 = none. */
export function demoBuildDailyCap(env: Env = process.env): number {
  return wholeNumber(env.DEMO_BUILD_DAILY_CAP, 60, 0, 5000);
}

/** Builds one session may start (the page offers "try another address" a couple of times, not forever). */
export const DEMO_BUILDS_PER_SESSION = 3;
/** Builds running at once on one web instance. */
export const DEMO_BUILDS_PER_INSTANCE = 4;
/** A build that hasn't finished by now is failed ("that took too long"). */
export const DEMO_BUILD_TIMEOUT_MS = 90_000;
/** A website built this recently is shown again instead of being read again. */
export const DEMO_BUILD_REUSE_MS = 10 * 60_000;
/**
 * The sweep (the worker's scheduler, about once a minute) fails a build still `running` after
 * this long, or still `queued` after this long. A build on a live web instance has always ended
 * by DEMO_BUILD_TIMEOUT_MS and is claimed the moment it is queued, so only a build whose
 * instance went away (a deploy, a crash) gets this old.
 */
export const DEMO_BUILD_STALE_RUNNING_MS = 2 * 60_000;
export const DEMO_BUILD_STALE_QUEUED_MS = 60_000;

/** The most events one session can hold (the database function enforces it). */
export const DEMO_SESSION_MAX_EVENTS = 500;

export interface DemoStreamTimings {
  /** Close the connection after this long; the browser reconnects where it left off. */
  maxMs: number;
  /** Send a comment line when nothing else was sent for this long. */
  pingMs: number;
  /** How often to look for new events once one has arrived… */
  pollFastMs: number;
  /** …and when the session has been quiet for `fastWindowMs` (or nothing has arrived yet). */
  pollIdleMs: number;
  fastWindowMs: number;
  /** What the browser is told to wait before reconnecting. */
  retryMs: number;
  /** Events read per look. */
  batch: number;
  /** After this many failed looks in a row the connection is closed (the browser reconnects). */
  maxFailures: number;
  /** Wait after a failed look. */
  failureBackoffMs: number;
  /** Give up on a response nobody starts reading within this long (its slot is given back). */
  unreadMs: number;
  /** A look that hasn't answered within this long counts as failed (a hung query can't hold a stream open). */
  readTimeoutMs: number;
}

/**
 * The timer is the slow path: an event written on this web instance reaches its streams at once
 * (live.ts), so looking every two seconds only delays events written by ANOTHER process (the
 * worker, the operator job, a second web instance). Each look is one indexed query per open
 * stream, which is why a quiet stream looks rarely.
 */
export const DEMO_STREAM_TIMINGS: DemoStreamTimings = {
  maxMs: 5 * 60_000,
  pingMs: 15_000,
  pollFastMs: 500,
  pollIdleMs: 2_000,
  fastWindowMs: 15_000,
  retryMs: 3_000,
  batch: 100,
  maxFailures: 5,
  failureBackoffMs: 2_000,
  unreadMs: 10_000,
  readTimeoutMs: 10_000,
};

/** Open streams allowed at once: for one session, for one visitor (IP), and on this web instance in total. */
export const DEMO_STREAMS_PER_SESSION = 3;
export const DEMO_STREAMS_PER_VISITOR = 6;
export const DEMO_STREAMS_PER_INSTANCE = 100;

/**
 * The websites whose pages may call the live-demo routes from a browser: the same list as the
 * checkout (EVERDOER_SITE_ORIGINS; default everdoer.com, www.everdoer.com and the old
 * crankleads.com hosts). A request with no Origin header is not a browser on another site and is
 * let through: there is no cookie to ride, and the session token is still required.
 */
export function demoSiteOrigins(): Set<string> {
  return doneForYouSiteOrigins();
}

export function isAllowedDemoOrigin(origin: string | null, allowed: Set<string> = demoSiteOrigins()): boolean {
  return origin === null || allowed.has(origin.replace(/\/+$/, ""));
}
