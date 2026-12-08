/**
 * Settings → AI front desk → Outreach (docs/outreach.md): whether the company is in the pilot and
 * its one switch. Writes go through updateAiSettings (only ai_settings.outreach).
 */
import { updateAiSettings } from "@/server/services/front-desk/ai-settings-write";
import type { AdminClient } from "@/server/services/front-desk/contracts";
import { loadOutreachCompany, mergeOutreachSettings, type OutreachSettings, type OutreachSettingsPatch } from "./settings";

type Scope = { organizationId: string; companyId: string };

export interface OutreachView {
  companyId: string;
  /** The company is on the pilot allowlist. False → the app shows nothing. */
  available: boolean;
  settings: OutreachSettings;
}

export async function getOutreachView(admin: AdminClient, scope: Scope): Promise<OutreachView | null> {
  const company = await loadOutreachCompany(admin, scope);
  if (!company) return null;
  if (!company.pilot) return { companyId: company.companyId, available: false, settings: { enabled: false } };
  return { companyId: company.companyId, available: true, settings: company.settings };
}

export async function updateOutreachSettings(admin: AdminClient, scope: Scope, patch: OutreachSettingsPatch): Promise<OutreachView | null> {
  const saved = await updateAiSettings(admin, scope, (current) => mergeOutreachSettings(current, patch));
  if (!saved) return null;
  return getOutreachView(admin, scope);
}
