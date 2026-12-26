// Which businesses are still being set up.
//
// A done-for-you buyer hears from us about one thing until they are live: their setup (the
// quick-setup text, the forwarding text, the reminders, "You're live"). The routine texts a
// running business gets (the morning briefing, this week's Google post, the monthly win-back
// draft, receipt tips) are held until then: the first minutes after buying are when a "nothing
// booked today" text reads as a mistake. Texts about something that just happened (a call, a
// customer's reply, an approval the owner asked for) are never held.
//
// "Setting up" = a provisioned purchase that is not live yet, for at most SETTING_UP_MAX_DAYS
// after it was provisioned. Past that the business is using the app without forwarding, and the
// routine texts are the product working. Reads crankleads_purchases with the service-role client.

import type { AdminClient } from "@/server/services/done-for-you/purchases";

/** A buyer who never goes live is treated as a running business after this long. */
export const SETTING_UP_MAX_DAYS = 14;

const CACHE_MS = 60_000;
let cached: { atMs: number; ids: Set<string> } | null = null;

/**
 * The organizations still being set up. Loaded at most once a minute. Fails open: when the
 * purchases cannot be read, nobody is held (a routine text too early beats none for everyone).
 */
export async function organizationsSettingUp(admin: AdminClient, nowMs: number): Promise<Set<string>> {
  if (cached && Math.abs(nowMs - cached.atMs) < CACHE_MS) return cached.ids;
  const ids = new Set<string>();
  try {
    const since = new Date(nowMs - SETTING_UP_MAX_DAYS * 86_400_000).toISOString();
    const { data, error } = await admin
      .from("crankleads_purchases")
      .select("organization_id")
      .eq("status", "provisioned")
      .is("live_at", null)
      .gt("provisioned_at", since)
      .limit(1000);
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as { organization_id: string | null }[]) {
      if (row.organization_id) ids.add(row.organization_id);
    }
  } catch (err) {
    console.error("[done-for-you] could not read who is still setting up:", err instanceof Error ? err.message : err);
    return ids;
  }
  cached = { atMs: nowMs, ids };
  return ids;
}

/** `companies` without the ones whose organization is still being set up. */
export async function withoutSettingUp<T extends { organizationId: string }>(admin: AdminClient, nowMs: number, companies: T[]): Promise<T[]> {
  if (companies.length === 0) return companies;
  const settingUp = await organizationsSettingUp(admin, nowMs);
  return settingUp.size === 0 ? companies : companies.filter((c) => !settingUp.has(c.organizationId));
}

/** Test hook. */
export function resetSettingUpCache(): void {
  cached = null;
}
