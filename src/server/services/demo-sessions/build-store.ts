// ─────────────────────────────────────────────────────────────────────────────
// SANCTIONED EXCEPTION (service role): preview builds (docs/live-demo.md, "Preview builds").
// demo_builds, like the sessions it hangs off, carries no client policy or grant (the drafted
// prompt and the error detail are ours), so only the service role can touch it.
//   • A build always belongs to a session the caller already holds (found by id AND token,
//     store.ts → findDemoSession, or opened by the operator job): every write here takes that
//     session's own id and organization, never a tenant from a request.
//   • Reads that span sessions are counts (the daily cap) and the reuse lookup, which returns a
//     card: public facts of a website, already shown to whoever built it.
// Listed in docs/EVERDOER_RUNBOOK.md → "Service-role (sanctioned) surfaces".
// ─────────────────────────────────────────────────────────────────────────────
import type { Json } from "@/server/db/database.types";
import type { AdminClient } from "@/server/services/done-for-you/purchases";
import { createSupabaseAdminClient } from "@/server/supabase/admin";

import { clip, cutWhole, parseStoredCard, type AgentCard } from "./card";
import { parseStoredPractice, type PracticeOutcome } from "./practice";
import { DEMO_BUILD_STALE_QUEUED_MS, DEMO_BUILD_STALE_RUNNING_MS } from "./config";
import { appendDemoEvent, type DemoSession } from "./store";
import { addressKey } from "./website";

export type BuildSession = Pick<DemoSession, "id" | "organizationId">;

export interface BuildStoreDeps {
  admin?: AdminClient;
}

function client(deps: BuildStoreDeps): AdminClient {
  return deps.admin ?? createSupabaseAdminClient();
}

/**
 * Builds started since `sinceIso` that read a website (everyone's): what the daily cap counts.
 * A build that only showed a recent card again cost nothing and isn't counted. Throws on a
 * database error: the caller fails closed.
 */
export async function countBuildsSince(sinceIso: string, deps: BuildStoreDeps = {}): Promise<number> {
  const { count, error } = await client(deps)
    .from("demo_builds")
    .select("id", { count: "exact", head: true })
    .gte("created_at", sinceIso)
    .is("reused_from", null);
  if (error) throw new Error(`demo build count failed: ${error.message}`);
  return count ?? 0;
}

/** How many builds this session has started. Throws on a database error. */
export async function countSessionBuilds(session: BuildSession, deps: BuildStoreDeps = {}): Promise<number> {
  const { count, error } = await client(deps)
    .from("demo_builds")
    .select("id", { count: "exact", head: true })
    .eq("session_id", session.id)
    .eq("organization_id", session.organizationId);
  if (error) throw new Error(`demo build count failed: ${error.message}`);
  return count ?? 0;
}

/**
 * A finished build of the same address since `sinceIso` (one that really read the site, not a
 * repeat of a repeat), the newest, with a card this code can read. Null when there is none.
 * "The same address" is the host AND the path (addressKey): one host can hold many businesses.
 */
export async function findReusableBuild(
  site: { siteKey: string; website: string },
  sinceIso: string,
  deps: BuildStoreDeps & { withTests?: boolean } = {},
): Promise<{ id: string; card: AgentCard; tests: PracticeOutcome | null } | null> {
  // The practice chats' column is read only when they are switched on, so this works before its migration is run.
  const table = client(deps).from("demo_builds");
  const { data, error } = await (deps.withTests ? table.select("id, card, website, tests") : table.select("id, card, website"))
    .eq("site_key", site.siteKey)
    .eq("status", "done")
    .is("reused_from", null)
    .gte("finished_at", sinceIso)
    .order("finished_at", { ascending: false })
    .limit(REUSE_CANDIDATES);
  if (error) throw new Error(`demo build reuse lookup failed: ${error.message}`);
  const wanted = addressKey(site.website);
  const rows: Array<{ id: string; card: Json | null; website: string; tests?: Json | null }> = data ?? [];
  for (const row of rows) {
    if (!sameAddress(row.website, wanted)) continue;
    const card = parseStoredCard(row.card);
    if (card) return { id: row.id, card, tests: deps.withTests ? parseStoredPractice(row.tests) : null };
  }
  return null;
}

/**
 * Keep a finished build's practice chats with it (shown again when the same site is built again
 * within a few minutes, and what the purchase flow will read). Only a build that is done.
 */
export async function storeBuildTests(buildId: string, tests: PracticeOutcome, deps: BuildStoreDeps = {}): Promise<boolean> {
  const { data, error } = await client(deps).from("demo_builds").update({ tests: tests as Json }).eq("id", buildId).eq("status", "done").select("id");
  if (error) throw new Error(`demo build tests could not be stored: ${error.message}`);
  return (data ?? []).length > 0;
}

/**
 * Has this session started another build since this one? A build's practice chats run after it
 * is done, when the session is free to build again; once it has, the older build's chats must
 * stop writing to the page, which is now showing the newer one.
 */
export async function buildSuperseded(session: BuildSession, buildId: string, deps: BuildStoreDeps = {}): Promise<boolean> {
  const { data, error } = await client(deps)
    .from("demo_builds")
    .select("id")
    .eq("session_id", session.id)
    .eq("organization_id", session.organizationId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1);
  if (error) throw new Error(`demo build lookup failed: ${error.message}`);
  const newest = (data ?? [])[0]?.id;
  return typeof newest === "string" && newest !== buildId;
}

/** Recent builds of one host looked through for the same address. */
const REUSE_CANDIDATES = 20;

function sameAddress(website: string, wanted: string): boolean {
  try {
    return addressKey(website) === wanted;
  } catch {
    return false;
  }
}

/**
 * The newest preview of a session, for the voice agent on the visitor's own call (screen.ts):
 * where it has got to and, when it is done, its card. A build that showed a recent card again
 * reads that card from the build it repeated. Null when the session has built nothing.
 */
export async function latestSessionBuild(session: BuildSession, deps: BuildStoreDeps = {}): Promise<{ status: "building" | "failed" } | { status: "done"; card: AgentCard } | null> {
  const { data, error } = await client(deps)
    .from("demo_builds")
    .select("status, card, reused_from")
    .eq("session_id", session.id)
    .eq("organization_id", session.organizationId)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`demo build lookup failed: ${error.message}`);
  const row = (data ?? [])[0];
  if (!row) return null;
  if (row.status === "queued" || row.status === "running") return { status: "building" };
  if (row.status !== "done") return { status: "failed" };
  let card = parseStoredCard(row.card);
  if (!card && row.reused_from) {
    const original = await client(deps).from("demo_builds").select("card").eq("id", row.reused_from).eq("organization_id", session.organizationId).maybeSingle();
    if (original.error) throw new Error(`demo build lookup failed: ${original.error.message}`);
    card = parseStoredCard(original.data?.card);
  }
  // A card this code can no longer read is as good as no preview.
  return card ? { status: "done", card } : { status: "failed" };
}

/**
 * Queue a build for a session. "active" when the session already has one queued or running:
 * the database's one-at-a-time index decides, so two requests at the same moment can't both win.
 * `reusedFrom` marks a build that will show a recent card of the same website again
 * (findReusableBuild) instead of reading the site.
 */
export async function insertBuild(
  session: BuildSession,
  input: { website: string; siteKey: string; reusedFrom?: string | null },
  deps: BuildStoreDeps = {},
): Promise<{ id: string } | "active"> {
  const { data, error } = await client(deps)
    .from("demo_builds")
    .insert({
      organization_id: session.organizationId,
      session_id: session.id,
      website: input.website,
      site_key: input.siteKey,
      ...(input.reusedFrom ? { reused_from: input.reusedFrom } : {}),
    })
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505") return "active";
    throw new Error(`demo build insert failed: ${error.message}`);
  }
  return { id: data.id };
}

/** queued → running. False when someone else got there first (or it was already swept). */
export async function claimBuild(buildId: string, nowIso: string, deps: BuildStoreDeps = {}): Promise<boolean> {
  const { data, error } = await client(deps).from("demo_builds").update({ status: "running", started_at: nowIso }).eq("id", buildId).eq("status", "queued").select("id");
  if (error) throw new Error(`demo build claim failed: ${error.message}`);
  return (data ?? []).length > 0;
}

/** What the prompt column holds (the database refuses more). */
const PROMPT_MAX = 30_000;

export interface BuildOutcome {
  card: AgentCard;
  prompt: string;
  inputTokens: number;
  outputTokens: number;
}

/** running → done, with the card and the prompt. False when the build was failed in the meantime (timed out, swept). */
export async function finishBuild(buildId: string, outcome: BuildOutcome, nowIso: string, deps: BuildStoreDeps = {}): Promise<boolean> {
  const { data, error } = await client(deps)
    .from("demo_builds")
    .update({
      status: "done",
      // The card is plain JSON (agentCardSchema holds only JSON types).
      card: outcome.card as Json,
      prompt: cutWhole(outcome.prompt, PROMPT_MAX),
      pages: outcome.card.pages.length,
      services: outcome.card.services.length,
      priced: outcome.card.services.filter((service) => service.price !== null).length,
      input_tokens: outcome.inputTokens,
      output_tokens: outcome.outputTokens,
      finished_at: nowIso,
    })
    .eq("id", buildId)
    .eq("status", "running")
    .select("id");
  if (error) throw new Error(`demo build finish failed: ${error.message}`);
  return (data ?? []).length > 0;
}

/**
 * queued | running → failed, with the short code and the technical detail. False when it was no
 * longer open (already done or failed): the caller then writes nothing more.
 */
export async function failBuild(
  buildId: string,
  input: { failure: string; error?: string | null; inputTokens?: number; outputTokens?: number },
  nowIso: string,
  deps: BuildStoreDeps = {},
): Promise<boolean> {
  const { data, error } = await client(deps)
    .from("demo_builds")
    .update({
      status: "failed",
      failure: input.failure,
      // One clean line: an error's text can hold anything (a NUL would refuse the whole update).
      error: input.error ? clip(input.error, 500) || null : null,
      finished_at: nowIso,
      ...(input.inputTokens !== undefined ? { input_tokens: input.inputTokens } : {}),
      ...(input.outputTokens !== undefined ? { output_tokens: input.outputTokens } : {}),
    })
    .eq("id", buildId)
    .in("status", ["queued", "running"])
    .select("id");
  if (error) throw new Error(`demo build fail-mark failed: ${error.message}`);
  return (data ?? []).length > 0;
}

/** The sentence a visitor sees when a build was cut off (a deploy mid-build, a crash). */
export const INTERRUPTED_REASON = "Something interrupted the preview. Try again.";

/** Logged once per process when the table isn't there yet (code deployed before its migration). */
let warnedNoTable = false;

/** Tests only. */
export function resetSweepWarningForTests(): void {
  warnedNoTable = false;
}

function isMissingTable(err: unknown): boolean {
  const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
  return code === "42P01" || code === "PGRST205";
}

/**
 * Fail builds that have sat in `running` or `queued` too long (the web instance that held them
 * restarted), and tell each session so its page stops waiting. A bounded batch; never throws;
 * returns how many it failed.
 */
export async function sweepStuckDemoBuilds(admin: AdminClient, nowMs: number, options: { batch?: number } = {}): Promise<number> {
  try {
    const nowIso = new Date(nowMs).toISOString();
    const runningBefore = new Date(nowMs - DEMO_BUILD_STALE_RUNNING_MS).toISOString();
    const queuedBefore = new Date(nowMs - DEMO_BUILD_STALE_QUEUED_MS).toISOString();
    const batch = options.batch ?? 50;
    const [running, queued] = await Promise.all([
      admin.from("demo_builds").select("id, session_id").eq("status", "running").lt("started_at", runningBefore).limit(batch),
      admin.from("demo_builds").select("id, session_id").eq("status", "queued").lt("created_at", queuedBefore).limit(batch),
    ]);
    if (running.error) throw running.error;
    if (queued.error) throw queued.error;

    let failed = 0;
    for (const row of [...(running.data ?? []), ...(queued.data ?? [])]) {
      // Only the first to mark it writes the event (a finishing runner may beat us to it).
      if (!(await failBuild(row.id, { failure: "interrupted", error: "swept: no progress" }, nowIso, { admin }))) continue;
      failed += 1;
      try {
        await appendDemoEvent(row.session_id, "build.failed", { code: "interrupted", reason: INTERRUPTED_REASON }, { admin });
      } catch (err) {
        console.error("[demo-builds] sweep could not tell the session:", err instanceof Error ? err.message : err);
      }
    }
    return failed;
  } catch (err) {
    if (isMissingTable(err)) {
      if (!warnedNoTable) console.warn("[demo-builds] demo_builds isn't in the database yet (run 20261211100000_demo_builds.sql); the sweep is idle until it is.");
      warnedNoTable = true;
      return 0;
    }
    console.error("[demo-builds] sweep failed:", err instanceof Error ? err.message : err);
    return 0;
  }
}
