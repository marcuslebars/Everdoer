// ─────────────────────────────────────────────────────────────────────────────
// SANCTIONED EXCEPTION (service role): live demo sessions (docs/live-demo.md).
// A visitor on everdoer.com has no login, and demo_sessions / demo_session_events carry no
// client policy or grant at all (token_hash is a credential), so only the service role can
// touch them.
//   • The tenant is never taken from a request: every session belongs to Everdoer's own
//     company (EVERDOER_CALLBACK_COMPANY_ID), whose organization is read from the companies
//     table.
//   • A visitor reaches a session only with its id AND the token their browser was given when
//     it opened (stored as sha256, compared in constant time). Every read after that is pinned
//     to that session id and the session row's own organization.
//   • Server-side producers append by a session id the server resolved itself.
// Listed in docs/EVERDOER_RUNBOOK.md → "Service-role (sanctioned) surfaces".
// ─────────────────────────────────────────────────────────────────────────────
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import type { Json } from "@/server/db/database.types";
import type { AdminClient } from "@/server/services/done-for-you/purchases";
import { everdoerCallbackCompanyId } from "@/server/services/sales-calls/everdoer-callback";
import { createSupabaseAdminClient } from "@/server/supabase/admin";

import { DEMO_SESSION_MAX_EVENTS, demoSessionRetentionDays, demoSessionTtlMs } from "./config";
import { DEMO_REASON_RE, DEMO_SLUG_RE, parseDemoEventInput, type DemoProducerEventType, type DemoStreamEvent } from "./events";
import { wakeDemoSession } from "./live";

type Env = Record<string, string | undefined>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isDemoSessionId(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

// ── Tokens ───────────────────────────────────────────────────────────────────

/** "evds_" + 32 random bytes (base64url). The browser keeps it; we keep only its sha256. */
export const DEMO_TOKEN_RE = /^evds_[A-Za-z0-9_-]{43}$/;

export function mintDemoToken(): string {
  return `evds_${randomBytes(32).toString("base64url")}`;
}

export function hashDemoToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

function sameHash(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

// ── Whose sessions these are ─────────────────────────────────────────────────

export interface DemoOwner {
  organizationId: string;
  companyId: string;
}

const OWNER_CACHE_MS = 5 * 60_000;
let ownerCache: { owner: DemoOwner; atMs: number } | null = null;

/** Tests only. */
export function resetDemoOwnerCacheForTests(): void {
  ownerCache = null;
}

/**
 * Everdoer's own company and its organization, or null when EVERDOER_CALLBACK_COMPANY_ID is
 * unset or names no company. Remembered for five minutes (it never changes in practice).
 */
export async function resolveDemoOwner(admin: AdminClient, env: Env = process.env, nowMs: number = Date.now()): Promise<DemoOwner | null> {
  const companyId = everdoerCallbackCompanyId(env);
  if (!companyId) return null;
  if (ownerCache && ownerCache.owner.companyId === companyId && nowMs - ownerCache.atMs < OWNER_CACHE_MS) return ownerCache.owner;

  const { data, error } = await admin.from("companies").select("id, organization_id").eq("id", companyId).maybeSingle();
  if (error) throw new Error(`demo owner lookup failed: ${error.message}`);
  if (!data) return null;
  const owner: DemoOwner = { organizationId: data.organization_id, companyId: data.id };
  ownerCache = { owner, atMs: nowMs };
  return owner;
}

// ── Sessions ─────────────────────────────────────────────────────────────────

export interface StoreDeps {
  admin?: AdminClient;
  env?: Env;
  now?: () => number;
}

export interface CreatedDemoSession {
  id: string;
  /** Shown to the browser once, here. Not recoverable afterwards. */
  token: string;
  expiresAt: string;
}

/**
 * Open a session for a visitor: one row plus its first event ('session.started'), in one
 * transaction (open_demo_session). Returns null when no Everdoer company is configured.
 * `source` is a short page label; anything that isn't one is dropped, never stored.
 */
export async function createDemoSession(input: { source?: string | null } = {}, deps: StoreDeps = {}): Promise<CreatedDemoSession | null> {
  const admin = deps.admin ?? createSupabaseAdminClient();
  const env = deps.env ?? process.env;
  const nowMs = (deps.now ?? Date.now)();
  const owner = await resolveDemoOwner(admin, env, nowMs);
  if (!owner) return null;

  const token = mintDemoToken();
  const expiresAt = new Date(nowMs + demoSessionTtlMs(env)).toISOString();
  const source = typeof input.source === "string" && DEMO_SLUG_RE.test(input.source) ? input.source : null;
  const { data, error } = await admin.rpc("open_demo_session", {
    p_organization_id: owner.organizationId,
    p_company_id: owner.companyId,
    p_token_hash: hashDemoToken(token),
    p_expires_at: expiresAt,
    ...(source ? { p_source: source } : {}),
  });
  if (error) throw new Error(`open_demo_session failed: ${error.message}`);
  if (!isDemoSessionId(data)) throw new Error("open_demo_session returned no session id");
  return { id: data, token, expiresAt };
}

export interface DemoSession {
  id: string;
  organizationId: string;
  companyId: string;
  status: "open" | "ended";
  expiresAtMs: number;
  lastEventSeq: number;
}

/**
 * The session a browser is allowed to read: found by its id, and only if the token matches. A
 * wrong token and an unknown id look the same to the caller (null) so neither can be probed.
 */
export async function findDemoSession(sessionId: string, token: string, deps: StoreDeps = {}): Promise<DemoSession | null> {
  if (!isDemoSessionId(sessionId) || !DEMO_TOKEN_RE.test(token)) return null;
  const admin = deps.admin ?? createSupabaseAdminClient();
  const { data, error } = await admin
    .from("demo_sessions")
    .select("id, organization_id, company_id, token_hash, status, expires_at, last_event_seq")
    .eq("id", sessionId)
    .maybeSingle();
  if (error) throw new Error(`demo session lookup failed: ${error.message}`);
  if (!data || !sameHash(data.token_hash, hashDemoToken(token))) return null;
  return {
    id: data.id,
    organizationId: data.organization_id,
    companyId: data.company_id,
    status: data.status === "ended" ? "ended" : "open",
    expiresAtMs: Date.parse(data.expires_at),
    lastEventSeq: data.last_event_seq,
  };
}

/** Whether a session is still open and when it runs out, re-read from the database. Null = gone. */
export async function readDemoSessionState(
  session: Pick<DemoSession, "id" | "organizationId">,
  deps: StoreDeps = {},
): Promise<{ status: "open" | "ended"; expiresAtMs: number } | null> {
  const admin = deps.admin ?? createSupabaseAdminClient();
  const { data, error } = await admin
    .from("demo_sessions")
    .select("status, expires_at")
    .eq("id", session.id)
    .eq("organization_id", session.organizationId)
    .maybeSingle();
  if (error) throw new Error(`demo session state lookup failed: ${error.message}`);
  if (!data) return null;
  return { status: data.status === "ended" ? "ended" : "open", expiresAtMs: Date.parse(data.expires_at) };
}

// ── Events ───────────────────────────────────────────────────────────────────

function payloadObject(value: Json): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : {};
}

/** Postgres writes "2026-12-10T15:00:00.123456+00:00"; the page gets plain ISO ("…T15:00:00.123Z"). */
function isoTime(value: string): string {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? value : new Date(ms).toISOString();
}

/** A session's events after number `afterSeq`, oldest first, at most `limit`. */
export async function listDemoEventsAfter(
  session: Pick<DemoSession, "id" | "organizationId">,
  afterSeq: number,
  limit: number,
  deps: StoreDeps = {},
): Promise<DemoStreamEvent[]> {
  const admin = deps.admin ?? createSupabaseAdminClient();
  const { data, error } = await admin
    .from("demo_session_events")
    .select("seq, type, payload, created_at")
    .eq("session_id", session.id)
    .eq("organization_id", session.organizationId)
    .gt("seq", afterSeq)
    .order("seq", { ascending: true })
    .limit(limit);
  if (error) throw new Error(`demo events lookup failed: ${error.message}`);
  return (data ?? []).map((row) => ({ seq: row.seq, type: row.type, at: isoTime(row.created_at), data: payloadObject(row.payload) }));
}

export type AppendDemoEventResult =
  | { ok: true; seq: number }
  | { ok: false; reason: "unknown_type" | "invalid_payload" | "too_large" | "closed"; detail?: string };

/**
 * Append one event to a session the SERVER resolved (never an id straight from a visitor).
 * The event is checked against the catalogue first; "closed" means the database wrote nothing
 * because the session is unknown, ended, out of time or full. On success this instance's
 * streams for the session are nudged, so the visitor sees the event at once.
 */
export async function appendDemoEvent(sessionId: string, type: DemoProducerEventType, payload: unknown, deps: StoreDeps = {}): Promise<AppendDemoEventResult> {
  const parsed = parseDemoEventInput(type, payload);
  if (parsed.ok === false) return parsed;
  if (!isDemoSessionId(sessionId)) return { ok: false, reason: "closed" };

  const admin = deps.admin ?? createSupabaseAdminClient();
  const { data, error } = await admin.rpc("append_demo_session_event", {
    p_session_id: sessionId,
    p_type: parsed.type,
    // parseDemoEventInput returned a plain JSON object (the catalogue's schemas hold only JSON types).
    p_payload: parsed.payload as Json,
    p_max_events: DEMO_SESSION_MAX_EVENTS,
  });
  if (error) throw new Error(`append_demo_session_event failed: ${error.message}`);
  if (typeof data !== "number") return { ok: false, reason: "closed" };
  wakeDemoSession(sessionId);
  return { ok: true, seq: data };
}

/**
 * End a session: its status and its last event ('session.ended') are written together. Returns
 * the event's number, or null when the session is unknown or was already ended.
 */
export async function endDemoSession(sessionId: string, reason: string = "ended", deps: StoreDeps = {}): Promise<number | null> {
  if (!isDemoSessionId(sessionId)) return null;
  const admin = deps.admin ?? createSupabaseAdminClient();
  const { data, error } = await admin.rpc("end_demo_session", {
    p_session_id: sessionId,
    p_reason: DEMO_REASON_RE.test(reason) ? reason : "ended",
  });
  if (error) throw new Error(`end_demo_session failed: ${error.message}`);
  if (typeof data !== "number") return null;
  wakeDemoSession(sessionId);
  return data;
}

// ── The call a session asked for (docs/live-demo.md → "The call") ─────────────────────────────

/**
 * Remember which queued call a session asked for. The caller has already checked the session's
 * token and that the call is the session's company's. Only an open session with no call yet is
 * linked (a second call from the same page gets no link: one call, one session). True = linked.
 */
export async function linkDemoSessionToCall(session: Pick<DemoSession, "id" | "organizationId" | "companyId">, salesCallId: string, deps: StoreDeps = {}): Promise<boolean> {
  if (!isDemoSessionId(session.id) || !isDemoSessionId(salesCallId)) return false;
  const admin = deps.admin ?? createSupabaseAdminClient();
  const { data, error } = await admin
    .from("demo_sessions")
    .update({ sales_call_id: salesCallId })
    .eq("id", session.id)
    .eq("organization_id", session.organizationId)
    .eq("company_id", session.companyId)
    .eq("status", "open")
    .is("sales_call_id", null)
    .select("id");
  if (error) throw new Error(`demo session link failed: ${error.message}`);
  return (data ?? []).length === 1;
}

/** The open session that asked for this call, or null. Found by the call, never by an argument a caller or a model supplied. */
export async function findDemoSessionForCall(salesCallId: string, deps: StoreDeps = {}): Promise<string | null> {
  return (await findDemoSessionScopeForCall(salesCallId, deps))?.id ?? null;
}

/** The same, with the session's organization (for reads that are pinned to it). */
export async function findDemoSessionScopeForCall(salesCallId: string, deps: StoreDeps = {}): Promise<Pick<DemoSession, "id" | "organizationId"> | null> {
  if (!isDemoSessionId(salesCallId)) return null;
  const admin = deps.admin ?? createSupabaseAdminClient();
  const { data, error } = await admin.from("demo_sessions").select("id, organization_id").eq("sales_call_id", salesCallId).eq("status", "open").maybeSingle();
  if (error) throw new Error(`demo session by call lookup failed: ${error.message}`);
  return data ? { id: data.id, organizationId: data.organization_id } : null;
}

/**
 * How many times a section has been shown in this session, and when the last one was. For the
 * voice agent's pacing (screen.ts): the page is never moved twice in a few seconds.
 */
export async function screenCueStats(session: Pick<DemoSession, "id" | "organizationId">, deps: StoreDeps = {}): Promise<{ count: number; lastAtMs: number | null }> {
  const admin = deps.admin ?? createSupabaseAdminClient();
  const { data, error } = await admin
    .from("demo_session_events")
    .select("created_at")
    .eq("session_id", session.id)
    .eq("organization_id", session.organizationId)
    .eq("type", "screen.show")
    .order("seq", { ascending: false })
    .limit(SCREEN_CUE_SCAN);
  if (error) throw new Error(`demo screen cue lookup failed: ${error.message}`);
  const rows = data ?? [];
  const last = rows.length ? Date.parse(String(rows[0].created_at)) : Number.NaN;
  return { count: rows.length, lastAtMs: Number.isNaN(last) ? null : last };
}
/** Enough rows to know a call has reached its limit of cues; never the whole log. */
const SCREEN_CUE_SCAN = 50;

// ── Retention ────────────────────────────────────────────────────────────────

/**
 * Delete sessions that expired more than the retention window ago (their events go with them).
 * A bounded batch per call; `dryRun` only counts. Never throws; returns how many.
 */
export async function purgeDemoSessions(
  admin: AdminClient,
  nowMs: number,
  options: { env?: Env; batch?: number; dryRun?: boolean } = {},
): Promise<number> {
  try {
    const cutoff = new Date(nowMs - demoSessionRetentionDays(options.env ?? process.env) * 86_400_000).toISOString();
    const { data: old, error } = await admin.from("demo_sessions").select("id").lt("expires_at", cutoff).limit(options.batch ?? 200);
    if (error) throw error;
    const ids = (old ?? []).map((row) => row.id);
    if (ids.length === 0 || options.dryRun) return ids.length;
    const { error: deleteError } = await admin.from("demo_sessions").delete().in("id", ids).lt("expires_at", cutoff);
    if (deleteError) throw deleteError;
    return ids.length;
  } catch (err) {
    console.error("[demo-sessions] purge failed:", err instanceof Error ? err.message : err);
    return 0;
  }
}
