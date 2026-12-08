// ─────────────────────────────────────────────────────────────────────────────
// SANCTIONED EXCEPTION (service role): the Outreach pilot switch (docs/outreach.md). The route
// checks org membership (owner/admin to change it) and that the company belongs to the org on the
// caller's RLS client FIRST; only then does services/staff/prospector/view.ts read that one
// organization + company with the service role and write only companies.ai_settings.outreach.
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse } from "next/server";
import { z } from "zod";

import { handleRoute, parseJsonBody } from "@/server/api/route";
import { UserFacingError } from "@/server/errors";
import { AuthorizationError, requireOrganizationContext } from "@/server/organizations/context";
import { assertCompanyInOrganization, type TenantServiceContext } from "@/server/services/shared";
import { isPilotCompany } from "@/server/services/staff/prospector/settings";
import { getOutreachView, updateOutreachSettings } from "@/server/services/staff/prospector/view";
import { createSupabaseAdminClient } from "@/server/supabase/admin";
import { createSupabaseServerClient } from "@/server/supabase/server";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: { organizationId: string; companyId: string };
}

const patchSchema = z.object({ enabled: z.boolean() }).strict();

async function guard(context: RouteContext, manage: boolean): Promise<{ organizationId: string; companyId: string; canManage: boolean }> {
  const supabase = createSupabaseServerClient();
  const organization = await requireOrganizationContext(supabase, context.params.organizationId);
  const role = organization.membership.role;
  const canManage = role === "owner" || role === "admin";
  if (manage && !canManage) throw new AuthorizationError("Only owners and admins can change Outreach.");
  const ctx: TenantServiceContext = { actorProfileId: organization.user.id, organizationId: organization.organizationId, supabase };
  // The company must be this org's (checked on the caller's own RLS client) before any service-role call.
  await assertCompanyInOrganization(ctx, context.params.companyId);
  return { organizationId: organization.organizationId, companyId: context.params.companyId, canManage };
}

/** Settings → AI front desk → Outreach (any member reads). */
export async function GET(_request: Request, context: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    const { organizationId, companyId, canManage } = await guard(context, false);
    const data = await getOutreachView(createSupabaseAdminClient(), { organizationId, companyId });
    if (!data) throw new UserFacingError("Company not found.", { status: 404 });
    return NextResponse.json({ data: { ...data, canManage } });
  });
}

/** Owner/admin of a pilot company: merge ONLY companies.ai_settings.outreach. */
export async function PATCH(request: Request, context: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    const { organizationId, companyId } = await guard(context, true);
    const patch = await parseJsonBody(request, patchSchema);
    if (!isPilotCompany(companyId)) throw new AuthorizationError("Outreach isn't available for this business.");
    const data = await updateOutreachSettings(createSupabaseAdminClient(), { organizationId, companyId }, patch);
    if (!data) throw new UserFacingError("Company not found.", { status: 404 });
    return NextResponse.json({ data: { ...data, canManage: true } });
  });
}
