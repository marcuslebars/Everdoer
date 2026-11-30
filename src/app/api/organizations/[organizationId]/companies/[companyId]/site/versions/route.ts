import { NextResponse } from "next/server";

import { siteRoute } from "@/server/api/site-route";
import { parseSiteContent } from "@/server/services/dfy/site-content";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: { organizationId: string; companyId: string };
}

/**
 * The builder's earlier saves (docs/site-builder.md → "Editing comfort"), newest first, each the
 * whole draft as it was. The builder loads one into the editor; nothing changes until the owner
 * saves, and that save re-checks everything. Owners/admins only.
 */
export async function GET(_request: Request, context: RouteContext): Promise<NextResponse> {
  const { organizationId, companyId } = context.params;
  return siteRoute(
    organizationId,
    companyId,
    async ({ ctx }) => {
      const { data, error } = await ctx.supabase.from("company_sites").select("content").eq("organization_id", organizationId).eq("company_id", companyId).maybeSingle();
      if (error) throw error;
      const content = data ? parseSiteContent((data as { content: unknown }).content) : null;
      if (!content) return NextResponse.json({ error: "This company doesn't have a page yet." }, { status: 404 });
      return NextResponse.json({ data: content.versions ?? [] }, { headers: { "cache-control": "private, no-store" } });
    },
    { manage: true },
  );
}
