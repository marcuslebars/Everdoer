// ─────────────────────────────────────────────────────────────────────────────
// SANCTIONED EXCEPTION (service role): Settings → Your website → logo, photos, tab icon.
// siteRoute checks membership (owner/admin to change) and that the company is the org's on the
// caller's RLS client first; services/dfy/site-images.ts then writes that one company.
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse } from "next/server";
import { z } from "zod";

import { siteRoute } from "@/server/api/site-route";
import {
  SITE_IMAGE_KINDS,
  addJobPhotoToSite,
  createSiteImageUpload,
  deleteBlockImages,
  listBlockImages,
  makeCoverPhoto,
  removeSiteImage,
  saveSiteImage,
} from "@/server/services/dfy/site-images";
import { siteView } from "@/server/services/dfy/site-view";
import { createSupabaseAdminClient } from "@/server/supabase/admin";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: { organizationId: string; companyId: string };
}

/** The builder's uploaded images (newest first), each marked when the saved site still uses it. */
export async function GET(_request: Request, context: RouteContext): Promise<NextResponse> {
  const { organizationId, companyId } = context.params;
  return siteRoute(
    organizationId,
    companyId,
    async () => {
      const data = await listBlockImages(createSupabaseAdminClient(), { organizationId, companyId });
      return NextResponse.json({ data }, { headers: { "cache-control": "private, no-store" } });
    },
    { manage: true },
  );
}

const uploadSchema = z.object({ kind: z.enum(SITE_IMAGE_KINDS) }).strict();

/** A signed upload URL for one new image; the browser uploads it straight to storage. */
export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  const { organizationId, companyId } = context.params;
  return siteRoute(
    organizationId,
    companyId,
    async () => {
      const body = uploadSchema.parse(await request.json().catch(() => ({})));
      const data = await createSiteImageUpload(createSupabaseAdminClient(), { organizationId, companyId }, body.kind);
      return NextResponse.json({ data });
    },
    { manage: true },
  );
}

const changeSchema = z.union([
  z
    .object({
      action: z.enum(["save", "remove", "cover"]),
      kind: z.enum(SITE_IMAGE_KINDS),
      path: z.string().max(300).optional(),
      url: z.string().url().max(2000).optional(),
    })
    .strict(),
  /** Put one of the company's job photos on the page ("Our work"). */
  z.object({ action: z.literal("from-job"), jobPhotoId: z.string().uuid() }).strict(),
  /** Delete uploaded block images the saved site doesn't use. */
  z.object({ action: z.literal("delete-uploads"), paths: z.array(z.string().max(300)).min(1).max(100) }).strict(),
]);

/** save (after the upload), remove, make a photo the cover, or add a job photo. Returns the refreshed view. */
export async function PATCH(request: Request, context: RouteContext): Promise<NextResponse> {
  const { organizationId, companyId } = context.params;
  return siteRoute(
    organizationId,
    companyId,
    async ({ ctx, canManage }) => {
      const body = changeSchema.parse(await request.json().catch(() => ({})));
      const admin = createSupabaseAdminClient();
      const scope = { organizationId, companyId };
      // A block image only comes back as its URL; the builder puts it in the block.
      if (body.action === "delete-uploads") return NextResponse.json({ data: await deleteBlockImages(admin, scope, body.paths) });
      if (body.action === "save" && body.kind === "block") return NextResponse.json({ data: { url: await saveSiteImage(admin, scope, "block", body.path ?? "") } });
      if (body.action === "from-job") await addJobPhotoToSite(admin, scope, body.jobPhotoId);
      else if (body.action === "save") await saveSiteImage(admin, scope, body.kind, body.path ?? "");
      else if (body.action === "remove") await removeSiteImage(admin, scope, body.kind, body.url);
      else await makeCoverPhoto(admin, scope, body.url ?? "");
      return NextResponse.json({ data: await siteView(ctx, companyId, canManage) });
    },
    { manage: true },
  );
}
