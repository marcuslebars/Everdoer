// SANCTIONED EXCEPTION (service role): public activity counts (GET /api/public/activity).
// The request has no login and carries no input at all: no id, no org, no filter. The service
// role is needed because the counts run across every organization, which no RLS client can see.
//   • Head-only count queries: no row, column or value is ever read, only three totals.
//   • The only org named is Everdoer's own demo org, a server constant, and only to leave it out.
/**
 * Public activity counts (GET /api/public/activity): how much work Everdoer has done for the
 * businesses on it, as three running totals. Shown on thinkerholdings.com and free for any
 * page to show.
 *
 * Rules:
 *  - Counts only. No money, no names, no numbers, no per-business figures, no dates of single
 *    events: three totals across every business, so nothing about any one customer can be read
 *    from them.
 *  - Real work only. Everdoer's own demo organization (the "Have Everly call me" line, preview
 *    builds, test calls) is left out.
 *  - Cheap. Three head-only count queries, kept for ten minutes, so a busy page costs the
 *    database three queries per instance every ten minutes at most.
 *  - Never wrong-by-zero. If a count can't be read, the whole answer is unavailable (the page
 *    hides the strip) rather than a zero that reads as "nothing happened".
 *
 * Pure given its `counter`: tested in src/test/public-activity.test.ts.
 */
import { EVERDOER_CALLBACK_ORG_ID } from "@/server/services/sales-calls/everdoer-callback-setup";
import { createSupabaseAdminClient } from "@/server/supabase/admin";

export interface PublicActivity {
  /** Calls the AI receptionist answered for a business. */
  callsAnswered: number;
  /** Texts sent for a business (text-back, replies, follow-ups, reminders). */
  textsSent: number;
  /** Jobs booked into a business's calendar. */
  jobsBooked: number;
  /** When these were counted (ISO). */
  asOf: string;
}

export type ActivityMetric = "callsAnswered" | "textsSent" | "jobsBooked";

/** Counts one metric across every business except the excluded org. Throws if it can't. */
export type ActivityCounter = (metric: ActivityMetric, excludeOrgId: string) => Promise<number>;

export const ACTIVITY_CACHE_MS = 10 * 60_000;

export const supabaseActivityCounter: ActivityCounter = async (metric, excludeOrgId) => {
  const admin = createSupabaseAdminClient();
  let query;
  switch (metric) {
    case "callsAnswered":
      query = admin
        .from("retell_calls")
        .select("id", { count: "exact", head: true })
        .not("organization_id", "is", null)
        .neq("organization_id", excludeOrgId)
        .or("direction.is.null,direction.eq.inbound");
      break;
    case "textsSent":
      query = admin
        .from("message_log")
        .select("id", { count: "exact", head: true })
        .neq("organization_id", excludeOrgId)
        .eq("channel", "sms")
        .eq("direction", "outbound")
        .eq("status", "sent");
      break;
    case "jobsBooked":
      query = admin.from("bookings").select("id", { count: "exact", head: true }).neq("organization_id", excludeOrgId);
      break;
  }
  const { count, error } = await query;
  if (error) throw new Error(`${metric}: ${error.message}`);
  if (typeof count !== "number") throw new Error(`${metric}: no count`);
  return count;
};

let cached: { value: PublicActivity; atMs: number } | null = null;

/** For tests. */
export function resetPublicActivityCache(): void {
  cached = null;
}

/** The three totals, from the cache when it is fresh. Null when any count can't be read. */
export async function readPublicActivity(
  deps: { counter?: ActivityCounter; nowMs?: number; excludeOrgId?: string } = {},
): Promise<PublicActivity | null> {
  const nowMs = deps.nowMs ?? Date.now();
  if (cached && nowMs - cached.atMs < ACTIVITY_CACHE_MS) return cached.value;
  const counter = deps.counter ?? supabaseActivityCounter;
  const exclude = deps.excludeOrgId ?? EVERDOER_CALLBACK_ORG_ID;
  try {
    const [callsAnswered, textsSent, jobsBooked] = await Promise.all([
      counter("callsAnswered", exclude),
      counter("textsSent", exclude),
      counter("jobsBooked", exclude),
    ]);
    const value: PublicActivity = { callsAnswered, textsSent, jobsBooked, asOf: new Date(nowMs).toISOString() };
    cached = { value, atMs: nowMs };
    return value;
  } catch (err) {
    console.error("[public-activity] count failed:", err instanceof Error ? err.message : err);
    // A stale answer beats none: keep showing the last good one for up to a day.
    if (cached && nowMs - cached.atMs < 24 * 3600_000) return cached.value;
    return null;
  }
}
