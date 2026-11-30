import { NextResponse } from "next/server";
import { z } from "zod";

import { SITE_THEME_CHOICES, type SiteThemeChoice } from "@/lib/site-style";
import { siteRoute } from "@/server/api/site-route";
import {
  MAX_AREA_PAGES,
  MAX_SITE_FAQS,
  SITE_COPY_NOTE_MAX,
  SITE_MODES,
  SITE_SECTION_IDS,
  siteFaqEditSchema,
  siteStepEditSchema,
} from "@/server/services/dfy/site-content";
import { checkSiteDomain, domainCheckDue } from "@/server/services/dfy/site-domain";
import { generateSite, nextStockPhoto, setSiteStatus, updateSiteEdits, updateSiteStyle, type SiteEditInput } from "@/server/services/dfy/site-generator";
import { siteView } from "@/server/services/dfy/site-view";
import { createSupabaseAdminClient } from "@/server/supabase/admin";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: { organizationId: string; companyId: string };
}

export async function GET(_request: Request, context: RouteContext): Promise<NextResponse> {
  const { organizationId, companyId } = context.params;
  return siteRoute(organizationId, companyId, async ({ ctx, canManage }) => {
    // A connected domain is re-checked when an owner/admin opens the page (a pending one at most
    // once a minute, a live one every six hours). Members never trigger calls to Railway.
    const { data: site } = await ctx.supabase
      .from("company_sites")
      .select("custom_domain_status, custom_domain_checked_at")
      .eq("organization_id", organizationId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (canManage && site && domainCheckDue(site, Date.now())) {
      await checkSiteDomain(createSupabaseAdminClient(), { organizationId, companyId }).catch((err) =>
        console.error("[site-domain] check failed:", err instanceof Error ? err.message : err),
      );
    }
    return NextResponse.json({ data: await siteView(ctx, companyId, canManage) });
  });
}

const patchSchema = z
  .object({
    headline: z.string().max(90).nullable().optional(),
    subhead: z.string().max(220).nullable().optional(),
    about: z.string().max(1200).nullable().optional(),
    /** service key → the owner's line ("" or null = back to ours). */
    serviceBlurbs: z.record(z.string().min(1).max(80), z.string().max(200).nullable()).refine((r) => Object.keys(r).length <= 60, "Too many services.").optional(),
    /** The owner's questions (null = back to ours). */
    faqs: z.array(siteFaqEditSchema).max(MAX_SITE_FAQS, `Keep it to ${MAX_SITE_FAQS} questions.`).nullable().optional(),
    /** The owner's "How it works" steps (null = back to ours). */
    steps: z.array(siteStepEditSchema).min(2, "Keep at least two steps.").max(4, "Keep it to four steps.").nullable().optional(),
    /** Section order and visibility. */
    sections: z
      .array(z.object({ id: z.enum(SITE_SECTION_IDS), hidden: z.boolean() }).strict())
      .max(SITE_SECTION_IDS.length)
      .optional(),
    /** Service and town pages (full websites): on/off and the town list (null = from the service area). */
    pages: z
      .object({
        services: z.boolean().optional(),
        areas: z.boolean().optional(),
        towns: z.array(z.string().trim().min(2).max(40)).max(MAX_AREA_PAGES, `Pick up to ${MAX_AREA_PAGES} towns.`).nullable().optional(),
      })
      .strict()
      .optional(),
    /** Use the stock photo at the top while there are no photos of their own. */
    stockPhoto: z.boolean().optional(),
    // The builder's blocks: shape-checked loosely here, cleaned by parseSiteBlocks (site-blocks.ts).
    blocks: z.array(z.record(z.string(), z.unknown())).max(60, "That's too many blocks.").nullable().optional(),
    customPages: z.array(z.record(z.string(), z.unknown())).max(20, "That's too many pages.").optional(),
    // The builder's whole edits object (headline, section titles, questions…), cleaned by parseSiteEdits.
    edits: z.record(z.string(), z.unknown()).optional(),
    // Site-wide fonts, sizes, colours, buttons, corners (parseSiteDesign); null = the look's own.
    design: z.record(z.string(), z.unknown()).nullable().optional(),
    parts: z.record(z.string(), z.unknown()).nullable().optional(),
    posts: z.array(z.record(z.string(), z.unknown())).max(40, "That's too many posts.").optional(),
    blog: z.record(z.string(), z.unknown()).nullable().optional(),
    redirects: z.array(z.record(z.string(), z.unknown())).max(150, "That's too many redirects.").optional(),
    notFound: z.record(z.string(), z.unknown()).nullable().optional(),
    menu: z.array(z.record(z.string(), z.unknown())).max(20, "That's too many menu links.").nullable().optional(),
    showPrices: z.boolean().optional(),
    mode: z.enum(SITE_MODES).optional(),
    /** The look; works before the page exists too (see updateSiteStyle). */
    theme: z.enum(SITE_THEME_CHOICES as [SiteThemeChoice, ...SiteThemeChoice[]]).optional(),
    color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, "Pick a colour like #1d4ed8")
      .nullable()
      .optional(),
  })
  .strict();

/** Owner edits (owners/admins). An empty headline/subhead/about goes back to the generated text. */
export async function PATCH(request: Request, context: RouteContext): Promise<NextResponse> {
  const { organizationId, companyId } = context.params;
  return siteRoute(
    organizationId,
    companyId,
    async ({ ctx, canManage }) => {
      const { theme, color, ...edits } = patchSchema.parse(await request.json().catch(() => ({})));
      const admin = createSupabaseAdminClient();
      if (theme !== undefined || color !== undefined) {
        await updateSiteStyle(admin, companyId, { ...(theme !== undefined ? { theme } : {}), ...(color !== undefined ? { color } : {}) });
      }
      if (Object.keys(edits).length > 0) await updateSiteEdits(admin, companyId, edits as SiteEditInput);
      return NextResponse.json({ data: await siteView(ctx, companyId, canManage) });
    },
    { manage: true },
  );
}

const actionSchema = z.object({
  /** stock-next: show another stock photo at the top ("Show another"). */
  action: z.enum(["generate", "regenerate", "publish", "unpublish", "stock-next"]),
  /** generate/regenerate only: publish in the same step. */
  publish: z.boolean().optional(),
  /**
   * generate/regenerate only: the owner's note to the writer ("friendlier", "we do 24/7
   * emergency calls"). A string sets it, null clears it, omitted keeps the saved one.
   */
  note: z.string().max(SITE_COPY_NOTE_MAX, `Keep the note under ${SITE_COPY_NOTE_MAX} characters.`).nullable().optional(),
});

/** Generate / regenerate / publish / unpublish (owners/admins). */
export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  const { organizationId, companyId } = context.params;
  return siteRoute(
    organizationId,
    companyId,
    async ({ ctx, canManage }) => {
      const body = actionSchema.parse(await request.json().catch(() => ({})));
      const admin = createSupabaseAdminClient();
      if (body.action === "generate" || body.action === "regenerate") {
        await generateSite(admin, companyId, { publish: body.publish === true, ...(body.note !== undefined ? { copyNote: body.note } : {}) });
        if (body.publish) await setSiteStatus(admin, companyId, "published", { markOwnerNotified: true });
      } else if (body.action === "publish") {
        const { data: existing } = await ctx.supabase.from("company_sites").select("id").eq("organization_id", organizationId).eq("company_id", companyId).maybeSingle();
        if (!existing) await generateSite(admin, companyId, { publish: true });
        await setSiteStatus(admin, companyId, "published", { markOwnerNotified: true });
      } else if (body.action === "stock-next") {
        const updated = await nextStockPhoto(admin, companyId);
        if (!updated) return NextResponse.json({ error: "There isn't another photo right now. Try again later, or add your own." }, { status: 409 });
      } else {
        await setSiteStatus(admin, companyId, "unpublished");
      }
      return NextResponse.json({ data: await siteView(ctx, companyId, canManage) });
    },
    { manage: true },
  );
}
