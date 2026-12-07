/**
 * Reviewing every real AI call (docs/call-reviews.md).
 *
 *   - scheduleCallReviews (scheduler, every tick; works at most every 2 minutes): finds finished
 *     AI calls (retell_calls analyzed in the last 3 days, 15 s or longer, not the owner's own test
 *     calls) without a review, claims each with a 'pending' row (one per call), has Claude grade it
 *     (ai/call-reviewer.ts) against the business's facts, and saves the score, verdict, issues
 *     and fix. A business can turn it off (companies.ai_settings.callReviews = false).
 *   - sendWeeklyCallReviewTexts (scheduler, Monday 8–11 am in the business's time zone): one text
 *     to the owner when calls needed a look that week; the calls are marked so it's sent once.
 *   - listCallReviews / dismissCallReview / callReviewTranscript: what Your AI shows.
 */
import type { Json, Tables } from "@/server/db/database.types";
import { parsePersona, voiceName } from "@/server/agent/profile";
import { CallReviewUnavailableError, reviewCall, type CallForReview, type CallReview } from "@/server/ai/call-reviewer";
import type { AdminClient } from "@/server/services/front-desk/contracts";
import { normalizePhoneLast10 } from "@/server/services/lead-intake/matching";
import { DEFAULT_TIMEZONE, sendOwnerSms } from "@/server/services/owner-channel/common";
import { loadBusinessFacts, type BusinessFacts } from "@/server/services/sms-agent/facts";
import { recordAiUsageSafe } from "@/server/services/usage";
import { runTranscript } from "@/server/services/voice/evals/run";

type ReviewRow = Tables<"call_reviews">;
type Scope = { organizationId: string; companyId: string };

export const REVIEW_LOOKBACK_MS = 3 * 86_400_000;
export const MIN_CALL_MS = 15_000;
export const REVIEWS_PER_TICK = 3;
export const REVIEWS_PER_COMPANY_PER_DAY = 60;
const SWEEP_EVERY_MS = 2 * 60_000;
const RETRIED_PREFIX = "Retried: ";
const TRANSCRIPT_LINES = 160;
const SEVERE = new Set(["made_up", "wrong_info", "privacy"]);

export type Verdict = "good" | "needs_attention" | "bad";

/** bad: score 1–2 or a made-up / wrong / privacy issue; needs_attention: any other issue or a 3; else good. PURE. */
export function verdictFor(review: Pick<CallReview, "score" | "issues">): Verdict {
  if (review.score <= 2 || review.issues.some((i) => SEVERE.has(i.kind))) return "bad";
  if (review.issues.length > 0 || review.score === 3) return "needs_attention";
  return "good";
}

/** What the business has told the AI, as the reviewer reads it. PURE. */
export function businessFactsText(facts: Pick<BusinessFacts, "businessName" | "ownerFirstName" | "hoursText" | "serviceArea" | "businessAddress" | "priceList" | "cancellationPolicy" | "quoteTerms">): string {
  const lines: string[] = [];
  if (facts.ownerFirstName) lines.push(`Owner: ${facts.ownerFirstName}`);
  if (facts.hoursText) lines.push(`Hours: ${facts.hoursText}`);
  if (facts.serviceArea) lines.push(`Service area: ${facts.serviceArea}`);
  if (facts.businessAddress) lines.push(`Address: ${facts.businessAddress}`);
  const prices = facts.priceList.filter((p) => p.label).map((p) => `- ${p.label}${p.priceText ? `: ${p.priceText}` : ""}`);
  if (prices.length) lines.push("Services and prices:", ...prices.slice(0, 40));
  if (facts.cancellationPolicy) lines.push(`Cancellation policy: ${facts.cancellationPolicy}`);
  if (facts.quoteTerms) lines.push(`Quote terms: ${facts.quoteTerms}`);
  return lines.join("\n").slice(0, 5_000);
}

interface CallRow {
  call_id: string;
  organization_id: string;
  company_id: string | null;
  contact_id: string | null;
  direction: string | null;
  duration_ms: number | null;
  caller_phone_last10: string | null;
  start_timestamp: string | null;
  created_at: string;
  transcript: string | null;
  raw_payload: Json | null;
}

/** The call turn by turn, with the tool calls: Retell's transcript_with_tool_calls, else the plain transcript. PURE. */
export function transcriptForReview(call: Pick<CallRow, "raw_payload" | "transcript">): string[] {
  const payload = call.raw_payload && typeof call.raw_payload === "object" ? (call.raw_payload as Record<string, unknown>) : {};
  const inner = payload.call && typeof payload.call === "object" ? (payload.call as Record<string, unknown>) : payload;
  const withTools = inner.transcript_with_tool_calls ?? inner.transcript_object;
  const lines = runTranscript(withTools ? { turns: withTools } : null, TRANSCRIPT_LINES);
  if (lines.length) return lines;
  return (call.transcript ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, TRANSCRIPT_LINES);
}

export interface CallReviewDeps {
  review: (call: CallForReview) => Promise<{ review: CallReview; usage: { responseId: string; model: string; usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number } } }>;
  loadFacts: (admin: AdminClient, companyId: string) => Promise<BusinessFacts>;
}

const defaultDeps: CallReviewDeps = { review: (call) => reviewCall(call), loadFacts: loadBusinessFacts };

let lastSweepMs = 0;

/** For tests: let the next sweep run right away. */
export function resetCallReviewClock(): void {
  lastSweepMs = 0;
}

/** Review a few finished calls (scheduler). Never throws. */
export async function scheduleCallReviews(admin: AdminClient, nowMs: number = Date.now(), options: { force?: boolean; deps?: Partial<CallReviewDeps> } = {}): Promise<{ reviewed: number }> {
  if (!options.force && nowMs - lastSweepMs < SWEEP_EVERY_MS) return { reviewed: 0 };
  lastSweepMs = nowMs;
  const deps = { ...defaultDeps, ...options.deps };
  let reviewed = 0;
  try {
    const { data } = await admin
      .from("retell_calls")
      .select("call_id, organization_id, company_id, contact_id, direction, duration_ms, caller_phone_last10, start_timestamp, created_at, transcript, raw_payload")
      .eq("event", "call_analyzed")
      .gte("created_at", new Date(nowMs - REVIEW_LOOKBACK_MS).toISOString())
      .order("created_at", { ascending: false })
      .limit(80);
    const calls = ((data ?? []) as CallRow[]).filter((c) => c.company_id && (c.duration_ms ?? 0) >= MIN_CALL_MS);
    if (calls.length === 0) return { reviewed: 0 };
    const { data: done } = await admin.from("call_reviews").select("id, call_id, status, error").in("call_id", calls.map((c) => c.call_id));
    const seen = new Set<string>();
    // A failed review gets one more try (a bad deploy or an API hiccup shouldn't lose the call).
    const retryable = new Map<string, string>();
    for (const row of (done ?? []) as Array<{ id: string; call_id: string; status: string; error: string | null }>) {
      if (row.status === "failed" && !(row.error ?? "").startsWith(RETRIED_PREFIX)) retryable.set(row.call_id, row.id);
      else seen.add(row.call_id);
    }
    const companies = new Map<string, { name: string; owner10: string | null; off: boolean } | null>();
    for (const call of calls) {
      if (reviewed >= REVIEWS_PER_TICK) break;
      if (seen.has(call.call_id)) continue;
      const companyId = call.company_id as string;
      if (!companies.has(companyId)) {
        const { data: c } = await admin.from("companies").select("name, owner_phone_e164, ai_settings").eq("organization_id", call.organization_id).eq("id", companyId).maybeSingle();
        const row = c as { name: string; owner_phone_e164: string | null; ai_settings: Json | null } | null;
        const settings = row?.ai_settings && typeof row.ai_settings === "object" ? (row.ai_settings as Record<string, unknown>) : {};
        companies.set(companyId, row ? { name: row.name, owner10: normalizePhoneLast10(row.owner_phone_e164), off: settings.callReviews === false } : null);
      }
      const company = companies.get(companyId);
      if (!company || company.off) continue;
      // The owner's own test calls aren't reviewed.
      if (company.owner10 && call.caller_phone_last10 === company.owner10) continue;
      const since = new Date(nowMs - 86_400_000).toISOString();
      const { count } = await admin.from("call_reviews").select("id", { count: "exact", head: true }).eq("company_id", companyId).gte("created_at", since);
      if ((count ?? 0) >= REVIEWS_PER_COMPANY_PER_DAY) continue;

      // Claim it: one review per call, even with two workers.
      const retryId = retryable.get(call.call_id);
      const { data: claimed, error: claimError } = retryId
        ? await admin.from("call_reviews").update({ status: "pending", error: null }).eq("id", retryId).eq("status", "failed").select("id").maybeSingle()
        : await admin
            .from("call_reviews")
            .insert({
          organization_id: call.organization_id,
          company_id: companyId,
          call_id: call.call_id,
          direction: call.direction === "outbound" ? "outbound" : "inbound",
          contact_id: call.contact_id,
          caller_phone_last10: call.caller_phone_last10,
          call_started_at: call.start_timestamp ?? call.created_at,
          status: "pending",
          issues: [],
        })
        .select("id")
        .single();
      if (claimError || !claimed) continue;
      const id = (claimed as { id: string }).id;
      const transcript = transcriptForReview(call);
      if (transcript.length < 2) {
        await admin.from("call_reviews").update({ status: "skipped", error: "No transcript to review." }).eq("id", id);
        continue;
      }
      try {
        const facts = await deps.loadFacts(admin, companyId);
        const { review, usage } = await deps.review({ businessName: company.name, direction: call.direction === "outbound" ? "outbound" : "inbound", transcript, businessFacts: businessFactsText(facts) });
        await recordAiUsageSafe({ organizationId: call.organization_id, companyId, ...usage });
        await admin
          .from("call_reviews")
          .update({
            status: "done",
            score: review.score,
            verdict: verdictFor(review),
            outcome: review.outcome,
            summary: review.summary.slice(0, 400),
            issues: review.issues as unknown as Json,
            fix: review.fix?.slice(0, 400) ?? null,
            model: usage.model.slice(0, 80),
            reviewed_at: new Date(nowMs).toISOString(),
          })
          .eq("id", id);
        reviewed += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await admin.from("call_reviews").update({ status: "failed", error: `${retryId ? RETRIED_PREFIX : ""}${message}`.slice(0, 300) }).eq("id", id);
        if (err instanceof CallReviewUnavailableError) break;
      }
    }
  } catch (err) {
    console.error("[call-reviews] sweep failed:", err instanceof Error ? err.message : err);
  }
  return { reviewed };
}

// ── What Your AI shows ───────────────────────────────────────────────────────

export interface FlaggedCall {
  id: string;
  callId: string;
  when: string;
  caller: string;
  contactId: string | null;
  score: number;
  verdict: "needs_attention" | "bad";
  outcome: string | null;
  summary: string | null;
  issues: Array<{ kind: string; what: string; quote: string | null }>;
  fix: string | null;
}

export interface CallReviewsView {
  /** The last 7 days. */
  week: { reviewed: number; average: number | null; flagged: number };
  /** Calls that need a look (last 30 days, not marked reviewed), newest first. */
  flagged: FlaggedCall[];
}

function pretty(last10: string | null): string {
  return last10 ? `(${last10.slice(0, 3)}) ${last10.slice(3, 6)}-${last10.slice(6)}` : "Private number";
}

function issuesOf(raw: Json): FlaggedCall["issues"] {
  return Array.isArray(raw)
    ? (raw as Array<Record<string, unknown>>).filter((i) => i && typeof i.what === "string").map((i) => ({ kind: String(i.kind ?? "other"), what: String(i.what), quote: typeof i.quote === "string" ? i.quote : null }))
    : [];
}

export async function listCallReviews(admin: AdminClient, scope: Scope, nowMs: number = Date.now()): Promise<CallReviewsView> {
  const { data, error } = await admin
    .from("call_reviews")
    .select("*")
    .eq("organization_id", scope.organizationId)
    .eq("company_id", scope.companyId)
    .eq("status", "done")
    .gte("created_at", new Date(nowMs - 30 * 86_400_000).toISOString())
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw error;
  const rows = (data ?? []) as ReviewRow[];
  const week = rows.filter((r) => Date.parse(r.created_at) >= nowMs - 7 * 86_400_000);
  const scores = week.map((r) => r.score).filter((s): s is number => typeof s === "number");
  const flaggedRows = rows.filter((r) => (r.verdict === "needs_attention" || r.verdict === "bad") && !r.dismissed_at).slice(0, 25);
  const contactIds = [...new Set(flaggedRows.map((r) => r.contact_id).filter((id): id is string => Boolean(id)))];
  const names = new Map<string, string>();
  if (contactIds.length) {
    const { data: contacts } = await admin.from("contacts").select("id, first_name, last_name").eq("organization_id", scope.organizationId).in("id", contactIds);
    for (const c of (contacts ?? []) as Array<{ id: string; first_name: string | null; last_name: string | null }>) {
      const name = [c.first_name, c.last_name].filter(Boolean).join(" ").trim();
      if (name && name !== "Lead") names.set(c.id, name);
    }
  }
  return {
    week: {
      reviewed: week.length,
      average: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null,
      flagged: week.filter((r) => r.verdict === "needs_attention" || r.verdict === "bad").length,
    },
    flagged: flaggedRows.map((r) => ({
      id: r.id,
      callId: r.call_id,
      when: r.call_started_at ?? r.created_at,
      caller: (r.contact_id && names.get(r.contact_id)) || pretty(r.caller_phone_last10),
      contactId: r.contact_id,
      score: r.score ?? 0,
      verdict: r.verdict as FlaggedCall["verdict"],
      outcome: r.outcome,
      summary: r.summary,
      issues: issuesOf(r.issues),
      fix: r.fix,
    })),
  };
}

/** Mark a flagged call as looked at. False when it isn't this business's. */
export async function dismissCallReview(admin: AdminClient, scope: Scope, id: string, actor: { label: string }, nowMs: number = Date.now()): Promise<boolean> {
  const { data, error } = await admin
    .from("call_reviews")
    .update({ dismissed_at: new Date(nowMs).toISOString(), dismissed_by: actor.label.slice(0, 120) })
    .eq("organization_id", scope.organizationId)
    .eq("company_id", scope.companyId)
    .eq("id", id)
    .is("dismissed_at", null)
    .select("id");
  if (error) throw error;
  return ((data ?? []) as unknown[]).length > 0;
}

/** A reviewed call's transcript, turn by turn (this business's calls only). */
export async function callReviewTranscript(admin: AdminClient, scope: Scope, reviewId: string): Promise<string[] | null> {
  const { data: review } = await admin.from("call_reviews").select("call_id").eq("organization_id", scope.organizationId).eq("company_id", scope.companyId).eq("id", reviewId).maybeSingle();
  const callId = (review as { call_id: string } | null)?.call_id;
  if (!callId) return null;
  const { data: call } = await admin.from("retell_calls").select("transcript, raw_payload").eq("organization_id", scope.organizationId).eq("company_id", scope.companyId).eq("call_id", callId).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return call ? transcriptForReview(call as Pick<CallRow, "raw_payload" | "transcript">) : null;
}

// ── The Monday text ──────────────────────────────────────────────────────────

function localParts(nowMs: number, timeZone: string): { weekday: string; hour: number } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(nowMs));
  return { weekday: parts.find((p) => p.type === "weekday")?.value ?? "", hour: Number(parts.find((p) => p.type === "hour")?.value ?? 0) };
}

/** The Monday text. PURE. */
export function weeklyReviewText(input: { assistant: string; company: string; reviewed: number; average: number | null; flagged: Array<{ caller: string; what: string }> }): string {
  const head = `${input.assistant}'s week at ${input.company}: ${input.reviewed} call${input.reviewed === 1 ? "" : "s"} reviewed${input.average != null ? `, average ${input.average}/5` : ""}.`;
  const list = input.flagged.slice(0, 3).map((f) => `${f.caller}: ${f.what}`);
  const more = input.flagged.length > 3 ? ` (+${input.flagged.length - 3} more)` : "";
  return `${head} ${input.flagged.length} to look at: ${list.join("; ")}${more}. Open Your AI → Calls to review.`;
}

let lastTextSweepMs = 0;

/** Monday 8–11 am in each business's time zone: one text when calls needed a look. Never throws. */
export async function sendWeeklyCallReviewTexts(admin: AdminClient, nowMs: number = Date.now(), options: { force?: boolean } = {}): Promise<{ sent: number }> {
  if (!options.force && nowMs - lastTextSweepMs < 10 * 60_000) return { sent: 0 };
  lastTextSweepMs = nowMs;
  let sent = 0;
  try {
    const { data } = await admin
      .from("call_reviews")
      .select("id, organization_id, company_id, contact_id, caller_phone_last10, issues, summary")
      .in("verdict", ["needs_attention", "bad"])
      .is("notified_at", null)
      .is("dismissed_at", null)
      .gte("created_at", new Date(nowMs - 7 * 86_400_000).toISOString())
      .limit(500);
    const byCompany = new Map<string, Array<Pick<ReviewRow, "id" | "organization_id" | "company_id" | "contact_id" | "caller_phone_last10" | "issues" | "summary">>>();
    for (const r of (data ?? []) as ReviewRow[]) byCompany.set(r.company_id, [...(byCompany.get(r.company_id) ?? []), r]);
    for (const [companyId, rows] of byCompany) {
      const scope = { organizationId: rows[0].organization_id, companyId };
      const { data: c } = await admin.from("companies").select("name, timezone, owner_phone_e164, agent_persona").eq("organization_id", scope.organizationId).eq("id", companyId).maybeSingle();
      const company = c as { name: string; timezone: string | null; owner_phone_e164: string | null; agent_persona: Json | null } | null;
      if (!company?.owner_phone_e164) continue;
      const { weekday, hour } = localParts(nowMs, company.timezone?.trim() || DEFAULT_TIMEZONE);
      if (weekday !== "Mon" || hour < 8 || hour >= 11) continue;
      const view = await listCallReviews(admin, scope, nowMs);
      const assistant = voiceName(parsePersona(company.agent_persona));
      const ids = new Set(rows.map((r) => r.id));
      const flagged = view.flagged.filter((f) => ids.has(f.id)).map((f) => ({ caller: f.caller, what: f.issues[0]?.what ?? f.summary ?? "needs a look" }));
      if (flagged.length === 0) continue;
      const { data: org } = await admin.from("organizations").select("platform_brand").eq("id", scope.organizationId).maybeSingle();
      const result = await sendOwnerSms(admin, {
        to: company.owner_phone_e164,
        body: weeklyReviewText({ assistant, company: company.name, reviewed: view.week.reviewed, average: view.week.average, flagged }),
        organizationId: scope.organizationId,
        companyId,
        platformBrand: (org as { platform_brand: string | null } | null)?.platform_brand ?? null,
      });
      if (result.status !== "sent") continue;
      await admin.from("call_reviews").update({ notified_at: new Date(nowMs).toISOString() }).in("id", [...ids]);
      sent += 1;
    }
  } catch (err) {
    console.error("[call-reviews] weekly text failed:", err instanceof Error ? err.message : err);
  }
  return { sent };
}
