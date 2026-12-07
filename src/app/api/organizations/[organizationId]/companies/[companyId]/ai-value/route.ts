// ─────────────────────────────────────────────────────────────────────────────
// SANCTIONED EXCEPTION (service role): "What your AI did" (docs/ai-value.md). The route checks org
// membership and that the company belongs to the org on the caller's RLS client FIRST; only then
// does services/ai-value/report.ts read that one organization + company with the service role
// (sales_calls and retell_calls are server-side records). Read-only.
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse } from "next/server";

import { handleRoute } from "@/server/api/route";
import { requireOrganizationContext } from "@/server/organizations/context";
import { AI_VALUE_PERIODS, getAiValue, type AiValuePeriod } from "@/server/services/ai-value/report";
import { assertCompanyInOrganization, type TenantServiceContext } from "@/server/services/shared";
import { createSupabaseAdminClient } from "@/server/supabase/admin";
import { createSupabaseServerClient } from "@/server/supabase/server";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: { organizationId: string; companyId: string };
}

/** GET ?days=7|30|90 (default 30): what the AI did for this business. */
export async function GET(request: Request, context: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    const supabase = createSupabaseServerClient();
    const organization = await requireOrganizationContext(supabase, context.params.organizationId);
    const ctx: TenantServiceContext = { actorProfileId: organization.user.id, organizationId: organization.organizationId, supabase };
    // The company must be this org's (checked on the caller's own RLS client) before any service-role read.
    await assertCompanyInOrganization(ctx, context.params.companyId);
    const asked = Number(new URL(request.url).searchParams.get("days"));
    const days: AiValuePeriod = (AI_VALUE_PERIODS as readonly number[]).includes(asked) ? (asked as AiValuePeriod) : 30;
    const data = await getAiValue(createSupabaseAdminClient(), { organizationId: organization.organizationId, companyId: context.params.companyId }, days);
    return NextResponse.json({ data });
  });
}
