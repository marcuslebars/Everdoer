// ─────────────────────────────────────────────────────────────────────────────
// SANCTIONED EXCEPTION (service role): the public generated-site page (/s/:slug and the pages
// host). No session. The company is resolved FROM THE SLUG ROW ONLY, only status 'published'
// renders, and the page shows only what the site's content snapshot holds plus the company's
// active form key (publishable by design) and its booking link when online booking is on.
// docs/done-for-you.md → "Generated sites".
// ─────────────────────────────────────────────────────────────────────────────
import { SITE_FX_FILE } from "@/lib/site-fx-asset";
import { isDoneForYou } from "@/lib/product-line";
import { createHash } from "node:crypto";

import type { Tables } from "@/server/db/database.types";
import type { AdminClient } from "@/server/services/done-for-you/purchases";
import { bookingPageUrl } from "@/server/services/scheduling/urls";
import { parseOnlineBookingSettings } from "@/server/services/scheduling/rules";
import { createSupabaseAdminClient } from "@/server/supabase/admin";

import type { CustomSiteBlock } from "./site-blocks";
import { isValidSlug, parseSiteContent, siteBlocks, type SiteContent } from "./site-content";
import { findSitePage, sitePages, siteSitemapXml } from "./site-pages";
import { postsFeedXml } from "./site-posts";
import { livePosts } from "@/lib/site-posts";
import { renderFormFrame, renderSiteNotFoundPage, renderSitePage, renderSiteSubpage, type SiteRenderOptions } from "./site-render";
import { findRedirect, redirectLocation } from "./site-redirects";
import { siteUrl } from "./site-url";
import { isPlacesConfigured } from "./places";
import { appBaseUrlFor } from "@/server/services/platform-brand";

/** Default target of the generated sites' "Powered by Everdoer" link. */
export const DONE_FOR_YOU_SITE_CREDIT_URL = "https://everdoer.com";

/** EVERDOER_SITE_URL [web] overrides the credit link target (the renderer still vets it with safeHref). */
export function siteCreditUrl(): string {
  return process.env.EVERDOER_SITE_URL?.trim() || DONE_FOR_YOU_SITE_CREDIT_URL;
}

export interface RenderedSite {
  html: string;
  etag: string;
}

export function turnstileSiteKey(): string | null {
  return process.env.TURNSTILE_SITE_KEY?.trim() || process.env.VITE_TURNSTILE_SITE_KEY?.trim() || null;
}

type RuntimeSite = Pick<Tables<"company_sites">, "organization_id" | "company_id" | "slug"> &
  Partial<Pick<Tables<"company_sites">, "favicon_url" | "custom_domain" | "custom_domain_status">>;

/** The page's public address: the business's own domain once it's live, else ours. PURE. */
export function sitePublicUrl(site: RuntimeSite, brand: SiteContent["facts"]["brand"]): string {
  if (site.custom_domain && site.custom_domain_status === "active") return `https://${site.custom_domain}/`;
  return siteUrl(site.slug, brand);
}

/** Live render inputs for one site's company: active form key + booking link. */
export async function siteRuntime(
  admin: AdminClient,
  site: RuntimeSite,
  content: SiteContent,
  options: { onCustomDomain?: boolean } = {},
): Promise<SiteRenderOptions> {
  const [{ data: keys }, { data: company }] = await Promise.all([
    admin
      .from("public_form_keys")
      .select("public_key, form_type")
      .eq("organization_id", site.organization_id)
      .eq("company_id", site.company_id)
      .eq("active", true)
      .order("created_at", { ascending: true }),
    admin
      .from("companies")
      .select("id, online_booking_settings, quote_public_base_url, google_place_id")
      .eq("organization_id", site.organization_id)
      .eq("id", site.company_id)
      .maybeSingle(),
  ]);
  const keyRows = (keys ?? []) as Array<{ public_key: string; form_type: string }>;
  const formKey = (keyRows.find((k) => k.form_type === "quote") ?? keyRows[0])?.public_key ?? null;
  const companyRow = company as Pick<Tables<"companies">, "id" | "online_booking_settings" | "quote_public_base_url" | "google_place_id"> | null;
  const bookingUrl = companyRow && parseOnlineBookingSettings(companyRow.online_booking_settings).enabled ? bookingPageUrl(companyRow) : null;
  return {
    url: sitePublicUrl(site, content.facts.brand),
    formKey,
    bookingUrl,
    turnstileSiteKey: turnstileSiteKey(),
    creditUrl: isDoneForYou(content.facts.brand) ? siteCreditUrl() : null,
    faviconUrl: site.favicon_url ?? null,
    embedFormOrigin: options.onCustomDomain ? appBaseUrlFor(content.facts.brand ?? "empirevu") : null,
    formFrameBase: options.onCustomDomain ? `${appBaseUrlFor(content.facts.brand ?? "empirevu")}/s/${site.slug}/form-frame` : null,
    fxScriptUrl: `${appBaseUrlFor(content.facts.brand ?? "empirevu")}/site-fx/${SITE_FX_FILE}`,
    // Counted on the app (works from our pages host and the business's own domain alike).
    stats: { endpoint: `${appBaseUrlFor(content.facts.brand ?? "empirevu")}/api/public/sites/hit`, slug: site.slug },
    // Live Google reviews need a Google listing and the Places key.
    reviews:
      companyRow?.google_place_id && isPlacesConfigured()
        ? { endpoint: `${appBaseUrlFor(content.facts.brand ?? "empirevu")}/api/public/sites/reviews`, slug: site.slug }
        : null,
  };
}

const SITE_COLUMNS = "id, organization_id, company_id, slug, status, content, updated_at, favicon_url, custom_domain, custom_domain_status";

/** What to render for a site: the home page, one of its extra pages (posts too), its sitemap, its posts' RSS feed, or one form block's frame. */
export type SiteRequest = { kind: "home" } | { kind: "page"; path: string } | { kind: "sitemap" } | { kind: "feed" } | { kind: "form"; blockId: string } | { kind: "path"; path: string };

/** A visible form block on the live site (the home page or a shown page of the owner's), else null. */
export function findFormBlock(content: SiteContent, blockId: string): CustomSiteBlock | null {
  const pageBlocks = sitePages(content).flatMap((p) => (p.kind === "custom" ? p.page.blocks : []));
  const all = [...siteBlocks(content), ...pageBlocks];
  // Form blocks, and price calculators that send (both load in a frame on the business's own domain).
  const hit = all.find((b) => (b.type === "form" || (b.type === "calculator" && b.send)) && b.id === blockId && !b.hidden);
  return hit && hit.type !== "section" ? hit : null;
}
const HOME: SiteRequest = { kind: "home" };
type PublicSiteRow = Pick<
  Tables<"company_sites">,
  "id" | "organization_id" | "company_id" | "slug" | "status" | "content" | "updated_at" | "favicon_url" | "custom_domain" | "custom_domain_status"
>;

async function renderSite(
  admin: AdminClient,
  site: PublicSiteRow | null,
  options: { onCustomDomain?: boolean } = {},
  request: SiteRequest = HOME,
): Promise<RenderedSite | null> {
  if (!site || site.status !== "published") return null;
  const content = parseSiteContent(site.content);
  if (!content) return null;
  // Any other address (an old site's deep link): only ever a redirect or the not-found page (loadSiteMiss).
  if (request.kind === "path") return null;
  // An unknown page is a 404 before any further reads.
  const page = request.kind === "page" ? findSitePage(content, request.path) : null;
  if (request.kind === "page" && !page) return null;
  if (request.kind === "sitemap") {
    const xml = siteSitemapXml(content, sitePublicUrl(site, content.facts.brand), site.updated_at);
    return { html: xml, etag: etagOf(xml) };
  }
  if (request.kind === "feed") {
    if (!livePosts(content.settings.posts).length) return null;
    const xml = postsFeedXml(content.settings.posts, { name: content.facts.name, homeUrl: sitePublicUrl(site, content.facts.brand), blog: content.settings.blog });
    return { html: xml, etag: etagOf(xml) };
  }
  if (request.kind === "form") {
    const block = findFormBlock(content, request.blockId);
    if (!block) return null;
    const runtime = await siteRuntime(admin, site, content, {});
    const html = renderFormFrame(content, runtime, block);
    return html ? { html, etag: etagOf(html) } : null;
  }
  const runtime = await siteRuntime(admin, site, content, options);
  const html = page ? renderSiteSubpage(content, runtime, page) : renderSitePage(content, runtime);
  return { html, etag: etagOf(html) };
}

function etagOf(body: string): string {
  return `"${createHash("sha1").update(body).digest("base64url").slice(0, 27)}"`;
}

/** The published page for a slug, or null (unknown, draft, unpublished, unreadable content → 404). */
export async function loadPublishedSitePage(
  slug: string,
  admin: AdminClient = createSupabaseAdminClient(),
  request: SiteRequest = HOME,
): Promise<RenderedSite | null> {
  const s = (slug ?? "").trim().toLowerCase();
  if (!isValidSlug(s)) return null;
  const { data, error } = await admin.from("company_sites").select(SITE_COLUMNS).eq("slug", s).maybeSingle();
  if (error) throw new Error(`site read failed: ${error.message}`);
  return renderSite(admin, data as PublicSiteRow | null, {}, request);
}

/**
 * The published page for a business's own domain (the Host header), or null when the host
 * isn't a connected, live domain (the caller then serves the app as before).
 */
export async function loadPublishedSiteForDomain(
  host: string | null,
  admin: AdminClient = createSupabaseAdminClient(),
  request: SiteRequest = HOME,
): Promise<RenderedSite | null> {
  const h = (host ?? "").trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  if (!h || h.length > 253) return null;
  const { data, error } = await admin.from("company_sites").select(SITE_COLUMNS).eq("custom_domain", h).eq("custom_domain_status", "active").maybeSingle();
  if (error) throw new Error(`site read failed: ${error.message}`);
  return renderSite(admin, data as PublicSiteRow | null, { onCustomDomain: true }, request);
}

/** What a missing address gets: a permanent redirect, the owner's page-not-found page, or nothing (as before). */
export type SiteMiss = { location: string } | { html: string } | null;

/**
 * An address a published site doesn't have (docs/site-builder.md → "Redirects and page not found"):
 * the owner's redirect for it (absolute, under the site's public address), else their
 * page-not-found page if they've set one, else null (the caller does what it always did).
 * `where` is the slug, or the business's own domain.
 */
export async function loadSiteMiss(where: { slug: string } | { domain: string | null }, path: string, admin: AdminClient = createSupabaseAdminClient()): Promise<SiteMiss> {
  let query;
  if ("slug" in where) {
    const s = (where.slug ?? "").trim().toLowerCase();
    if (!isValidSlug(s)) return null;
    query = admin.from("company_sites").select(SITE_COLUMNS).eq("slug", s);
  } else {
    const h = (where.domain ?? "").trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
    if (!h || h.length > 253) return null;
    query = admin.from("company_sites").select(SITE_COLUMNS).eq("custom_domain", h).eq("custom_domain_status", "active");
  }
  const { data, error } = await query.maybeSingle();
  if (error) throw new Error(`site read failed: ${error.message}`);
  const site = data as PublicSiteRow | null;
  if (!site || site.status !== "published") return null;
  const content = parseSiteContent(site.content);
  if (!content) return null;
  const home = "domain" in where ? `https://${(where.domain ?? "").trim().toLowerCase()}/` : sitePublicUrl(site, content.facts.brand);
  const redirect = findRedirect(content.settings.redirects, path);
  if (redirect) return { location: redirectLocation(redirect, home) };
  if (!content.settings.notFound) return null;
  const runtime = await siteRuntime(admin, site, content, { onCustomDomain: "domain" in where });
  return { html: renderSiteNotFoundPage(content, runtime) };
}
