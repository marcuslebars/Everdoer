// ─────────────────────────────────────────────────────────────────────────────
// SANCTIONED EXCEPTION (service role): the do-not-call list (docs/sales-calls.md → "The
// do-not-call list"). The route checks org membership (owner/admin to add or remove) and that the
// company belongs to the org on the caller's RLS client FIRST; only then does
// sales-calls/do-not-call-list.ts read and write that one organization + company with the service
// role (do_not_call, call_consents and sales_calls are service-role-writable only).
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse } from "next/server";
import { z } from "zod";

import { handleRoute } from "@/server/api/route";
import { AuthorizationError, requireOrganizationContext, ValidationError } from "@/server/organizations/context";
import { addDoNotCallFromApp, DNC_NOTE_MAX, listDoNotCall, removeDoNotCallFromApp } from "@/server/services/sales-calls/do-not-call-list";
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
  if (manage && role !== "owner" && role !== "admin") throw new AuthorizationError("Only owners and admins can change the do-not-call list.");
  const ctx: TenantServiceContext = { actorProfileId: organization.user.id, organizationId: organization.organizationId, supabase };
  // The company must be this org's (checked on the caller's own RLS client) before any service-role call.
  await assertCompanyInOrganization(ctx, context.params.companyId);
  const label = organization.profile?.full_name?.trim() || organization.profile?.email || organization.user.email || "A team member";
  return { scope: { organizationId: organization.organizationId, companyId: context.params.companyId }, label };
}

/** The list, and the numbers recently taken off. */
export async function GET(_request: Request, context: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    const { scope } = await guard(context, false);
    return NextResponse.json({ data: await listDoNotCall(createSupabaseAdminClient(), scope) });
  });
}

const addSchema = z.object({ phone: z.string().max(40), note: z.string().max(DNC_NOTE_MAX * 2).nullable().optional() });

/** Owner/admin: add a number. */
export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    const { scope, label } = await guard(context, true);
    const parsed = addSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ValidationError("Enter a phone number.");
    const admin = createSupabaseAdminClient();
    await addDoNotCallFromApp(admin, scope, { phone: parsed.data.phone, note: parsed.data.note ?? null }, { label });
    return NextResponse.json({ data: await listDoNotCall(admin, scope) });
  });
}

const removeSchema = z.object({ id: z.string().uuid(), reason: z.string().max(600) });

/** Owner/admin: take a number off, with the reason. */
export async function DELETE(request: Request, context: RouteContext): Promise<NextResponse> {
  return handleRoute(async () => {
    const { scope, label } = await guard(context, true);
    const parsed = removeSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ValidationError("Which number, and why?");
    const admin = createSupabaseAdminClient();
    if (!(await removeDoNotCallFromApp(admin, scope, parsed.data.id, parsed.data.reason, { label }))) throw new ValidationError("That number isn't on the list any more.");
    return NextResponse.json({ data: await listDoNotCall(admin, scope) });
  });
}
