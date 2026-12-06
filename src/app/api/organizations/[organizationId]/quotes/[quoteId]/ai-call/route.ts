// ─────────────────────────────────────────────────────────────────────────────
// SANCTIONED EXCEPTION (service role): "Call about this quote" (docs/sales-calls.md → "Quote
// follow-ups"). The route checks org membership (owner/admin) and that the quote is visible on the
// caller's RLS client FIRST, taking its company from that row; only then does
// sales-calls/quote-follow-up.ts read and write that one organization + company with the service
// role (sales_calls and call_consents are service-role-writable only).
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse } from "next/server";
import { z } from "zod";

import { handleRoute } from "@/server/api/route";
import { AuthorizationError, requireOrganizationContext, ValidationError } from "@/server/organizations/context";
import { requestQuoteFollowUpFromApp } from "@/server/services/sales-calls/quote-follow-up";
import { createSupabaseAdminClient } from "@/server/supabase/admin";
import { createSupabaseServerClient } from "@/server/supabase/server";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: { organizationId: string; quoteId: string };
}

const requestSchema = z.object({ customerAsked: z.boolean().optional() });

/** POST: the AI calls the quote's customer now (or at the next calling hours) about the quote. */
export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    const supabase = createSupabaseServerClient();
    const organization = await requireOrganizationContext(supabase, context.params.organizationId);
    const role = organization.membership.role;
    if (role !== "owner" && role !== "admin") throw new AuthorizationError("Only owners and admins can have the AI call customers.");
    const { data } = await supabase.from("quotes").select("id, company_id").eq("organization_id", organization.organizationId).eq("id", context.params.quoteId).maybeSingle();
    const quote = data as { id: string; company_id: string | null } | null;
    if (!quote?.company_id) throw new ValidationError("Quote not found.");
    const parsed = requestSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) throw new ValidationError("Bad request.");
    const label = organization.profile?.full_name?.trim() || organization.profile?.email || organization.user.email || "A team member";
    const result = await requestQuoteFollowUpFromApp(
      createSupabaseAdminClient(),
      { organizationId: organization.organizationId, companyId: quote.company_id },
      quote.id,
      { customerAsked: parsed.data.customerAsked === true },
      { profileId: organization.user.id, label },
    );
    return NextResponse.json({ data: { status: result.status, message: result.message, salesCallId: result.salesCallId, runAt: new Date(result.runAtMs).toISOString() } });
  });
}
