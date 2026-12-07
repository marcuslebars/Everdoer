// ─────────────────────────────────────────────────────────────────────────────
// SANCTIONED EXCEPTION (service role): "Calls to review" (docs/call-reviews.md). The route checks
// org membership (owner/admin to mark a call reviewed) and that the company belongs to the org on
// the caller's RLS client FIRST; only then does services/call-reviews/review.ts read that one
// organization + company with the service role (call_reviews is server-written; transcripts come
// from retell_calls).
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse } from "next/server";
import { z } from "zod";

import { handleRoute } from "@/server/api/route";
import { AuthorizationError, requireOrganizationContext, ValidationError } from "@/server/organizations/context";
import { callReviewTranscript, dismissCallReview, listCallReviews } from "@/server/services/call-reviews/review";
import { assertCompanyInOrganization, type TenantServiceContext } from "@/server/services/shared";
import { createSupabaseAdminClient } from "@/server/supabase/admin";
import { createSupabaseServerClient } from "@/server/supabase/server";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: { organizationId: string; companyId: string };
}

async function guard(context: RouteContext, manage: boolean) {
  const supabase = createSupabaseServerClient();
  const organization = await requireOrganizationContext(supabase, context.params.organizationId);
  const role = organization.membership.role;
  if (manage && role !== "owner" && role !== "admin") throw new AuthorizationError("Only owners and admins can mark calls reviewed.");
  const ctx: TenantServiceContext = { actorProfileId: organization.user.id, organizationId: organization.organizationId, supabase };
  // The company must be this org's (checked on the caller's own RLS client) before any service-role call.
  await assertCompanyInOrganization(ctx, context.params.companyId);
  const label = organization.profile?.full_name?.trim() || organization.profile?.email || organization.user.email || "A team member";
  return { scope: { organizationId: organization.organizationId, companyId: context.params.companyId }, label };
}

/** GET: the week's score and the calls that need a look. GET ?transcript=<reviewId>: one call's transcript. */
export async function GET(request: Request, context: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    const { scope } = await guard(context, false);
    const admin = createSupabaseAdminClient();
    const reviewId = new URL(request.url).searchParams.get("transcript");
    if (reviewId) {
      if (!z.string().uuid().safeParse(reviewId).success) throw new ValidationError("Bad request.");
      const lines = await callReviewTranscript(admin, scope, reviewId);
      if (!lines) throw new ValidationError("That call isn't here any more.");
      return NextResponse.json({ data: { lines } });
    }
    return NextResponse.json({ data: await listCallReviews(admin, scope) });
  });
}

const patchSchema = z.object({ id: z.string().uuid() });

/** PATCH { id }: owner/admin marks a flagged call as reviewed. */
export async function PATCH(request: Request, context: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    const { scope, label } = await guard(context, true);
    const parsed = patchSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ValidationError("Which call?");
    const admin = createSupabaseAdminClient();
    if (!(await dismissCallReview(admin, scope, parsed.data.id, { label }))) throw new ValidationError("That call was already marked reviewed.");
    return NextResponse.json({ data: await listCallReviews(admin, scope) });
  });
}
