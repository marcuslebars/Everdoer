import { NextResponse } from "next/server";
import { z } from "zod";

import { parseSiteDesign } from "@/lib/site-design";
import { SITE_THEME_CHOICES, type SiteThemeChoice } from "@/lib/site-style";

import type { Tables } from "@/server/db/database.types";
import { siteRoute } from "@/server/api/site-route";
import { parseCustomPages, parseSiteBlocks, parseSiteMenu } from "@/server/services/dfy/site-blocks";
import { parseSiteParts } from "@/server/services/dfy/site-parts";
import { parseSiteContent, parseSiteEdits, type SiteContent } from "@/server/services/dfy/site-content";
import { findSitePage, postPages, sitePages } from "@/server/services/dfy/site-pages";
import { parseBlog, parsePosts } from "@/server/services/dfy/site-posts";
import { siteRuntime } from "@/server/services/dfy/site-public";
import { renderSiteNotFoundPage, renderSitePage, renderSiteSubpage } from "@/server/services/dfy/site-render";
import { parseNotFound } from "@/server/services/dfy/site-redirects";
import { createSupabaseAdminClient } from "@/server/supabase/admin";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: { organizationId: string; companyId: string };
}

/**
 * Owner preview of the generated site in any status (draft / unpublished / published), with a
 * "Preview" banner and noindex. Members of the org only; opened from Settings → Your website.
 * `?page=<path>` previews one of the service or town pages; links between pages stay in the
 * preview.
 */
export async function GET(request: Request, context: RouteContext): Promise<NextResponse> {
  const { organizationId, companyId } = context.params;
  return siteRoute(organizationId, companyId, async ({ ctx }) => {
    const { data, error } = await ctx.supabase
      .from("company_sites")
      .select("organization_id, company_id, slug, content, favicon_url, custom_domain, custom_domain_status")
      .eq("organization_id", organizationId)
      .eq("company_id", companyId)
      .maybeSingle();
    if (error) throw error;
    const site = data as Pick<Tables<"company_sites">, "organization_id" | "company_id" | "slug" | "content" | "favicon_url" | "custom_domain" | "custom_domain_status"> | null;
    const content = site ? parseSiteContent(site.content) : null;
    if (!site || !content) {
      return NextResponse.json({ error: "This company doesn't have a page yet." }, { status: 404 });
    }
    const pagePath = new URL(request.url).searchParams.get("page");
    const page = pagePath ? findSitePage(content, pagePath, { drafts: true }) : null;
    if (pagePath && !page) return NextResponse.json({ error: "That page isn't part of this site." }, { status: 404 });
    const base = `/api/organizations/${encodeURIComponent(organizationId)}/companies/${encodeURIComponent(companyId)}/site/preview`;
    const options = {
      ...(await siteRuntime(createSupabaseAdminClient(), site, content)),
      preview: true,
      pageHref: (path: string | null) => (path ? `${base}?page=${encodeURIComponent(path)}` : base),
    };
    return new NextResponse(page ? renderSiteSubpage(content, options, page) : renderSitePage(content, options), {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store", "x-robots-tag": "noindex" },
    });
  });
}

const draftSchema = z
  .object({
    blocks: z.array(z.record(z.string(), z.unknown())).max(60, "That's too many blocks."),
    customPages: z.array(z.record(z.string(), z.unknown())).max(20).optional(),
    menu: z.array(z.record(z.string(), z.unknown())).max(20).nullable().optional(),
    /** The builder's edits (headline, section titles, questions…); absent = the saved ones. */
    edits: z.record(z.string(), z.unknown()).optional(),
    /** The draft's site style: fonts etc., the look and the main colour. */
    design: z.record(z.string(), z.unknown()).nullable().optional(),
    parts: z.record(z.string(), z.unknown()).nullable().optional(),
    theme: z.enum(SITE_THEME_CHOICES as [SiteThemeChoice, ...SiteThemeChoice[]]).optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
    /** One of the owner's pages (by id) instead of the home page. */
    page: z.string().max(60).nullable().optional(),
    /** The draft's posts and list page (absent = the saved ones). */
    posts: z.array(z.record(z.string(), z.unknown())).max(40, "That's too many posts.").optional(),
    blog: z.record(z.string(), z.unknown()).nullable().optional(),
    /** Draw a post (by id, drafts included) or the posts list instead. */
    post: z.string().max(40).nullable().optional(),
    postsList: z.boolean().optional(),
    /** Draw the page-not-found page with this draft's words. */
    notFound: z.record(z.string(), z.unknown()).nullable().optional(),
    showNotFound: z.boolean().optional(),
  })
  .strict();

/**
 * The builder's live preview (docs/site-builder.md): the home page drawn with the editor's
 * UNSAVED blocks, every block marked with data-block. Nothing is stored. Owners/admins only.
 * The builder shows it in a sandboxed srcdoc iframe.
 */
export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  const { organizationId, companyId } = context.params;
  return siteRoute(
    organizationId,
    companyId,
    async ({ ctx }) => {
      const body = draftSchema.parse(await request.json().catch(() => ({})));
      const { data, error } = await ctx.supabase
        .from("company_sites")
        .select("organization_id, company_id, slug, content, favicon_url, custom_domain, custom_domain_status")
        .eq("organization_id", organizationId)
        .eq("company_id", companyId)
        .maybeSingle();
      if (error) throw error;
      const site = data as Pick<Tables<"company_sites">, "organization_id" | "company_id" | "slug" | "content" | "favicon_url" | "custom_domain" | "custom_domain_status"> | null;
      const content = site ? parseSiteContent(site.content) : null;
      if (!site || !content) return NextResponse.json({ error: "This company doesn't have a page yet." }, { status: 404 });
      const customPages = body.customPages !== undefined ? parseCustomPages(body.customPages) : content.settings.customPages;
      const menu = body.menu !== undefined ? parseSiteMenu(body.menu, customPages) : content.settings.menu;
      // A hidden page still previews (the owner is working on it): show it for this draw only.
      const shown = customPages.map((p) => (p.id === body.page ? { ...p, hidden: false } : p));
      const draft: SiteContent = {
        ...content,
        edits: body.edits !== undefined ? parseSiteEdits(body.edits) : content.edits,
        settings: {
          ...content.settings,
          blocks: parseSiteBlocks(body.blocks),
          customPages: shown,
          menu,
          ...(body.theme !== undefined ? { theme: body.theme } : {}),
          ...(body.color !== undefined ? { color: body.color ? body.color.toLowerCase() : null } : {}),
          ...(body.design !== undefined ? { design: parseSiteDesign(body.design ?? undefined) } : {}),
          ...(body.parts !== undefined ? { parts: parseSiteParts(body.parts ?? undefined) } : {}),
          ...(body.posts !== undefined ? { posts: parsePosts(body.posts) } : {}),
          ...(body.blog !== undefined ? { blog: parseBlog(body.blog) } : {}),
          ...(body.notFound !== undefined ? { notFound: parseNotFound(body.notFound) } : {}),
        },
      };
      const base = `/api/organizations/${encodeURIComponent(organizationId)}/companies/${encodeURIComponent(companyId)}/site/preview`;
      const options = {
        ...(await siteRuntime(createSupabaseAdminClient(), site, draft)),
        preview: true,
        editor: true,
        stats: null,
        reviews: null,
        pageHref: (path: string | null) => (path ? `${base}?page=${encodeURIComponent(path)}` : base),
      };
      let html: string;
      if (body.showNotFound) {
        html = renderSiteNotFoundPage(draft, options);
      } else if (body.post || body.postsList) {
        // Drafts preview too (the owner is writing them).
        const entry = postPages(draft, true).find((p) => (body.postsList ? p.kind === "posts" : p.kind === "post" && p.post.id === body.post));
        if (!entry) return NextResponse.json({ error: "That post isn't part of this site." }, { status: 404 });
        html = renderSiteSubpage(draft, options, entry);
      } else if (body.page) {
        const entry = sitePages(draft).find((p) => p.kind === "custom" && p.page.id === body.page);
        if (!entry) return NextResponse.json({ error: "That page isn't part of this site." }, { status: 404 });
        html = renderSiteSubpage(draft, options, entry);
      } else {
        html = renderSitePage(draft, options);
      }
      return NextResponse.json({ data: { html } }, { headers: { "cache-control": "private, no-store" } });
    },
    { manage: true },
  );
}
