/**
 * Outreach settings and the pilot gate (docs/outreach.md). The ONE reader of
 * companies.ai_settings.outreach; the route merges owner changes into this key only.
 *
 *   outreach = { enabled }   // on ONLY when the company saved it as true
 *
 * Unlike every other role, `enabled` has no default-on path: it never asks staffDefaultOn
 * (which is true for every feature of a done-for-you org while tier gating is off), and the role
 * is not in STAFF_DEFAULT_TIER. Cold email must never switch itself on.
 *
 * The pilot allowlist (OUTREACH_PILOT_COMPANY_IDS) decides which companies are offered the role
 * at all. Active = on the allowlist AND an active company AND its own switch.
 */
import type { AdminClient } from "@/server/services/front-desk/contracts";

export const SETTINGS_KEY = "outreach";

export interface OutreachSettings {
  enabled: boolean;
}

export interface OutreachSettingsPatch {
  enabled?: boolean;
}

type Scope = { organizationId: string; companyId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** companies.ai_settings (any shape) → the Outreach section. On ONLY when stored as `true`. PURE. */
export function readOutreachSettings(aiSettings: unknown): OutreachSettings {
  return { enabled: record(record(aiSettings)[SETTINGS_KEY]).enabled === true };
}

/** The whole ai_settings with ONLY `outreach` changed (for updateAiSettings). PURE. */
export function mergeOutreachSettings(aiSettings: unknown, patch: OutreachSettingsPatch): Record<string, unknown> {
  const all = { ...record(aiSettings) };
  const section = { ...record(all[SETTINGS_KEY]) };
  if (typeof patch.enabled === "boolean") section.enabled = patch.enabled;
  all[SETTINGS_KEY] = section;
  return all;
}

/** The pilot allowlist (OUTREACH_PILOT_COMPANY_IDS), read per call. PURE apart from the env read. */
export function pilotCompanyIds(env: Record<string, string | undefined> = process.env): Set<string> {
  return new Set(
    (env.OUTREACH_PILOT_COMPANY_IDS ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter((s) => UUID.test(s)),
  );
}

export function isPilotCompany(companyId: string, env: Record<string, string | undefined> = process.env): boolean {
  return pilotCompanyIds(env).has(companyId.trim().toLowerCase());
}

export interface OutreachCompany {
  organizationId: string;
  companyId: string;
  name: string;
  /** Stage not archived / paused / cancelled. */
  active: boolean;
  /** On the pilot allowlist. */
  pilot: boolean;
  settings: OutreachSettings;
}

/** One company (service role), pinned by org + id. Null → no such company in that org. */
export async function loadOutreachCompany(admin: AdminClient, scope: Scope): Promise<OutreachCompany | null> {
  const { data, error } = await admin
    .from("companies")
    .select("id, organization_id, name, brand_from_name, ai_settings, stage")
    .eq("organization_id", scope.organizationId)
    .eq("id", scope.companyId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    organizationId: data.organization_id,
    companyId: data.id,
    name: (data.brand_from_name?.trim() || data.name?.trim() || "").trim() || "the business",
    active: !data.stage || !["archived", "paused", "cancelled"].includes(data.stage),
    pilot: isPilotCompany(data.id),
    settings: readOutreachSettings(data.ai_settings),
  };
}

/** Is Outreach on for this company? pilot AND active AND settings.enabled. Never throws. */
export async function prospectorActiveFor(admin: AdminClient, scope: Scope): Promise<boolean> {
  // Checked first, with no query: activeRolesFor runs for every company on every owner text and
  // SMS turn, so a company off the pilot list must cost nothing.
  if (!isPilotCompany(scope.companyId)) return false;
  try {
    const company = await loadOutreachCompany(admin, scope);
    return Boolean(company && company.active && company.settings.enabled);
  } catch {
    return false;
  }
}
