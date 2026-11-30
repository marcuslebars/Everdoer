import { parseSiteParts } from "@/server/services/dfy/site-parts";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

/**
 * The site builder's block model and renderer (docs/site-builder.md): parsing untrusted blocks,
 * drawing them in every look, the sandboxed embed, and saving them through the site API.
 */
let db: FakeDb;
let user: { id: string } | null = null;

vi.mock("@/server/services/usage", () => ({ recordAiUsageSafe: vi.fn(async () => undefined) }));
vi.mock("@/server/supabase/admin", () => ({ createSupabaseAdminClient: () => db.client }));
vi.mock("@/server/supabase/server", () => ({
  createSupabaseServerClient: () => ({
    ...(db.client as unknown as Record<string, unknown>),
    from: (table: string) => (db.client as unknown as { from: (t: string) => unknown }).from(table),
    auth: {
      async getUser() {
        return user ? { data: { user }, error: null } : { data: { user: null }, error: { message: "no session" } };
      },
    },
  }),
}));

import { PATCH, POST } from "@/app/api/organizations/[organizationId]/companies/[companyId]/site/route";
import { POST as PREVIEW } from "@/app/api/organizations/[organizationId]/companies/[companyId]/site/preview/route";
import { snowCompany } from "@/server/services/dfy/__fixtures__/sample-sites";
import {
  applySectionsToBlocks,
  blocksToSections,
  blockTemplate,
  cleanBlockHref,
  cleanSocial,
  CUSTOM_BLOCK_TYPES,
  parseSiteBlocks,
  parseVideoUrl,
  sectionsToBlocks,
  SITE_BLOCK_LIMITS,
  type SiteBlock,
} from "@/server/services/dfy/site-blocks";
import {
  buildSiteFacts,
  defaultSitePagesSettings,
  factsUsed,
  parseSiteContent,
  parseSiteSections,
  SITE_CONTENT_VERSION,
  SITE_SECTION_IDS,
  siteBlocks,
  templateSiteCopy,
  type SiteContent,
} from "@/server/services/dfy/site-content";
import { generateSite, setSiteStatus, updateSiteEdits } from "@/server/services/dfy/site-generator";
import { parseCustomPages, parseSiteMenu } from "@/server/services/dfy/site-blocks";
import { findSitePage, sitePages, siteSitemapXml } from "@/server/services/dfy/site-pages";
import { loadPublishedSitePage } from "@/server/services/dfy/site-public";
import { renderSiteSubpage } from "@/server/services/dfy/site-render";
import { renderSitePage } from "@/server/services/dfy/site-render";
import { EMBED_SANDBOX } from "@/server/services/dfy/site-render-blocks";

const ORG = "org-1";
const opts = { url: "https://pages.crankleads.com/northshore", formKey: "evpk_0123456789abcdef0123456789abcdef", bookingUrl: null, turnstileSiteKey: null, creditUrl: null };

function content(blocks: unknown[] | null, settings: Partial<SiteContent["settings"]> = {}): SiteContent {
  const facts = buildSiteFacts(snowCompany);
  return {
    version: SITE_CONTENT_VERSION,
    mode: "full",
    facts,
    factsUsed: factsUsed(facts),
    copy: templateSiteCopy(facts, "full"),
    copySource: "template",
    copyNotes: [],
    edits: {},
    settings: { showPrices: true, stockPhoto: true, theme: "auto", color: null, sections: parseSiteSections(null), pages: defaultSitePagesSettings(), blocks: parseSiteBlocks(blocks), customPages: [], menu: null, ...settings },
    copyNote: null,
    stockPhoto: null,
    generatedAt: "2026-11-29T12:00:00.000Z",
  };
}

const at = (html: string, needle: string) => html.indexOf(needle);

describe("cleaning untrusted values", () => {
  it("links: http(s), tel, mailto and #anchors only", () => {
    expect(cleanBlockHref("example.com/about")).toBe("https://example.com/about");
    expect(cleanBlockHref("http://example.com")).toBe("http://example.com/");
    expect(cleanBlockHref("tel:(705) 555-0100")).toBe("tel:7055550100");
    expect(cleanBlockHref("mailto:sam@example.com")).toBe("mailto:sam@example.com");
    expect(cleanBlockHref("#quote")).toBe("#quote");
    for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<b>", "vbscript:x", "mailto:a@b.com?bcc=x@y.com", "tel:abc", "#bad anchor", "localhost", "ftp://example.com"]) {
      expect(cleanBlockHref(bad)).toBeNull();
    }
  });

  it("videos: YouTube and Vimeo links reduce to an id; anything else is refused", () => {
    expect(parseVideoUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10")).toEqual({ provider: "youtube", videoId: "dQw4w9WgXcQ" });
    expect(parseVideoUrl("youtu.be/dQw4w9WgXcQ")).toEqual({ provider: "youtube", videoId: "dQw4w9WgXcQ" });
    expect(parseVideoUrl("https://youtube.com/shorts/dQw4w9WgXcQ")).toEqual({ provider: "youtube", videoId: "dQw4w9WgXcQ" });
    expect(parseVideoUrl("https://vimeo.com/76979871")).toEqual({ provider: "vimeo", videoId: "76979871" });
    expect(parseVideoUrl("https://evil.example/watch?v=dQw4w9WgXcQ")).toBeNull();
    expect(parseVideoUrl("https://youtube.com/watch?v=short")).toBeNull();
  });

  it("social links must be on that network's own site", () => {
    expect(cleanSocial({ network: "instagram", url: "instagram.com/northshore" })).toEqual({ network: "instagram", url: "https://instagram.com/northshore" });
    expect(cleanSocial({ network: "facebook", url: "http://www.facebook.com/northshore" })).toEqual({ network: "facebook", url: "https://www.facebook.com/northshore" });
    expect(cleanSocial({ network: "facebook", url: "https://facebook.com.evil.example/x" })).toBeNull();
    expect(cleanSocial({ network: "myspace", url: "https://myspace.com/x" })).toBeNull();
  });
});

describe("parsing the block list", () => {
  it("null stays null; every built-in section appears exactly once; empty blocks are dropped", () => {
    expect(parseSiteBlocks(null)).toBeNull();
    expect(parseSiteBlocks("nope")).toBeNull();
    const blocks = parseSiteBlocks([
      { type: "section", section: "faqs", hidden: true },
      { type: "section", section: "faqs" },
      { type: "section", section: "hero" },
      { id: "intro", type: "text", heading: "Hello", body: "Line one\nLine two\n\n\n\nNext" },
      { id: "empty", type: "gallery", images: [{ url: "http://insecure.example/a.jpg" }] },
      { id: "vid", type: "video", url: "https://example.com/not-a-video" },
      { type: "mystery" },
    ])!;
    expect(blocks.map((b) => b.id)).toEqual(["s-faqs", "intro", ...SITE_SECTION_IDS.filter((s) => s !== "faqs").map((s) => `s-${s}`)]);
    expect(blocks[0]).toEqual({ id: "s-faqs", type: "section", section: "faqs", hidden: true });
    expect(blocks[1]).toMatchObject({ type: "text", body: "Line one\nLine two\n\nNext", tone: "plain", hidden: false });
  });

  it("ids: kept when valid and unique, else a fresh one; never an s- id for a custom block", () => {
    const blocks = parseSiteBlocks([
      { id: "same", type: "text", body: "a" },
      { id: "same", type: "text", body: "b" },
      { id: "s-services", type: "text", body: "c" },
      { id: "<script>", type: "text", body: "d" },
    ])!;
    const ids = blocks.filter((b) => b.type !== "section").map((b) => b.id);
    expect(ids[0]).toBe("same");
    expect(new Set(ids).size).toBe(4);
    expect(ids.slice(1).every((id) => /^blk-\d+$/.test(id))).toBe(true);
  });

  it("caps: blocks, images, buttons, embed size and height", () => {
    const many = Array.from({ length: SITE_BLOCK_LIMITS.blocks + 5 }, (_, i) => ({ id: `t-${i}xx`, type: "text", body: `${i}` }));
    expect(parseSiteBlocks(many)!.filter((b) => b.type !== "section")).toHaveLength(SITE_BLOCK_LIMITS.blocks);
    const [g] = parseSiteBlocks([{ id: "gal", type: "gallery", images: Array.from({ length: 40 }, (_, i) => ({ url: `https://img.example/${i}.jpg` })) }])!;
    expect(g.type === "gallery" && g.images).toHaveLength(SITE_BLOCK_LIMITS.galleryImages);
    const [e] = parseSiteBlocks([{ id: "emb", type: "embed", html: "x".repeat(50_000), height: 99_999 }])!;
    expect(e).toMatchObject({ height: SITE_BLOCK_LIMITS.embedHeightMax });
    expect(e.type === "embed" && e.html.length).toBe(SITE_BLOCK_LIMITS.embedHtml);
  });

  it("every template the editor adds parses (some need filling in first)", () => {
    const filled: Record<string, Record<string, unknown>> = {
      gallery: { images: [{ url: "https://img.example/a.jpg", alt: "Driveway" }] },
      video: { url: "https://youtu.be/dQw4w9WgXcQ" },
      testimonials: { items: [{ quote: "Great job.", name: "Pat" }] },
      embed: { html: "<p>hi</p>" },
      beforeafter: { before: { url: "https://img.example/b.jpg", alt: "" }, after: { url: "https://img.example/a.jpg", alt: "" } },
      logos: { images: [{ url: "https://img.example/l.png", alt: "WSIB" }] },
      map: { address: "Barrie, ON" },
    };
    for (const type of CUSTOM_BLOCK_TYPES) {
      const [b] = parseSiteBlocks([{ ...blockTemplate(type, `new-${type.replace("_", "-")}`), ...filled[type] }])!;
      expect(b, type).toMatchObject({ type, id: `new-${type.replace("_", "-")}` });
    }
  });

  it("sections and blocks stay in step both ways", () => {
    const blocks = parseSiteBlocks([{ type: "section", section: "reviews", hidden: true }, { id: "note", type: "text", body: "x" }])!;
    expect(blocksToSections(blocks)[0]).toEqual({ id: "reviews", hidden: true });
    // The old Sections list reorders the built-ins in their own slots; the text block stays second.
    const moved = applySectionsToBlocks(blocks, [{ id: "faqs", hidden: false }, { id: "reviews", hidden: false }]);
    expect(moved.map((b) => b.id).slice(0, 3)).toEqual(["s-faqs", "note", "s-reviews"]);
    expect(sectionsToBlocks(parseSiteSections(null)).map((b) => b.id)).toEqual(SITE_SECTION_IDS.map((s) => `s-${s}`));
  });
});

describe("drawing blocks", () => {
  const all: unknown[] = [
    { type: "section", section: "services" },
    { id: "intro", type: "text", heading: "Family run since day one", body: "We plow.\nWe salt." },
    { id: "split", type: "image_text", heading: "Our trucks", body: "Two plows.", image: { url: "https://img.example/truck.jpg", alt: "Plow truck" }, imageSide: "right", button: { label: "Call us", href: "tel:+17055550100" } },
    { id: "gal", type: "gallery", heading: "Last winter", images: [{ url: "https://img.example/1.jpg", alt: "Cleared lot" }] },
    { id: "vid", type: "video", heading: "Watch us work", url: "https://youtu.be/dQw4w9WgXcQ", caption: "Night shift" },
    { id: "cta", type: "cta", tone: "brand", heading: "Book before the first snow", button: { label: "Get a quote", href: "#quote" } },
    { id: "says", type: "testimonials", heading: "What neighbours say", items: [{ quote: "Always there by 6.", name: "Pat L.", detail: "Barrie" }] },
    { id: "btns", type: "buttons", items: [{ label: "Our Facebook", href: "https://facebook.com/x", style: "secondary" }] },
    { id: "contact", type: "contact", heading: "Find us", mapQuery: "Barrie, ON", socials: [{ network: "instagram", url: "https://instagram.com/x" }] },
    { id: "code", type: "embed", heading: "Our calendar", html: '<script>alert(document.cookie)</script><p class="x">"hi"</p>', height: 300 },
  ];

  it("renders each type in order, between the hero and the quote form, in every look", () => {
    for (const theme of ["bold", "clean", "classic"] as const) {
      const html = renderSitePage(content(all, { theme }), opts);
      const order = ["b-intro", "b-split", "b-gal", "b-vid", "b-cta", "b-says", "b-btns", "b-contact", "b-code"].map((id) => at(html, `id="${id}"`));
      expect(order.every((p) => p > 0), theme).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(at(html, 'id="services-title"')).toBeLessThan(order[0]);
      expect(at(html, 'id="quote-title"')).toBeGreaterThan(order[order.length - 1]);
      expect(html).toContain(".blk-split{");
    }
  });

  it("text is escaped, video and map come from their providers, the CTA points at the form", () => {
    const html = renderSitePage(content(all), opts);
    expect(html).toContain("<p>We plow.<br>We salt.</p>");
    expect(html).toContain('src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"');
    expect(html).toContain('src="https://www.google.com/maps?q=Barrie%2C%20ON&amp;output=embed"');
    expect(html).toMatch(/class="section flow blk blk--cta tone-brand"[\s\S]*?href="#quote"/);
    expect(html).toContain('<img src="https://img.example/truck.jpg" alt="Plow truck"');
    expect(html).toContain('href="tel:+17055550100"');
    expect(html).toContain('href="https://instagram.com/x" rel="noopener me" target="_blank">Instagram</a>');
  });

  it("embed code is only ever inside a sandboxed srcdoc iframe, escaped, without same-origin", () => {
    const html = renderSitePage(content(all), opts);
    expect(html).not.toContain("<script>alert(document.cookie)</script>");
    expect(html).toContain(`sandbox="${EMBED_SANDBOX}" srcdoc="&lt;script&gt;alert(document.cookie)&lt;/script&gt;&lt;p class=&quot;x&quot;&gt;&quot;hi&quot;&lt;/p&gt;"`);
    expect(EMBED_SANDBOX).not.toContain("allow-same-origin");
    expect(EMBED_SANDBOX).not.toContain("allow-top-navigation");
    expect(html).toContain('style="height:300px"');
  });

  it("owner text can't break out of the page", () => {
    const html = renderSitePage(content([{ id: "evil", type: "text", heading: '<img src=x onerror=alert(1)>', body: '"><script>x()</script>' }, { id: "btn", type: "buttons", items: [{ label: "<b>Go</b>", href: "javascript:alert(1)" }, { label: "Ok", href: "https://ok.example" }] }]), opts);
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<script>x()");
    expect(html).not.toContain("javascript:");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("hidden blocks and hidden sections are left out; #quote buttons vanish on a page with no way to reach us", () => {
    const html = renderSitePage(content([{ id: "gone", type: "text", body: "secret", hidden: true }, { type: "section", section: "services", hidden: true }]), opts);
    expect(html).not.toContain("secret");
    expect(html).not.toContain('id="services-title"');
    const bare = content([{ id: "cta1", type: "cta", heading: "Hi", button: { label: "Get a quote", href: "#quote" } }]);
    bare.facts = { ...bare.facts, phoneE164: null, phoneDisplay: null };
    const noQuote = renderSitePage(bare, { ...opts, formKey: null });
    expect(noQuote).toContain('id="b-cta1"');
    expect(noQuote).not.toContain('href="#quote">Get a quote');
  });

  it("the builder's preview marks every block (sections too); the public page doesn't", () => {
    const blocks = [{ type: "section", section: "services" }, { id: "intro", type: "text", body: "x" }];
    const editor = renderSitePage(content(blocks), { ...opts, preview: true, editor: true });
    expect(editor).toContain('<section data-block="s-services" ');
    expect(editor).toContain('data-block="intro"');
    expect(renderSitePage(content(blocks), opts)).not.toContain("data-block=");
  });

  it("a page that was never customised looks exactly as before", () => {
    const old = content(null);
    expect(siteBlocks(old).every((b) => b.type === "section")).toBe(true);
    const viaBlocks = content(sectionsToBlocks(parseSiteSections(null)) as unknown[]);
    expect(renderSitePage(viaBlocks, opts)).toBe(renderSitePage(old, opts));
  });
});

// ── Saving ──────────────────────────────────────────────────────────────────

function seed(role: string | null = "owner") {
  db = createFakeDb(
    {
      organization_memberships: role ? [{ id: "m1", organization_id: ORG, profile_id: "u1", role }] : [],
      profiles: [{ id: "u1", email: "o@example.com" }],
      organizations: [{ id: ORG, platform_brand: "crankleads", crankleads_tier: "close", subscription_status: "active" }],
      companies: [
        {
          id: "c1",
          organization_id: ORG,
          ...snowCompany.company,
          industry_pack: { id: "property-maintenance-snow", version: 1, appliedAt: "", recipes: [] },
          online_booking_settings: {},
          quote_public_base_url: null,
        },
      ],
      service_catalog_items: snowCompany.catalog.map((item, i) => ({ id: `item-${i}`, organization_id: ORG, company_id: "c1", active: true, ...item })),
      public_form_keys: [],
      company_sites: [],
    },
    { company_sites: [["slug"], ["company_id"]] },
  );
  user = { id: "u1" };
}

const ctx = { params: { organizationId: ORG, companyId: "c1" } };
const req = (method: string, body?: unknown) =>
  new Request(`http://test/api/organizations/${ORG}/companies/c1/site`, { method, body: body ? JSON.stringify(body) : undefined, headers: { "content-type": "application/json" } });
const stored = () => parseSiteContent(db.tables.company_sites[0].content)!;

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  seed();
});

describe("saving blocks", () => {
  it("cleans what it saves, keeps sections in step, survives a rebuild, and null resets", async () => {
    await generateSite(db.client, "c1");
    await updateSiteEdits(db.client, "c1", {
      blocks: [{ type: "section", section: "faqs", hidden: true }, { id: "intro", type: "text", heading: "Hi", body: "There" }, { id: "bad", type: "buttons", items: [{ label: "x", href: "javascript:1" }] }],
    });
    let c = stored();
    expect(c.settings.blocks!.map((b: SiteBlock) => b.id).slice(0, 2)).toEqual(["s-faqs", "intro"]);
    expect(c.settings.blocks!.some((b) => b.id === "bad")).toBe(false);
    expect(c.settings.sections[0]).toEqual({ id: "faqs", hidden: true });

    // The old Sections list still works and moves only the built-ins.
    await updateSiteEdits(db.client, "c1", { sections: [{ id: "services", hidden: false }] });
    c = stored();
    expect(c.settings.blocks!.map((b) => b.id).slice(0, 2)).toEqual(["s-services", "intro"]);

    await generateSite(db.client, "c1");
    expect(stored().settings.blocks!.some((b) => b.id === "intro")).toBe(true);

    await updateSiteEdits(db.client, "c1", { blocks: null });
    expect(stored().settings.blocks).toBeNull();
  });

  it("through the route: owners save, bad shapes are refused, staff can't", async () => {
    await POST(req("POST", { action: "generate" }), ctx);
    const ok = await PATCH(req("PATCH", { blocks: [{ id: "intro", type: "text", body: "Hello" }] }), ctx);
    expect(ok.status).toBe(200);
    expect(stored().settings.blocks!.find((b) => b.id === "intro")).toMatchObject({ body: "Hello" });
    expect((await PATCH(req("PATCH", { blocks: "nope" }), ctx)).status).toBe(400);
    expect((await PATCH(req("PATCH", { blocks: Array.from({ length: 61 }, () => ({ type: "text", body: "x" })) }), ctx)).status).toBe(400);
    seed("member");
    expect((await PATCH(req("PATCH", { blocks: [] }), ctx)).status).toBe(403);
  });
});

describe("the builder's live preview", () => {
  const previewReq = (body: unknown) =>
    new Request(`http://test/api/organizations/${ORG}/companies/c1/site/preview`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

  it("draws the unsaved blocks with editor markers and stores nothing", async () => {
    await POST(req("POST", { action: "generate" }), ctx);
    const before = JSON.stringify(db.tables.company_sites[0].content);
    const res = await PREVIEW(previewReq({ blocks: [{ id: "draft-1", type: "text", heading: "Draft heading", body: "x" }, { id: "bad", type: "embed", html: "" }] }), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const html = (await res.json()).data.html as string;
    expect(html).toContain('data-block="draft-1"');
    expect(html).toContain("Draft heading");
    expect(html).toContain('<section data-block="s-services" ');
    expect(html).not.toContain('data-block="bad"');
    expect(JSON.stringify(db.tables.company_sites[0].content)).toBe(before);
  });

  it("owners and admins only; no page yet is a 404", async () => {
    expect((await PREVIEW(previewReq({ blocks: [] }), ctx)).status).toBe(404);
    await POST(req("POST", { action: "generate" }), ctx);
    expect((await PREVIEW(previewReq({ blocks: "x" }), ctx)).status).toBe(400);
    seed("member");
    expect((await PREVIEW(previewReq({ blocks: [] }), ctx)).status).toBe(403);
  });
});

// ── The owner's pages and the menu ──────────────────────────────────────────

describe("pages and menu (model)", () => {
  it("pages: title required, clean ids and addresses, only custom blocks, capped", () => {
    const pages = parseCustomPages([
      { id: "p-about", title: "About us", blocks: [{ type: "section", section: "services" }, { id: "t1x", type: "text", body: "Hi" }] },
      { id: "p-about", title: "About us", path: "About Us!" },
      { title: "" },
      { id: "<bad>", title: "Careers & jobs", description: "We're hiring.", showQuote: false, hidden: true },
      ...Array.from({ length: 20 }, (_, i) => ({ title: `Page ${i}` })),
    ]);
    expect(pages).toHaveLength(SITE_BLOCK_LIMITS.pages);
    expect(pages[0]).toMatchObject({ id: "p-about", path: "about-us", showQuote: true, hidden: false });
    expect(pages[0].blocks.map((b) => b.type)).toEqual(["text"]);
    expect(pages[1].id).not.toBe("p-about");
    expect(pages[1].path).toBe("about-us-2");
    expect(pages[2]).toMatchObject({ path: "careers-and-jobs", showQuote: false, hidden: true, description: "We're hiring." });
  });

  it("menu: null is no menu; links to missing pages and unsafe links are dropped", () => {
    const pages = parseCustomPages([{ id: "p-about", title: "About" }]);
    expect(parseSiteMenu(null, pages)).toBeNull();
    const menu = parseSiteMenu(
      [
        { kind: "home", label: "Home" },
        { kind: "page", label: "About", pageId: "p-about" },
        { kind: "page", label: "Gone", pageId: "p-gone" },
        { kind: "link", label: "Quote", href: "#quote" },
        { kind: "link", label: "Bad", href: "javascript:alert(1)" },
        { kind: "home", label: "" },
      ],
      pages,
    )!;
    expect(menu.map((m) => m.label)).toEqual(["Home", "About", "Quote"]);
    expect(new Set(menu.map((m) => m.id)).size).toBe(3);
  });

  it("generated pages keep their addresses; an owner page that clashes gets -2; hidden pages aren't served", () => {
    const c = content(null, {
      customPages: parseCustomPages([
        { id: "p-clash", title: "Roof snow removal" },
        { id: "p-hidden", title: "Secret", hidden: true },
        { id: "p-about", title: "About us" },
      ]),
    });
    const pages = sitePages(c);
    const service = pages.find((p) => p.kind === "service" && p.label === "Roof snow removal")!;
    expect(service.path).toBe("roof-snow-removal");
    expect(pages.find((p) => p.kind === "custom" && p.page.id === "p-clash")!.path).toBe("roof-snow-removal-2");
    expect(findSitePage(c, "secret")).toBeNull();
    expect(findSitePage(c, "about-us")).toMatchObject({ kind: "custom", label: "About us" });
    expect(siteSitemapXml(c, "https://x.example/n", null)).toContain("<loc>https://x.example/n/about-us</loc>");
    // A price page has no generated pages, but the owner's own pages still show.
    expect(sitePages({ ...c, mode: "price_page" }).map((p) => p.kind)).toEqual(["custom", "custom"]);
  });
});

describe("pages and menu (drawing)", () => {
  const pages = parseCustomPages([
    { id: "p-about", title: "About us", description: "Our story.", blocks: [{ id: "story", type: "text", heading: "Since 2009", body: "Family run." }, { id: "go-now", type: "cta", heading: "Ready?", button: { label: "Get a quote", href: "#quote" } }] },
    { id: "p-noform", title: "Gallery", showQuote: false, blocks: [{ id: "cta2", type: "cta", heading: "Like it?", button: { label: "Get a quote", href: "#quote" } }] },
    { id: "p-hidden", title: "Secret", hidden: true },
  ]);
  const menu = parseSiteMenu(
    [
      { kind: "home", label: "Home" },
      { kind: "page", label: "About", pageId: "p-about" },
      { kind: "page", label: "Secret", pageId: "p-hidden" },
      { kind: "link", label: "Reviews", href: "#reviews-title" },
      { kind: "link", label: "Facebook", href: "https://facebook.com/x" },
    ],
    pages,
  );
  const c = content(null, { customPages: pages, menu });

  it("an owner page: header with breadcrumb, its blocks, the quote form, its own meta", () => {
    const entry = findSitePage(c, "about-us")!;
    const html = renderSiteSubpage(c, opts, entry);
    expect(html).toContain("<title>About us | Northshore");
    expect(html).toContain('<meta name="description" content="Our story.">');
    expect(html).toContain('<link rel="canonical" href="https://pages.crankleads.com/northshore/about-us">');
    expect(html).toMatch(/<h1[^>]*>About us<\/h1>/);
    expect(html).toContain('id="b-story"');
    expect(html).toContain('id="quote-title"');
    expect(html).toContain('href="#quote">Get a quote');
  });

  it("without its own form, a quote button goes to the home page's form", () => {
    const html = renderSiteSubpage(c, opts, findSitePage(c, "gallery")!);
    expect(html).not.toContain('id="quote-title"');
    expect(html).toContain('href="https://pages.crankleads.com/northshore#quote">Get a quote');
  });

  it("the menu: on every page, current page marked, hidden pages left out, anchors go home from other pages", () => {
    const home = renderSitePage(c, opts);
    expect(home).toContain('<nav class="menu" aria-label="Site menu">');
    expect(home).toContain('<a href="https://pages.crankleads.com/northshore" aria-current="page">Home</a>');
    expect(home).toContain('<a href="https://pages.crankleads.com/northshore/about-us">About</a>');
    expect(home).not.toContain(">Secret</a>");
    expect(home).toContain('<a href="#reviews-title">Reviews</a>');
    expect(home).toContain('<a href="https://facebook.com/x" rel="noopener">Facebook</a>');
    const about = renderSiteSubpage(c, opts, findSitePage(c, "about-us")!);
    expect(about).toContain('<a href="https://pages.crankleads.com/northshore/about-us" aria-current="page">About</a>');
    expect(about).toContain('<a href="https://pages.crankleads.com/northshore#reviews-title">Reviews</a>');
    // A service page gets the menu too.
    const service = renderSiteSubpage(c, opts, sitePages(c).find((p) => p.kind === "service")!);
    expect(service).toContain('class="menu"');
    // No menu: nothing changes.
    expect(renderSitePage(content(null), opts)).not.toContain('class="menu"');
  });
});

describe("pages and menu (saving, serving, preview)", () => {
  it("saved, served at their address once published, and a deleted page leaves the menu", async () => {
    await generateSite(db.client, "c1");
    await updateSiteEdits(db.client, "c1", {
      customPages: [{ id: "p-about", title: "About us", blocks: [{ id: "story", type: "text", body: "Family run." }] }],
      menu: [{ kind: "home", label: "Home" }, { kind: "page", label: "About", pageId: "p-about" }],
    });
    expect(stored().settings.customPages[0]).toMatchObject({ path: "about-us" });
    expect(stored().settings.menu).toHaveLength(2);
    await setSiteStatus(db.client, "c1", "published");
    const slug = String(db.tables.company_sites[0].slug);
    const served = await loadPublishedSitePage(slug, db.client, { kind: "page", path: "about-us" });
    expect(served?.html).toContain("Family run.");
    expect(await loadPublishedSitePage(slug, db.client, { kind: "page", path: "nope" })).toBeNull();

    // Blocks still survive regenerating, pages too.
    await generateSite(db.client, "c1");
    expect(stored().settings.customPages).toHaveLength(1);

    await updateSiteEdits(db.client, "c1", { customPages: [] });
    expect(stored().settings.customPages).toEqual([]);
    expect(stored().settings.menu).toEqual([expect.objectContaining({ kind: "home" })]);
  });

  it("the preview draws one of the draft's pages, hidden or not", async () => {
    await POST(req("POST", { action: "generate" }), ctx);
    const r = (body: unknown) =>
      PREVIEW(new Request(`http://test/api/organizations/${ORG}/companies/c1/site/preview`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }), ctx);
    const res = await r({ blocks: [], customPages: [{ id: "p-wip", title: "Work in progress", hidden: true, blocks: [{ id: "wip", type: "text", body: "Draft" }] }], page: "p-wip" });
    expect(res.status).toBe(200);
    const html = (await res.json()).data.html as string;
    expect(html).toContain('data-block="wip"');
    expect(html).toMatch(/<h1[^>]*>Work in progress<\/h1>/);
    expect((await r({ blocks: [], page: "p-missing" })).status).toBe(404);
  });
});

describe("editing text on the page (server)", () => {
  it("the preview marks every editable text; the public page doesn't", () => {
    const c = content([{ type: "section", section: "faqs" }, { type: "section", section: "steps" }, { type: "section", section: "services" }, { type: "section", section: "about" }, { id: "intro", type: "text", heading: "Hi", body: "One\nTwo" }, { id: "quotes", type: "testimonials", items: [{ quote: "Great", name: "Pat" }] }, { id: "go-now", type: "cta", heading: "Go", button: { label: "Get a quote", href: "#quote" } }]);
    const editor = renderSitePage(c, { ...opts, preview: true, editor: true });
    for (const target of ["headline", "subhead", "about", "titles.faqs", "titles.steps", "titles.services", "titles.about", "faqs.0.question", "faqs.0.answer", "steps.0.title", "block.intro.heading", "block.quotes.items.0.quote", "block.quotes.items.0.name", "block.go-now.button.label"]) {
      expect(editor, target).toContain(`data-edit="${target}"`);
    }
    expect(editor).toContain('data-edit="block.intro.body" data-multi');
    expect(editor).toMatch(/data-edit="serviceBlurbs\.[a-z_]+"/);
    expect(editor).toContain("<details open>");
    expect(renderSitePage(c, opts)).not.toContain("data-edit");
  });

  it("section headings: the owner's, else ours; saved whole from the builder, cleaned", async () => {
    const c = content(null);
    c.edits = { titles: { services: "What we do" } };
    expect(renderSitePage(c, opts)).toContain('<h2 id="services-title">What we do</h2>');
    await generateSite(db.client, "c1");
    await updateSiteEdits(db.client, "c1", {
      edits: { headline: "  Snow gone  ", titles: { faqs: "Good to know", hero: "nope" }, serviceBlurbs: { not_a_service: "x" }, faqs: [{ question: "Q?", answer: "" }] },
    });
    const e = stored().edits;
    expect(e.headline).toBe("Snow gone");
    expect(e.titles).toEqual({ faqs: "Good to know" });
    expect(e.serviceBlurbs).toEqual({});
    expect(e.faqs).toBeUndefined(); // an empty answer can't be saved
  });

  it("the preview uses the draft's edits", async () => {
    await POST(req("POST", { action: "generate" }), ctx);
    const res = await PREVIEW(
      new Request(`http://test/api/organizations/${ORG}/companies/c1/site/preview`, { method: "POST", body: JSON.stringify({ blocks: [], edits: { headline: "Draft headline" } }), headers: { "content-type": "application/json" } }),
      ctx,
    );
    expect((await res.json()).data.html).toContain(">Draft headline</h1>");
  });
});

describe("sizing and layout", () => {
  it("parses only valid layout fields, per type", async () => {
    const { parseBlockLayout } = await import("@/server/services/dfy/site-blocks");
    expect(parseBlockLayout({ width: "full", align: "center", space: 999, minHeight: 500, bgColor: "#0A1B2C", bgImage: "https://img.example/a b.jpg", ink: "light", columns: 9, split: 10 }, "gallery")).toEqual({
      width: "full",
      align: "center",
      space: 240,
      minHeight: 500,
      bgColor: "#0a1b2c",
      bgImage: "https://img.example/a%20b.jpg",
      bgDim: 40,
      ink: "light",
      columns: 6,
    });
    expect(parseBlockLayout({ width: "normal", bgColor: "red", bgImage: "javascript:alert(1)", split: 60 }, "image_text")).toEqual({ split: 60 });
    expect(parseBlockLayout({ width: "normal" }, "text")).toBeUndefined();
    expect(parseBlockLayout("x", "text")).toBeUndefined();
  });

  it("draws width, spacing, height, background photo and colour, text colour and columns on the section", () => {
    const html = renderSitePage(
      content([
        { type: "section", section: "services", layout: { width: "narrow", space: 24, bgColor: "#111111" } },
        { id: "gal", type: "gallery", images: [{ url: "https://img.example/1.jpg" }], layout: { width: "full", columns: 4, minHeight: 600, align: "center" } },
        { id: "hero2", type: "text", heading: "Over a photo", layout: { bgImage: "https://img.example/x.jpg?a=1&b=(2)'", bgDim: 60 } },
        { id: "split", type: "image_text", heading: "Split", image: { url: "https://img.example/2.jpg" }, layout: { split: 35 } },
      ]),
      opts,
    );
    expect(html).toMatch(/<section class="section flow lay w-narrow has-bg ink-light" id="services"[^>]* style="padding-top:24px;padding-bottom:24px;background-color:#111111">/);
    expect(html).toMatch(/class="section flow blk blk--gallery tone-plain lay w-full al-center has-minh cols-4"[^>]* style="min-height:600px"/);
    expect(html).toContain(`<div class="blk-bg" aria-hidden="true" style="background-image:url('https://img.example/x.jpg?a=1&amp;b=%282%29%27')"><span style="opacity:0.6"></span></div>`);
    expect(html).toMatch(/blk--text tone-plain lay has-bg ink-light/);
    expect(html).toMatch(/lay has-split"[^>]* style="--split:35%"/);
  });

  it("the old Sections list keeps a section's layout when it moves it", () => {
    const blocks = parseSiteBlocks([{ type: "section", section: "faqs", layout: { width: "wide" } }])!;
    const moved = applySectionsToBlocks(blocks, [{ id: "services", hidden: false }, { id: "faqs", hidden: false }]);
    expect(moved.find((b) => b.id === "s-faqs")).toMatchObject({ layout: { width: "wide" } });
  });
});

describe("effects", () => {
  it("parses animations, shadows, hover zoom (photo blocks only) and parallax (with a background photo only)", async () => {
    const { parseBlockLayout } = await import("@/server/services/dfy/site-blocks");
    expect(parseBlockLayout({ animate: "rise", shadow: "soft", hoverZoom: true, parallax: true }, "gallery")).toEqual({ animate: "rise", shadow: "soft", hoverZoom: true });
    expect(parseBlockLayout({ animate: "none", hoverZoom: true, parallax: true, bgImage: "https://img.example/a.jpg" }, "text")).toEqual({ animate: "none", parallax: true, bgImage: "https://img.example/a.jpg", bgDim: 40 });
    expect(parseBlockLayout({ animate: "spin", shadow: "huge" }, "text")).toBeUndefined();
  });

  it("puts effect classes on blocks, the site default on every block without its own, and the reveal script on the public page only", () => {
    const c = content(
      [
        { type: "section", section: "services" },
        { id: "gal", type: "gallery", images: [{ url: "https://img.example/1.jpg" }], layout: { animate: "zoom", hoverZoom: true, shadow: "strong" } },
        { id: "calm", type: "text", body: "No motion", layout: { animate: "none" } },
        { id: "bgp", type: "text", body: "Parallax", layout: { bgImage: "https://img.example/x.jpg", parallax: true } },
      ],
      { design: { animate: "rise" } },
    );
    const html = renderSitePage(c, opts);
    expect(html).toMatch(/<section class="section flow fx-rise" id="services"/);
    expect(html).toMatch(/blk--gallery tone-plain lay fx-zoom fx-hoverzoom fx-shadow-strong/);
    expect(html).toMatch(/blk--text tone-plain lay"[^>]*id="b-calm"/);
    expect(html).toMatch(/blk--text tone-plain lay fx-rise fx-parallax has-bg/);
    expect(html).toContain('document.documentElement.classList.add("fx-on")');
    expect(html).toContain("prefers-reduced-motion: reduce");
    expect(renderSitePage(c, { ...opts, preview: true, editor: true })).not.toContain('classList.add("fx-on")');
    expect(renderSitePage(content(null), opts)).not.toContain('classList.add("fx-on")');
  });
});

describe("dividers and more animations", () => {
  it("parses dividers (known shapes, clamped height, flip), stagger and the new animations", async () => {
    const { parseBlockLayout } = await import("@/server/services/dfy/site-blocks");
    expect(
      parseBlockLayout({ dividerTop: { shape: "wave", height: 999, flip: true }, dividerBottom: { shape: "zigzag", height: 3 }, stagger: true, animate: "clip" }, "gallery"),
    ).toEqual({ dividerTop: { shape: "wave", height: 200, flip: true }, dividerBottom: { shape: "zigzag", height: 16 }, stagger: true, animate: "clip" });
    expect(parseBlockLayout({ dividerTop: { shape: "<svg>" }, dividerBottom: "wave", animate: "blur" }, "text")).toEqual({ animate: "blur" });
    expect(parseBlockLayout({ dividerBottom: { shape: "slant" } }, "text")).toEqual({ dividerBottom: { shape: "slant", height: 60 } });
  });

  it("cuts the block's background into the shape and pulls it over its neighbours", () => {
    const html = renderSitePage(
      content([
        { id: "above", type: "text", body: "Above" },
        { id: "wavy", type: "text", body: "Wavy", tone: "brand", layout: { dividerTop: { shape: "slant", height: 40 }, dividerBottom: { shape: "wave", height: 80, flip: true } } },
        { id: "below", type: "text", body: "Below", layout: { bgImage: "https://img.example/b.jpg" } },
      ]),
      opts,
    );
    const wavy = /<section[^>]*id="b-wavy"[^>]*>/.exec(html)?.[0] ?? "";
    expect(wavy).toContain("has-div");
    expect(wavy).toContain("-webkit-mask-image:linear-gradient(#000,#000),url('data:image/svg+xml,");
    expect(wavy).toContain("mask-size:100% calc(100% - 120px + 2px),100% 40px,100% 80px");
    expect(wavy).toMatch(/margin-top:-40px/);
    expect(wavy).toMatch(/margin-bottom:-80px/);
    expect(wavy).not.toMatch(/[<>"]svg|<path/); // the SVG is URL-encoded inside the attribute
    const above = /<section[^>]*id="b-above"[^>]*>/.exec(html)?.[0] ?? "";
    expect(above).toContain("border-bottom:40px solid transparent;--bb:40px");
    const below = /<section[^>]*id="b-below"[^>]*>/.exec(html)?.[0] ?? "";
    expect(below).toContain("border-top:80px solid transparent;--bt:80px");
    // The mask's paths are only ours: decoding it gives back an SVG made of the known shape.
    const url = /url\('data:image\/svg\+xml,([^']+)'\)/.exec(wavy)?.[1] ?? "";
    expect(decodeURIComponent(url)).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 1200 100" preserveAspectRatio="none"><g transform="translate\(0 100\) scale\(1 -1\)"><path d="M0 0H1200V0L0 100Z"\/><\/g><\/svg>$/);
  });

  it("leaves pages without dividers exactly as before", async () => {
    const { stitchDividers } = await import("@/server/services/dfy/site-render-blocks");
    const parts = ['<section class="a">x</section>', '<div class="b" style="color:red">y</div>'];
    expect(stitchDividers(parts)).toBe(parts);
    expect(stitchDividers(['<section style="--divb:30px;border-bottom:30px solid transparent">a</section>', '<footer class="q">b</footer>'])).toEqual([
      '<section style="--divb:30px;border-bottom:30px solid transparent;margin-bottom:-30px">a</section>',
      '<footer class="q" style="border-top:30px solid transparent;--bt:30px">b</footer>',
    ]);
  });

  it("puts stagger and the new animations on blocks, and site-wide speed in the design CSS", async () => {
    const html = renderSitePage(
      content(
        [
          { id: "gal", type: "gallery", images: [{ url: "https://img.example/1.jpg" }], layout: { stagger: true, animate: "none" } },
          { id: "wipe", type: "text", body: "Wipe", layout: { animate: "clip" } },
        ],
        { design: { animate: "flip", animSpeed: "slow" } },
      ),
      opts,
    );
    expect(html).toMatch(/blk--gallery tone-plain lay fx-stagger/);
    expect(html).toMatch(/blk--text tone-plain lay fx-clip/);
    expect(html).toContain("--fx-dur:1.1s");
    expect(html).toContain(".fx-drop,.fx-stagger\")");
    expect(html).toContain('classList.add("fx-on")');
    const { parseSiteDesign } = await import("@/lib/site-design");
    expect(parseSiteDesign({ animate: "drop", animSpeed: "fast" })).toEqual({ animate: "drop", animSpeed: "fast" });
    expect(parseSiteDesign({ animate: "spin", animSpeed: "warp" })).toBeUndefined();
  });
});

describe("background art", () => {
  it("parses the kind, up to three hex colours and the speed", async () => {
    const { parseBlockLayout } = await import("@/server/services/dfy/site-blocks");
    expect(parseBlockLayout({ art: { kind: "blobs", colors: ["#0F172A", "red", "#38bdf8", "#111111", "#222222"], speed: "slow" } }, "text")).toEqual({
      art: { kind: "blobs", colors: ["#0f172a", "#38bdf8", "#111111"], speed: "slow" },
    });
    expect(parseBlockLayout({ art: { kind: "particles", colors: "nope", speed: "warp" } }, "text")).toEqual({ art: { kind: "particles" } });
    expect(parseBlockLayout({ art: { kind: "<script>" } }, "text")).toBeUndefined();
  });

  it("draws the art layer in place of a photo, with a pause button, its styles and script only when used", () => {
    const html = renderSitePage(
      content([
        { id: "night", type: "cta", heading: "Night", layout: { bgImage: "https://img.example/x.jpg", art: { kind: "particles", colors: ["#0f172a", "#38bdf8"], speed: "fast" } } },
        { id: "site", type: "text", body: "Site colours", layout: { art: { kind: "waves" } } },
        { id: "cream", type: "text", body: "Cream", layout: { art: { kind: "grain", colors: ["#fef3c7"] } } },
      ]),
      opts,
    );
    const night = /<section[^>]*id="b-night"[^>]*>[\s\S]*?<div class="wrap">/.exec(html)?.[0] ?? "";
    expect(night).toContain("has-art");
    expect(night).toContain("ink-light");
    expect(night).not.toContain("blk-bg");
    expect(night).toContain('<div class="blk-art art-particles" aria-hidden="true" style="--c1:#0f172a;--c2:#38bdf8;--c3:color-mix(in srgb,var(--c1) 55%,#ffffff);--art-k:0.55"><canvas></canvas></div>');
    expect(night).toContain('<button type="button" class="art-pause" aria-pressed="false" aria-label="Pause the background animation"></button>');
    expect(/<section[^>]*id="b-site"/.exec(html)?.[0]).toContain("ink-brand");
    expect(/<section[^>]*id="b-cream"/.exec(html)?.[0]).toContain("ink-dark");
    expect(html).toContain("--c1:var(--p);--c2:var(--a)");
    expect(html).toContain(".art-waves>i{");
    expect(html).toContain("prefers-reduced-motion:reduce){.blk-art");
    expect(html).toContain('querySelectorAll(".has-art")');
    const plain = renderSitePage(content([{ id: "calm", type: "text", body: "Calm" }]), opts);
    expect(plain).not.toContain(".art-waves");
    expect(plain).not.toContain(".has-art");
  });
});

describe("3D and WebGL effects", () => {
  it("parses photo effects only with a background photo and no art; 3D scenes are art kinds", async () => {
    const { parseBlockLayout } = await import("@/server/services/dfy/site-blocks");
    expect(parseBlockLayout({ bgImage: "https://img.example/a.jpg", photoFx: "liquid" }, "text")).toEqual({ bgImage: "https://img.example/a.jpg", bgDim: 40, photoFx: "liquid" });
    expect(parseBlockLayout({ photoFx: "liquid" }, "text")).toBeUndefined();
    expect(parseBlockLayout({ bgImage: "https://img.example/a.jpg", photoFx: "melt" }, "text")).toEqual({ bgImage: "https://img.example/a.jpg", bgDim: 40 });
    expect(parseBlockLayout({ bgImage: "https://img.example/a.jpg", photoFx: "zoom", art: { kind: "globe3d" } }, "text")).toEqual({ bgImage: "https://img.example/a.jpg", bgDim: 40, art: { kind: "globe3d" } });
  });

  it("marks 3D scenes and WebGL photo effects for the loader, which points at the app's bundle", () => {
    const html = renderSitePage(
      content([
        { id: "orb", type: "cta", heading: "Orb", layout: { art: { kind: "blob3d", colors: ["#0f172a", "#38bdf8"] } } },
        { id: "wet", type: "text", body: "Liquid", layout: { bgImage: 'https://img.example/a.jpg?x="><script>', photoFx: "liquid" } },
        { id: "tlt", type: "text", body: "Tilt", layout: { bgImage: "https://img.example/b.jpg", photoFx: "tilt" } },
      ]),
      { ...opts, fxScriptUrl: "https://app.everdoer.com/site-fx/fx.abc123.js" },
    );
    expect(html).toContain('<div class="blk-art art-3d art-blob3d" data-fx="blob3d" aria-hidden="true" style="--c1:#0f172a;--c2:#38bdf8;');
    const wet = /<section[^>]*id="b-wet"[^>]*>[\s\S]*?<div class="wrap">/.exec(html)?.[0] ?? "";
    expect(wet).toContain("pfx-liquid has-art");
    expect(wet).toMatch(/<div class="blk-bg" data-fx="liquid" data-src="https:\/\/img\.example\/a\.jpg\?x=[^"<>]*" aria-hidden="true"><i class="blk-photo" style="background-image:url\('/);
    expect(wet).not.toContain("<script>");
    expect(wet).toContain('class="art-pause"');
    const tlt = /<section[^>]*id="b-tlt"[^>]*>[\s\S]*?<div class="wrap">/.exec(html)?.[0] ?? "";
    expect(tlt).toContain("pfx-tilt");
    expect(tlt).not.toContain("has-art");
    expect(tlt).not.toContain("data-fx");
    expect(tlt).not.toContain("art-pause");
    expect(html).toContain('})({"src":"https://app.everdoer.com/site-fx/fx.abc123.js"});');
    expect(html).toContain("n.hardwareConcurrency<4");
    expect(html).toContain("prefers-reduced-motion: reduce");
  });

  it("keeps the still version when there's no bundle URL, and adds no loader to pages without effects", async () => {
    const { fxLoaderScript } = await import("@/server/services/dfy/site-render-blocks");
    expect(fxLoaderScript("javascript:alert(1)")).toContain('({"src":null})');
    expect(fxLoaderScript('https://x.example/a.js"</script>')).toContain('({"src":null})');
    const plain = renderSitePage(content([{ id: "zzz", type: "text", body: "Plain", layout: { art: { kind: "waves" } } }]), { ...opts, fxScriptUrl: "https://app.everdoer.com/site-fx/fx.abc.js" });
    expect(plain).not.toContain("site-fx/fx.abc.js");
  });

  it("ships the effects bundle the pages point at", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const { SITE_FX_FILE } = await import("@/lib/site-fx-asset");
    expect(readdirSync("public/site-fx")).toEqual([SITE_FX_FILE]);
    const code = readFileSync(`public/site-fx/${SITE_FX_FILE}`, "utf8");
    expect(code).toContain("EvdFx");
    const { createHash } = await import("node:crypto");
    expect(SITE_FX_FILE).toBe(`fx.${createHash("sha256").update(code).digest("hex").slice(0, 12)}.js`);
  });
});

describe("scrolling text, accordion, highlights, tilt and button styles", () => {
  it("parses tickers and accordions, dropping empty items", async () => {
    const blocks = parseSiteBlocks([
      { id: "tick", type: "marquee", items: ["Free estimates", { text: " Insured " }, { text: "" }, 5], separator: "<b>", speed: "warp", size: "small", reverse: true },
      { id: "faqx", type: "accordion", heading: "FAQ", items: [{ title: "Q1", body: "A1" }, { body: "no title" }], openFirst: true },
      { id: "nope", type: "marquee", items: [] },
    ]).filter((b) => b.type !== "section");
    expect(blocks).toEqual([
      { id: "tick", hidden: false, tone: "plain", type: "marquee", heading: "", items: [{ text: "Free estimates" }, { text: "Insured" }], speed: "normal", reverse: true, size: "small", separator: "dot" },
      { id: "faqx", hidden: false, tone: "plain", type: "accordion", heading: "FAQ", items: [{ title: "Q1", body: "A1" }], openFirst: true },
    ]);
  });

  it("draws a seamless, pausable ticker (read out once) and a native accordion", () => {
    const html = renderSitePage(
      content([
        { id: "tick", type: "marquee", items: [{ text: "Free <b>estimates</b>" }, { text: "Insured" }], separator: "star" },
        { id: "faqx", type: "accordion", heading: "FAQ", items: [{ title: "Q1", body: "A1" }, { title: "Q2", body: "" }], openFirst: true },
      ]),
      opts,
    );
    const tick = /<section[^>]*id="b-tick"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
    expect(tick).toContain("has-art");
    expect(tick).toContain("Free &lt;b&gt;estimates&lt;/b&gt;");
    expect(tick).not.toContain("<b>");
    expect(tick.match(/<div class="mq-half"(?! aria-hidden)/g)).toHaveLength(1);
    expect(tick).toContain('<div class="mq-half" aria-hidden="true">');
    expect(tick).toMatch(/--mq-dur:\d+s/);
    expect(tick).toContain('class="art-pause"');
    expect(html).toContain('<details class="acc-item" open><summary><span>Q1</span></summary><div class="acc-body"><p>A1</p></div></details><details class="acc-item"><summary><span>Q2</span></summary></details>');
    expect(html).toContain(".mq-track{display:flex");
    expect(html).toContain("prefers-reduced-motion:reduce){.mq-track{animation:none");
  });

  it("highlights ==words== in headings and text, escaping everything first", () => {
    const html = renderSitePage(
      content([{ id: "hl1", type: "text", heading: "We clear it ==before you wake up==", body: "Plowed ==by 6 am==. ==<img src=x onerror=alert(1)>==" }], { design: { highlight: "box" } }),
      opts,
    );
    expect(html).toContain('We clear it <mark class="hl">before you wake up</mark>');
    expect(html).toContain('Plowed <mark class="hl">by 6 am</mark>.');
    expect(html).toContain('<mark class="hl">&lt;img src=x onerror=alert(1)&gt;</mark>');
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("body[class] .hl{background-image:linear-gradient(var(--a),var(--a))");
  });

  it("adds the tilt script only with tilt, and button styles to the design CSS", async () => {
    const tilted = renderSitePage(content([{ id: "gal", type: "gallery", images: [{ url: "https://img.example/1.jpg" }], layout: { tilt: true } }]), opts);
    expect(tilted).toContain("lay fx-tilt");
    expect(tilted).toContain('querySelectorAll(".fx-tilt")');
    expect(renderSitePage(content([{ id: "gal", type: "gallery", images: [{ url: "https://img.example/1.jpg" }] }]), opts)).not.toContain('querySelectorAll(".fx-tilt")');
    const { parseSiteDesign, designCss } = await import("@/lib/site-design");
    expect(parseSiteDesign({ buttonStyle: "gradient", buttonHover: "shine", highlight: "marker" })).toEqual({ buttonStyle: "gradient", buttonHover: "shine" });
    expect(parseSiteDesign({ buttonStyle: "neon", buttonHover: "spin", highlight: "glitter" })).toBeUndefined();
    const css = designCss({ buttonStyle: "outline", buttonHover: "lift" });
    expect(css).toContain("body[class][class] .btn-accent{background:transparent;color:inherit;border-color:currentColor}");
    expect(css).toContain("body[class] .btn:hover{transform:translateY(-3px)");
  });
});

describe("dividers on blocks without a background", () => {
  it("tints a plain divided block, or keeps the page colour when the block under its shape is tinted, so the shape always shows", () => {
    const html = renderSitePage(
      content([
        { id: "one", type: "text", body: "One", layout: { dividerBottom: { shape: "wave", height: 60 } } },
        { id: "two", type: "text", body: "Two", layout: { dividerBottom: { shape: "zigzag", height: 40 } } },
        { id: "three", type: "text", body: "Three" },
        { id: "four", type: "text", body: "Four", tone: "brand", layout: { dividerTop: { shape: "slant", height: 40 } } },
        { id: "five", type: "text", body: "Five", layout: { bgColor: "#112233", dividerTop: { shape: "curve", height: 40 } } },
      ]),
      opts,
    );
    const cls = (id: string) => new RegExp(`<section class="([^"]*)" id="b-${id}"`).exec(html)?.[1] ?? "";
    expect(cls("one")).toMatch(/has-div div-auto div-alt/); // "two" under its wave is tinted
    expect(cls("two")).toMatch(/has-div div-auto(?! div-alt)/); // "three" under its zigzag is plain
    expect(cls("four")).not.toContain("div-auto"); // has its own tone
    expect(cls("five")).not.toContain("div-auto"); // has its own colour
    expect(html).toContain(":where(.div-auto){background-color:var(--p-soft)}");
    expect(html).toContain(":where(.div-auto.div-alt){background-color:var(--paper)}");
  });
});

describe("top of page (hero)", () => {
  const withParts = (parts: unknown, blocks: unknown[] = []) => {
    const c = content(blocks);
    return { ...c, facts: { ...c.facts, photos: ["https://img.example/mine.jpg"] }, settings: { ...c.settings, parts: parseSiteParts(parts) } } as typeof c;
  };

  it("parses the hero: known places, a checked photo and link, flags, and a block layout without a top divider", () => {
    expect(
      parseSiteParts({
        hero: {
          photoPlace: "behind",
          photo: { url: "https://img.example/top.jpg", alt: "Driveway" },
          kicker: "  Since   2009 ",
          hideCall: true,
          hideRating: "yes",
          button: { label: "See work", href: "#services" },
          layout: { align: "center", dividerTop: { shape: "wave" }, dividerBottom: { shape: "wave", height: 60 }, photoFx: "liquid", columns: 3 },
          junk: 1,
        },
      }),
    ).toEqual({
      hero: {
        photoPlace: "behind",
        photo: { url: "https://img.example/top.jpg", alt: "Driveway" },
        kicker: "Since 2009",
        hideCall: true,
        button: { label: "See work", href: "#services" },
        layout: { align: "center", dividerBottom: { shape: "wave", height: 60 }, photoFx: "liquid" },
      },
    });
    expect(parseSiteParts({ hero: { photoPlace: "sideways", photo: { url: "javascript:x" }, button: { label: "x", href: "javascript:alert(1)" } } })).toBeUndefined();
  });

  it("draws the look's own hero when there are no settings, selectable in the builder", () => {
    const plain = renderSitePage(withParts(undefined), opts);
    expect(plain).toMatch(/<header class="hero [a-z]+">/);
    expect(/<header[^>]*>/.exec(plain.slice(plain.indexOf('<header class="hero')))?.[0]).not.toContain("hx");
    expect(renderSitePage(withParts(undefined), { ...opts, editor: true })).toMatch(/<header data-block="@hero" class="hero /);
  });

  it("puts the chosen photo behind the text with the block layout, divider and kicker", () => {
    const html = renderSitePage(
      withParts({ hero: { photoPlace: "behind", photo: { url: "https://img.example/top.jpg", alt: "A <driveway>" }, kicker: "Since ==2009==", layout: { align: "center", dividerBottom: { shape: "wave", height: 60 } } } }),
      opts,
    );
    const hero = /<header[^>]*class="hero[^"]*"[^>]*>[\s\S]*?<\/header>/.exec(html)?.[0] ?? "";
    expect(hero).toMatch(/class="hero [a-z]+ hx hx-behind hx-solo lay al-center has-bg ink-light has-div"/);
    expect(hero).toContain(`<div class="blk-bg" aria-hidden="true" style="background-image:url('https://img.example/top.jpg')"><span style="opacity:0.45"></span></div>`);
    expect(hero).toContain('<p class="kicker">Since <mark class="hl">2009</mark></p>');
    expect(hero).not.toContain("hero-photo");
    expect(hero).toMatch(/margin-bottom:-60px/);
    // the chosen photo replaces the stock credit
    expect(html).not.toContain("Top photo by");
  });

  it("hides the buttons and rating the owner turned off, and adds their own button", () => {
    const html = renderSitePage(withParts({ hero: { photoPlace: "beside", hideCall: true, hideRating: true, button: { label: "See <work>", href: "https://example.com/work" } } }), opts);
    const hero = /<header[^>]*>[\s\S]*?<\/header>/.exec(html)?.[0] ?? "";
    expect(hero).not.toMatch(/btn-accent btn-big" href="tel:/);
    expect(hero).toContain('<a class="btn btn-accent btn-big" href="#quote">Get a quote</a>');
    expect(hero).toContain('<a class="btn btn-ghost btn-big" href="https://example.com/work" rel="noopener">See &lt;work&gt;</a>');
    expect(hero).not.toContain('class="rating"');
    expect(hero).toContain('<div class="hero-photo"><img src="https://img.example/mine.jpg"');
  });

  it("shows the contact card and no photo with \"No photo\", and background art in place of a photo behind", () => {
    const none = renderSitePage(withParts({ hero: { photoPlace: "none" } }), opts);
    expect(/<header[^>]*>[\s\S]*?<\/header>/.exec(none)?.[0]).toContain('<aside class="door"');
    expect(/<header[^>]*>[\s\S]*?<\/header>/.exec(none)?.[0]).not.toContain("mine.jpg");
    const art = renderSitePage(withParts({ hero: { photoPlace: "behind", layout: { art: { kind: "aurora" } } } }), opts);
    const hero = /<header[^>]*>[\s\S]*?<\/header>/.exec(art)?.[0] ?? "";
    expect(hero).toContain('<div class="blk-art art-aurora"');
    expect(hero).not.toContain("blk-bg");
    expect(hero).toContain("has-art");
  });
});

describe("header and footer", () => {
  const withParts = (parts: unknown) => {
    const c = content([]);
    return { ...c, facts: { ...c.facts, logoUrl: "https://img.example/company-logo.png" }, settings: { ...c.settings, parts: parseSiteParts(parts) } } as typeof c;
  };

  it("parses the header and footer, keeping only checked values", () => {
    expect(
      parseSiteParts({
        header: { logo: { url: "https://img.example/l.png", alt: "" }, logoHeight: 500, brand: "both", sticky: true, bgColor: "#0F172A", hidePhone: true, button: { label: "Quote", href: "#quote" }, announcement: { text: " Spring ", href: "javascript:x", bgColor: "red" } },
        footer: { text: "Line one\nLine two", links: [{ label: "Privacy", href: "https://example.com/p" }, { label: "Bad", href: "javascript:x" }], socials: [{ network: "facebook", url: "https://facebook.com/x" }, { network: "myspace", url: "https://x" }], hideAreas: true, copyright: true, bgColor: "#111827" },
      }),
    ).toEqual({
      header: { logo: { url: "https://img.example/l.png", alt: "" }, logoHeight: 96, brand: "both", sticky: true, hidePhone: true, bgColor: "#0f172a", button: { label: "Quote", href: "#quote" }, announcement: { text: "Spring" } },
      footer: { text: "Line one\nLine two", links: [{ label: "Privacy", href: "https://example.com/p" }], socials: [{ network: "facebook", url: "https://facebook.com/x" }], hideAreas: true, copyright: true, bgColor: "#111827" },
    });
    expect(parseSiteParts({ header: { announcement: { text: "  " } } })).toBeUndefined();
  });

  it("draws the header: strip, logo and name, size, sticky, colour, button, no phone", () => {
    const html = renderSitePage(
      withParts({ header: { logo: { url: "https://img.example/mine.png", alt: "" }, brand: "both", logoHeight: 60, sticky: true, bgColor: "#0f172a", hidePhone: true, button: { label: "Get <a> quote", href: "#quote" }, announcement: { text: "Spring ==10% off==", href: "#quote" } } }),
      opts,
    );
    expect(html).toContain('<div class="announce ink-light"><a href="#quote">Spring <mark class="hl">10% off</mark></a></div><div class="top top-sticky ink-light" style="background:#0f172a">');
    expect(html).toContain('<img src="https://img.example/mine.png" alt="Northshore Snow &amp; Property logo" style="max-height:60px;max-width:240px"><span class="wordmark">');
    expect(html).not.toContain('class="top-phone"');
    expect(html).toContain('<a class="btn btn-accent top-btn" href="#quote">Get &lt;a&gt; quote</a>');
    const plain = renderSitePage(withParts(undefined), opts);
    expect(plain).toContain('<div class="top"><div class="wrap">');
    expect(plain).toContain('<img src="https://img.example/company-logo.png" alt="Northshore Snow &amp; Property logo">');
  });

  it("draws the footer: text, links, social pages, what shows, colour, and is selectable in the builder", () => {
    const parts = { footer: { text: "Family run.\n<b>Insured</b>", links: [{ label: "Privacy", href: "https://example.com/p" }], socials: [{ network: "instagram", url: "https://instagram.com/x" }], hideContact: true, copyright: true, bgColor: "#fef3c7" } };
    const html = renderSitePage(withParts(parts), opts);
    const foot = /<footer[\s\S]*?<\/footer>/.exec(html)?.[0] ?? "";
    expect(foot).toContain('<footer class="foot ink-dark" style="background:#fef3c7">');
    expect(foot).toContain('<div class="foot-text"><p>Family run.<br>&lt;b&gt;Insured&lt;/b&gt;</p></div>');
    expect(foot).toContain('<nav class="foot-links" aria-label="More links"><ul><li><a href="https://example.com/p" rel="noopener">Privacy</a></li></ul></nav>');
    expect(foot).toContain('<ul class="foot-social" aria-label="Find us online"><li><a href="https://instagram.com/x" rel="noopener me" target="_blank">Instagram</a></li></ul>');
    expect(foot).not.toContain('class="phone-num"');
    expect(foot).toContain(`© ${new Date().getFullYear()} Northshore Snow &amp; Property`);
    const ed = renderSitePage(withParts(parts), { ...opts, editor: true });
    expect(ed).toContain('<footer data-block="@footer" class="foot');
    expect(ed).toContain('<div data-block="@header" class="top"');
    expect(ed).toContain('data-edit="footer.text"');
  });
});

describe("search and sharing", () => {
  it("parses the home page's search settings and a page's own", async () => {
    expect(parseSiteParts({ seo: { title: " Snow removal in Barrie ", description: "We plow.", image: { url: "https://img.example/share.jpg", alt: "" }, favicon: { url: "ftp://x" } } })).toEqual({
      seo: { title: "Snow removal in Barrie", description: "We plow.", image: { url: "https://img.example/share.jpg", alt: "" } },
    });
    const { parseCustomPages } = await import("@/server/services/dfy/site-blocks");
    const [page] = parseCustomPages([{ id: "p-thanks", title: "Thanks", seoTitle: "Thank you", image: { url: "https://img.example/t.jpg", alt: "" }, noindex: true, blocks: [] }]);
    expect(page).toMatchObject({ seoTitle: "Thank you", image: { url: "https://img.example/t.jpg", alt: "" }, noindex: true });
  });

  it("uses them in the page's title, description, share picture, tab icon and robots", async () => {
    const c = content([]);
    const withSeo = { ...c, settings: { ...c.settings, parts: parseSiteParts({ seo: { title: "Snow <removal> in Barrie", description: "We plow by 6 am.", image: { url: "https://img.example/share.jpg", alt: "" }, favicon: { url: "https://img.example/icon.png", alt: "" } } }) } } as typeof c;
    const html = renderSitePage(withSeo, opts);
    expect(html).toContain("<title>Snow &lt;removal&gt; in Barrie</title>");
    expect(html).toContain('<meta name="description" content="We plow by 6 am.">');
    expect(html).toContain('<meta property="og:image" content="https://img.example/share.jpg">');
    expect(html).toContain('<link rel="icon" href="https://img.example/icon.png">');
    expect(html).not.toContain('name="robots"');

    const { renderSiteSubpage } = await import("@/server/services/dfy/site-render");
    const { sitePages, siteSitemapXml } = await import("@/server/services/dfy/site-pages");
    const pages = parseCustomPages([{ id: "p-thanks", path: "thanks", title: "Thanks", seoTitle: "Thank you!", image: { url: "https://img.example/t.jpg", alt: "" }, noindex: true, blocks: [] }, { id: "p-about", path: "about", title: "About", blocks: [] }]);
    const site = { ...withSeo, settings: { ...withSeo.settings, customPages: pages } } as typeof c;
    const entry = sitePages(site).find((p) => p.kind === "custom" && p.page.id === "p-thanks")!;
    const sub = renderSiteSubpage(site, opts, entry);
    expect(sub).toContain("<title>Thank you!</title>");
    expect(sub).toContain('<meta name="robots" content="noindex">');
    expect(sub).toContain('<meta property="og:image" content="https://img.example/t.jpg">');
    const xml = siteSitemapXml(site, "https://pages.example/northshore", null);
    expect(xml).toContain("https://pages.example/northshore/about");
    expect(xml).not.toContain("/thanks");
  });

  it("gives the builder our home title and description without the owner's", async () => {
    const { homeSeoDefaults } = await import("@/server/services/dfy/site-render");
    const c = content([]);
    const d = homeSeoDefaults({ ...c, settings: { ...c.settings, parts: { seo: { title: "Mine" } } } } as typeof c);
    expect(d.title).not.toBe("Mine");
    expect(d.title).toContain("Northshore");
    expect(d.description.length).toBeGreaterThan(20);
  });
});

describe("more blocks", () => {
  const img = (n: string) => ({ url: `https://img.example/${n}.jpg`, alt: n });
  it("parses each new block, dropping what can't show", () => {
    const parsed = parseSiteBlocks([
      { id: "bfa", type: "beforeafter", before: img("b"), after: img("a"), caption: "Driveway" },
      { id: "bfx", type: "beforeafter", before: { url: "javascript:x" }, after: null },
      { id: "sts", type: "stats", items: [{ value: "1,200+", label: "Jobs" }, { value: "", label: "x" }], count: false },
      { id: "prc", type: "pricing", heading: "Plans", items: [{ name: "Season", price: "$450", period: "per season", features: ["Salt", "", "Walkway"], button: { label: "Go", href: "javascript:x" }, featured: true }] },
      { id: "tea", type: "team", items: [{ name: "Alex", role: "Owner", bio: "Hi", photo: img("alex") }, { role: "no name" }] },
      { id: "fea", type: "features", items: [{ icon: "<svg>", title: "Insured", text: "Yes" }] },
      { id: "lgs", type: "logos", images: [img("wsib")], grayscale: false },
      { id: "mpx", type: "map", address: "Barrie, ON", height: 9999 },
      { id: "spc", type: "spacer", height: 2, line: true },
    ]).filter((b) => b.type !== "section");
    expect(parsed.map((b) => b.id)).toEqual(["bfa", "sts", "prc", "tea", "fea", "lgs", "mpx", "spc"]);
    const by = Object.fromEntries(parsed.map((b) => [b.id, b])) as unknown as Record<string, Record<string, unknown>>;
    expect(by.sts).toMatchObject({ items: [{ value: "1,200+", label: "Jobs" }], count: false });
    expect(by.prc).toMatchObject({ items: [{ name: "Season", features: ["Salt", "Walkway"], button: null, featured: true }] });
    expect(by.tea).toMatchObject({ items: [{ name: "Alex", role: "Owner", bio: "Hi", photo: img("alex") }] });
    expect(by.fea).toMatchObject({ items: [{ icon: "check", title: "Insured" }] });
    expect(by.mpx).toMatchObject({ height: 800 });
    expect(by.spc).toMatchObject({ height: 8, line: true });
  });

  it("draws them with escaped text, and adds the slider and counting script only when needed", () => {
    const html = renderSitePage(
      content([
        { id: "bfa", type: "beforeafter", before: img("b"), after: img("a"), caption: "<b>Driveway</b>" },
        { id: "sts", type: "stats", items: [{ value: "1,200+", label: "Jobs <done>" }] },
        { id: "prc", type: "pricing", heading: "Plans", items: [{ name: "Season", price: "$450", period: "per season", features: ["Salt <incl>"], button: { label: "Quote", href: "#quote" }, featured: true }] },
        { id: "tea", type: "team", items: [{ name: "Sam Ray", role: "Crew", bio: "", photo: null }] },
        { id: "fea", type: "features", items: [{ icon: "shield_check", title: "Insured", text: "" }] },
        { id: "mpx", type: "map", address: "Barrie & area", height: 400 },
      ]),
      opts,
    );
    expect(html).toContain('<input class="ba-range" type="range" min="0" max="100" value="50" aria-label="Slide to compare before and after">');
    expect(html).toContain("<figcaption>&lt;b&gt;Driveway&lt;/b&gt;</figcaption>");
    expect(html).toContain('<strong class="stat-num" data-count>1,200+</strong><span>Jobs &lt;done&gt;</span>');
    expect(html).toContain('<li class="plan plan-featured"><span class="plan-badge">Most popular</span>');
    expect(html).toContain("<span>Salt &lt;incl&gt;</span>");
    expect(html).toContain('<div class="team-photo"><span aria-hidden="true">SR</span></div>');
    expect(html).toMatch(/<span class="feat-icon"><svg [^>]*aria-hidden="true">/);
    expect(html).toContain('src="https://www.google.com/maps?q=Barrie%20%26%20area&amp;output=embed"');
    expect(html).toContain('querySelectorAll(".ba")');
    const plain = renderSitePage(content([{ id: "fea", type: "features", items: [{ icon: "star", title: "Good" }] }]), opts);
    expect(plain).not.toContain('querySelectorAll(".ba")');
  });
});

describe("versions and device visibility", () => {
  it("keeps the builder's state before a save as a version, newest first, capped, and skips saves that changed nothing", async () => {
    const { keepVersion } = await import("@/server/services/dfy/site-generator");
    const c = content([{ id: "one", type: "text", body: "One" }]);
    const changed = { ...c, settings: { ...c.settings, blocks: parseSiteBlocks([{ id: "two", type: "text", body: "Two" }]) } } as typeof c;
    const v1 = keepVersion(c, changed, "2026-11-30T10:00:00.000Z");
    expect(v1.versions).toHaveLength(1);
    expect(v1.versions![0].savedAt).toBe("2026-11-30T10:00:00.000Z");
    expect((v1.versions![0].draft.blocks as Array<{ id: string }>).some((b) => b.id === "one")).toBe(true);
    expect(keepVersion({ ...c, versions: v1.versions }, { ...c, versions: v1.versions }, "x").versions).toEqual(v1.versions);
    let cur: typeof c = { ...c, versions: v1.versions };
    for (let i = 0; i < 12; i++) {
      const next = { ...cur, settings: { ...cur.settings, blocks: parseSiteBlocks([{ id: `n${i}xx`, type: "text", body: String(i) }]) } } as typeof c;
      cur = { ...next, ...keepVersion(cur, next, `t${i}`) };
    }
    expect(cur.versions).toHaveLength(10);
    expect(cur.versions![0].savedAt).toBe("t11");
    const { parseSiteContent } = await import("@/server/services/dfy/site-content");
    expect(parseSiteContent(JSON.parse(JSON.stringify(cur)))!.versions).toHaveLength(10);
    expect(parseSiteContent({ ...JSON.parse(JSON.stringify(c)), versions: [{ savedAt: 5 }, "x", { savedAt: "a", draft: {} }] })!.versions).toEqual([{ savedAt: "a", draft: {} }]);
  });

  it("hides a block on phones or on computers", async () => {
    const { parseBlockLayout } = await import("@/server/services/dfy/site-blocks");
    expect(parseBlockLayout({ hideOn: "phone" }, "text")).toEqual({ hideOn: "phone" });
    expect(parseBlockLayout({ hideOn: "tv" }, "text")).toBeUndefined();
    const html = renderSitePage(content([{ id: "desk", type: "text", body: "Desk", layout: { hideOn: "phone" } }]), opts);
    expect(html).toMatch(/blk--text tone-plain lay hide-phone/);
    expect(html).toContain("@media (max-width:720px){.hide-phone{display:none!important}}");
  });
});

describe("forms", () => {
  const formBlock = (extra: Record<string, unknown> = {}) => ({
    id: "signup",
    type: "form",
    heading: "Spring clean-up sign-up",
    text: "Pick your week.",
    fields: [
      { id: "f1", type: "name", label: "Your name", required: true },
      { id: "f2", type: "phone", label: "Phone" },
      { id: "f3", type: "email", label: "Email" },
      { id: "f4", type: "select", label: "Week", options: ["April 6", "April 13", ""], required: true },
      { id: "f5", type: "checkboxes", label: "Extras", options: ["Aeration", "Edging"] },
      { id: "f6", type: "textarea", label: "Anything else? <b>", placeholder: "Gate code…" },
    ],
    submitLabel: "Sign me up",
    successMessage: "You're on the list.",
    leadLabel: "Spring clean-up",
    ...extra,
  });

  it("parses questions, drops ones that can't show, and needs a way to reply", () => {
    const [b] = parseSiteBlocks([
      formBlock({
        fields: [
          { id: "f1", type: "name", label: "Name" },
          { id: "f1", type: "email", label: "Email", required: true },
          { id: "x!", type: "radio", label: "Size", options: [] },
          { id: "f9", type: "password", label: "Secret" },
          { id: "f4", type: "text", label: "" },
          { id: "f5", type: "radio", label: "When", options: ["AM", "PM"] },
        ],
      }),
    ])!;
    expect(b).toMatchObject({ type: "form", submitLabel: "Sign me up", leadLabel: "Spring clean-up" });
    const fields = b.type === "form" ? b.fields : [];
    expect(fields.map((f) => [f.id, f.type])).toEqual([
      ["f1", "name"],
      ["f2", "email"],
      ["f5", "radio"],
    ]);
    expect(fields[1].required).toBe(true);
    // No email or phone question: nothing to reply to, so the block is dropped.
    expect(parseSiteBlocks([formBlock({ fields: [{ id: "f1", type: "name", label: "Name" }] })])!.filter((x) => x.type === "form")).toHaveLength(0);
    const many = parseSiteBlocks([formBlock({ fields: Array.from({ length: 40 }, (_, i) => ({ id: `f${i}`, type: "email", label: `E${i}` })) })])!;
    expect(many[0].type === "form" && many[0].fields).toHaveLength(SITE_BLOCK_LIMITS.formFields);
  });

  it("draws the form on the page, escaped, with the bot check and its script", () => {
    const html = renderSitePage(content([formBlock()]), { ...opts, turnstileSiteKey: "0xSITEKEY" });
    expect(html).toContain('<form class="form bform" data-endpoint="/api/public/forms/evpk_0123456789abcdef0123456789abcdef" data-title="Spring clean-up sign-up" data-lead="Spring clean-up" novalidate>');
    expect(html).toContain('<div class="field bf" data-type="name" data-label="Your name" data-req="1"><label for="bf-signup-f1"><span>Your name</span> <span class="req" aria-hidden="true">*</span></label>');
    expect(html).toContain('<option value="April 13">April 13</option>');
    expect(html).toContain('<fieldset class="field bf bf-choices" data-type="checkboxes" data-label="Extras">');
    expect(html).toContain('data-label="Anything else? &lt;b&gt;"');
    expect(html).toContain('placeholder="Gate code…"');
    expect(html).toContain('<label class="consent"><input type="checkbox" name="smsConsent"');
    expect(html).toContain('<div class="cf-turnstile" data-sitekey="0xSITEKEY"></div>');
    expect(html).toContain('<div class="form-done" hidden role="status" tabindex="-1"><p>You&#39;re on the list.</p></div>');
    expect(html).toContain('querySelectorAll("form.bform")');
    expect(html.match(/turnstile\/v0\/api\.js/g)).toHaveLength(1);
    // No phone question → no text message consent line.
    const noPhone = renderSitePage(content([formBlock({ fields: [{ id: "f1", type: "email", label: "Email" }] })]), opts);
    expect(noPhone).toContain('class="form bform"');
    expect(noPhone.match(/<label class="consent">/g)).toHaveLength(1); // the quote form's own
    // Without a form key it can't send: nothing on the live page.
    const none = renderSitePage(content([formBlock()]), { ...opts, formKey: null });
    expect(none).not.toContain('class="form bform"');
    expect(none).not.toContain('id="b-signup"');
  });

  it("is a non-sending preview in the builder", () => {
    const html = renderSitePage(content([formBlock()]), { ...opts, preview: true, editor: true });
    expect(html).toMatch(/<form class="form bform"[^>]*data-preview="1"/);
    expect(html).toContain('data-edit="block.signup.fields.0.label"');
    expect(html).not.toContain(`class="cf-turnstile"`);
  });

  it("loads in a frame from the app on the business's own domain, and the frame is the form alone", async () => {
    const { renderFormFrame } = await import("@/server/services/dfy/site-render");
    const c = content([formBlock()]);
    const page = renderSitePage(c, { ...opts, formFrameBase: "https://app.everdoer.com/s/northshore/form-frame", embedFormOrigin: "https://app.everdoer.com" });
    expect(page).toContain('<iframe data-bform="https://app.everdoer.com/s/northshore/form-frame/signup" title="Spring clean-up sign-up" loading="lazy"></iframe>');
    expect(page).not.toContain('class="form bform"');
    expect(page).toContain('querySelectorAll("iframe[data-bform]")');
    const block = siteBlocks(c).find((b) => b.id === "signup")!;
    const frame = renderFormFrame(c, { ...opts, turnstileSiteKey: "0xSITEKEY" }, block as never)!;
    expect(frame).toContain('<body class="look-');
    expect(frame).toContain("bform-body");
    expect(frame).toContain('<meta name="robots" content="noindex">');
    expect(frame).toContain('class="form bform"');
    expect(frame).toContain("turnstile/v0/api.js");
    expect(frame).toContain("parent.postMessage({evdForm:1");
    expect(frame).not.toContain('<div class="top');
    expect(renderFormFrame(c, { ...opts, formKey: null }, block as never)).toBeNull();
  });

  it("serves the frame only for a visible form block on a published site", async () => {
    await generateSite(db.client, "c1");
    await updateSiteEdits(db.client, "c1", { blocks: [formBlock(), { id: "note", type: "text", body: "Hi" }, { ...formBlock(), id: "hidden-form", hidden: true }] });
    db.tables.public_form_keys = [{ organization_id: ORG, company_id: "c1", public_key: "evpk_x", form_type: "quote", active: true, created_at: "2026-01-01" }];
    const slug = String(db.tables.company_sites[0].slug);
    expect(await loadPublishedSitePage(slug, db.client, { kind: "form", blockId: "signup" })).toBeNull(); // still a draft
    await setSiteStatus(db.client, "c1", "published");
    expect((await loadPublishedSitePage(slug, db.client, { kind: "form", blockId: "signup" }))?.html).toContain('data-title="Spring clean-up sign-up"');
    expect(await loadPublishedSitePage(slug, db.client, { kind: "form", blockId: "note" })).toBeNull();
    expect(await loadPublishedSitePage(slug, db.client, { kind: "form", blockId: "hidden-form" })).toBeNull();
    expect(await loadPublishedSitePage(slug, db.client, { kind: "form", blockId: "nope" })).toBeNull();
  });

  it("the page script checks answers and sends them as a lead", async () => {
    const { BLOCK_FORM_SCRIPT } = await import("@/server/services/dfy/site-render-blocks");
    const html = renderSitePage(content([formBlock()]), opts);
    const start = html.indexOf('<div class="bform-box">');
    const end = html.indexOf("</div></div>", start) + "</div></div>".length;
    document.body.innerHTML = html.slice(start, end);
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      new Function(BLOCK_FORM_SCRIPT)();
      const form = document.querySelector("form.bform") as HTMLFormElement;
      const err = form.querySelector(".form-error") as HTMLElement;
      const submit = () => form.dispatchEvent(new Event("submit", { cancelable: true }));
      submit();
      expect(err.hidden).toBe(false);
      expect(err.textContent).toBe("Please fill in: Your name");
      (form.querySelector("#bf-signup-f1") as HTMLInputElement).value = "Pat";
      (form.querySelector("#bf-signup-f4") as HTMLSelectElement).value = "April 13";
      submit();
      expect(err.textContent).toBe("Please enter a phone number or an email so we can reach you.");
      (form.querySelector("#bf-signup-f3") as HTMLInputElement).value = "nope";
      submit();
      expect(err.textContent).toBe("Please check the email address.");
      (form.querySelector("#bf-signup-f3") as HTMLInputElement).value = "pat@example.com";
      (form.querySelector("#bf-signup-f5-1") as HTMLInputElement).checked = true;
      (form.querySelector("#bf-signup-f6") as HTMLTextAreaElement).value = "Side gate";
      submit();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe("/api/public/forms/evpk_0123456789abcdef0123456789abcdef");
      const body = JSON.parse(String(init.body));
      expect(body).toMatchObject({ name: "Pat", email: "pat@example.com", service: "Spring clean-up", message: "Form: Spring clean-up sign-up\nWeek: April 13\nExtras: Edging\nAnything else? <b>: Side gate" });
      expect(body.phone).toBeUndefined();
      expect(body.smsConsent).toBeUndefined();
      expect(typeof body.formStartedAt).toBe("number");
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));
      expect(form.hidden).toBe(true);
      expect((document.querySelector(".form-done") as HTMLElement).hidden).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      document.body.innerHTML = "";
    }
  });

  it("the public lead schema takes what the script sends", async () => {
    const { publicFormSubmissionSchema } = await import("@/server/services/lead-intake/public-form-envelope");
    const ok = publicFormSubmissionSchema.safeParse({ name: "Pat", email: "pat@example.com", service: "Spring clean-up", message: "Form: x\nWeek: 1", page: "https://x.example/", formStartedAt: Date.now(), framed: true, embedOrigin: "https://x.example" });
    expect(ok.success).toBe(true);
  });

  it("the builder can edit questions on the page and says what's missing", async () => {
    const { applyTextEdit, blockProblem } = await import("@/lib/site-builder");
    const blocks = parseSiteBlocks([formBlock()])! as never[];
    const draft = { blocks, customPages: [], edits: {} };
    const where = { pageId: null, faqs: [], steps: [] };
    const next = applyTextEdit(draft as never, "block.signup.fields.0.label", "Full name", where) as unknown as { blocks: Array<{ fields: Array<{ label: string }>; submitLabel: string }> };
    expect(next.blocks[0].fields[0].label).toBe("Full name");
    const next2 = applyTextEdit(draft as never, "block.signup.submitLabel", "Count me in", where) as unknown as { blocks: Array<{ submitLabel: string }> };
    expect(next2.blocks[0].submitLabel).toBe("Count me in");
    expect(applyTextEdit(draft as never, "block.signup.fields.0.label", "", where)).toBeNull();
    expect(blockProblem(blocks[0] as never)).toBeNull();
    expect(blockProblem({ ...(blocks[0] as object), fields: [{ id: "f1", type: "name", label: "Name", required: false }] } as never)).toMatch(/Email or a Phone/);
  });
});

describe("galleries and photos", () => {
  const photo = (n: number, extra: Record<string, unknown> = {}) => ({ url: `https://img.example/${n}.jpg`, alt: `Job ${n}`, ...extra });
  const gal = (extra: Record<string, unknown> = {}) => ({ id: "gal", type: "gallery", heading: "Our work", images: [photo(1, { caption: "Driveway <after>", focus: { x: 20, y: 80 } }), photo(2), photo(3)], ...extra });

  it("parses styles, the viewer, autoplay, captions and focal points", async () => {
    const { cleanImage, parseBlockLayout } = await import("@/server/services/dfy/site-blocks");
    const [g] = parseSiteBlocks([gal()])!;
    expect(g).toMatchObject({ style: "grid", lightbox: true, autoplay: false });
    const images = (g as unknown as { images: Array<Record<string, unknown>> }).images;
    expect(images[0]).toEqual({ url: "https://img.example/1.jpg", alt: "Job 1", caption: "Driveway <after>", focus: { x: 20, y: 80 } });
    expect(images[1]).toEqual({ url: "https://img.example/2.jpg", alt: "Job 2" });
    expect(parseSiteBlocks([gal({ style: "slideshow", autoplay: true, lightbox: false })])![0]).toMatchObject({ style: "slideshow", autoplay: true, lightbox: false });
    expect(parseSiteBlocks([gal({ style: "carousel3d", autoplay: true })])![0]).toMatchObject({ style: "grid", autoplay: false });
    expect(cleanImage({ url: "https://img.example/x.jpg", alt: "", focus: { x: 50, y: 50 }, caption: "  " })).toEqual({ url: "https://img.example/x.jpg", alt: "" });
    expect(cleanImage({ url: "https://img.example/x.jpg", alt: "", focus: { x: 140.6, y: -3 } })!.focus).toEqual({ x: 100, y: 0 });
    expect(cleanImage({ url: "https://img.example/x.jpg", alt: "", focus: { x: "1", y: 2 } })!.focus).toBeUndefined();
    expect(cleanImage({ url: "https://img.example/x.jpg", alt: "", caption: "c".repeat(400) })!.caption).toHaveLength(SITE_BLOCK_LIMITS.imageCaption);
    expect(parseBlockLayout({ bgImage: "https://img.example/bg.jpg", bgFocus: { x: 10, y: 90 } }, "cta")).toMatchObject({ bgFocus: { x: 10, y: 90 } });
    expect(parseBlockLayout({ bgFocus: { x: 10, y: 90 } }, "cta")).toBeUndefined();
  });

  it("draws a grid with the viewer, captions over the photos and the crop point", () => {
    const html = renderSitePage(content([gal()]), opts);
    expect(html).toContain('<ul class="gallery blk-gallery" data-gallery data-lightbox>');
    expect(html).toContain('<a class="g-open" href="https://img.example/1.jpg" data-i="0" data-cap="Driveway &lt;after&gt;" aria-label="Open photo: Job 1"><img src="https://img.example/1.jpg" alt="Job 1" loading="lazy" decoding="async" style="object-position:20% 80%"></a><span class="g-cap">Driveway &lt;after&gt;</span>');
    expect(html).toContain('querySelectorAll(".g-show")');
    // No viewer, no slideshow: no script.
    const plain = renderSitePage(content([gal({ lightbox: false })]), opts);
    expect(plain).not.toContain('class="g-open"');
    expect(plain).not.toContain('querySelectorAll(".g-show")');
  });

  it("draws masonry and a slideshow, and keeps the builder still", () => {
    const masonry = renderSitePage(content([gal({ style: "masonry" })]), opts);
    expect(masonry).toMatch(/blk--gallery tone-plain blk--g-masonry/);
    expect(masonry).toContain('<ul class="g-masonry" data-gallery data-lightbox><li><figure><a class="g-open"');
    expect(masonry).toContain("<figcaption>Driveway &lt;after&gt;</figcaption>");
    const show = renderSitePage(content([gal({ style: "slideshow", autoplay: true })]), opts);
    expect(show).toContain('<div class="g-show" data-gallery data-lightbox data-autoplay role="region" aria-roledescription="carousel" aria-label="Our work"><div class="g-track" tabindex="0"><figure class="g-slide" role="group" aria-roledescription="slide" aria-label="1 of 3">');
    expect(show).toContain('<button type="button" class="g-next" aria-label="Next photo">');
    expect(show.match(/<div class="g-dots">(.*?)<\/div>/)![1].match(/<button/g)).toHaveLength(3);
    const editor = renderSitePage(content([gal({ style: "slideshow", autoplay: true })]), { ...opts, preview: true, editor: true });
    expect(editor).not.toContain("data-autoplay role=");
    expect(editor).not.toContain('class="g-open"');
    // One photo: no arrows or dots.
    const one = renderSitePage(content([gal({ style: "slideshow", images: [photo(1)] })]), opts);
    expect(one).not.toContain(`class="g-next"`);
  });

  it("keeps the chosen part of a background photo and the top photo in view", () => {
    const html = renderSitePage(content([{ id: "ban", type: "cta", heading: "Hi", button: null, layout: { bgImage: "https://img.example/bg.jpg", bgFocus: { x: 15, y: 70 } } }]), opts);
    expect(html).toContain(`<div class="blk-bg" aria-hidden="true" style="background-image:url('https://img.example/bg.jpg');background-position:15% 70%">`);
    const parts = parseSiteParts({ hero: { photoPlace: "beside", photo: { url: "https://img.example/top.jpg", alt: "Top", focus: { x: 30, y: 10 } } } });
    const beside = renderSitePage(content(null, { parts } as never), opts);
    expect(beside).toContain('<img src="https://img.example/top.jpg" alt="Top" loading="eager" decoding="async" style="object-position:30% 10%">');
    const behind = renderSitePage(content(null, { parts: parseSiteParts({ hero: { photoPlace: "behind", photo: { url: "https://img.example/top.jpg", alt: "Top", focus: { x: 30, y: 10 } } } }) } as never), opts);
    expect(behind).toContain("background-image:url('https://img.example/top.jpg');background-position:30% 10%");
  });

  it("the viewer opens a photo, steps through, shows captions and closes back to the photo", async () => {
    const { GALLERY_SCRIPT } = await import("@/server/services/dfy/site-render-blocks");
    const html = renderSitePage(content([gal()]), opts);
    const start = html.indexOf('<ul class="gallery blk-gallery"');
    document.body.innerHTML = html.slice(start, html.indexOf("</ul>", start) + 5);
    new Function(GALLERY_SCRIPT)();
    const links = document.querySelectorAll<HTMLAnchorElement>("a.g-open");
    links[0].focus();
    links[0].click();
    const box = document.querySelector(".g-lb") as HTMLElement;
    expect(box.hidden).toBe(false);
    expect(box.getAttribute("role")).toBe("dialog");
    expect((box.querySelector("img") as HTMLImageElement).getAttribute("src")).toBe("https://img.example/1.jpg");
    expect(box.querySelector("figcaption")!.textContent).toBe("Driveway <after>");
    expect(box.querySelector(".g-lb-c")!.textContent).toBe("1 / 3");
    expect(document.activeElement).toBe(box.querySelector(".g-lb-x"));
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect((box.querySelector("img") as HTMLImageElement).getAttribute("src")).toBe("https://img.example/3.jpg");
    expect((box.querySelector("figcaption") as HTMLElement).hidden).toBe(true);
    (box.querySelector(".g-lb-n") as HTMLButtonElement).click();
    expect(box.querySelector(".g-lb-c")!.textContent).toBe("1 / 3");
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(box.hidden).toBe(true);
    expect(document.activeElement).toBe(links[0]);
    document.body.innerHTML = "";
    document.documentElement.style.overflow = "";
  });
});

describe("pop-up and floating button", () => {
  const popup = (extra: Record<string, unknown> = {}) => ({ heading: "Spring ==bookings== open", text: "Book before <April>.", button: { label: "Get a quote", href: "#quote" }, trigger: "delay", delay: 5, repeat: "once", ...extra });
  const withParts = (parts: unknown, pages: unknown[] = []) => content(null, { parts: parseSiteParts(parts), customPages: parseCustomPages(pages) } as never);

  it("parses a pop-up and a floating button, dropping what can't work", () => {
    expect(parseSiteParts({ popup: popup({ delay: 999, scroll: 40, trigger: "delay", repeat: "forever", image: { url: "javascript:x" } }) })!.popup).toEqual({
      heading: "Spring ==bookings== open",
      text: "Book before <April>.",
      button: { label: "Get a quote", href: "#quote" },
      trigger: "delay",
      delay: 60,
      repeat: "once",
    });
    expect(parseSiteParts({ popup: popup({ trigger: "scroll", scroll: 2 }) })!.popup).toMatchObject({ trigger: "scroll", scroll: 10 });
    expect(parseSiteParts({ popup: popup({ trigger: "scroll" }) })!.popup!.delay).toBeUndefined();
    expect(parseSiteParts({ popup: popup({ heading: "  " }) })).toBeUndefined();
    expect(parseSiteParts({ float: { kind: "call", side: "middle", showOn: "tv", label: "x".repeat(50) } })!.float).toEqual({ kind: "call", side: "right", label: "x".repeat(30) });
    expect(parseSiteParts({ float: { kind: "link", side: "left" } })).toBeUndefined();
    expect(parseSiteParts({ float: { kind: "link", href: "javascript:alert(1)" } })).toBeUndefined();
    expect(parseSiteParts({ float: { kind: "link", href: "https://book.example/x", showOn: "phone" } })!.float).toEqual({ kind: "link", href: "https://book.example/x", side: "right", showOn: "phone" });
    expect(parseSiteParts({ float: { kind: "fax" } })).toBeUndefined();
  });

  it("draws the pop-up hidden with its trigger, on every page or the home page only, and not when off", () => {
    const html = renderSitePage(withParts({ popup: popup({ image: { url: "https://img.example/p.jpg", alt: "Truck" } }) }), opts);
    expect(html).toMatch(/<div class="pop" id="site-pop" hidden data-trigger="delay" data-delay="5" data-repeat="once" data-key="evd-pop-[a-z0-9]+">/);
    expect(html).toContain('<h2 id="pop-title">Spring <mark class="hl">bookings</mark> open</h2><p>Book before &lt;April&gt;.</p><a class="btn btn-accent btn-big" href="#quote">Get a quote</a>');
    expect(html).toContain('<img class="pop-img" src="https://img.example/p.jpg" alt="Truck"');
    expect(html).toContain("window.__evdPop=open");
    expect(html).not.toContain(" data-editor");
    // A different wording is a different key (so it shows again).
    const k1 = html.match(/data-key="([^"]+)"/)![1];
    const k2 = renderSitePage(withParts({ popup: popup({ heading: "Fall clean-ups" }) }), opts).match(/data-key="([^"]+)"/)![1];
    expect(k1).not.toBe(k2);
    // Off, or home only on another page: nothing.
    expect(renderSitePage(withParts({ popup: popup({ off: true }) }), opts)).not.toContain('id="site-pop"');
    const page = { id: "p-about", title: "About", blocks: [{ id: "story", type: "text", body: "Hi" }] };
    const c = withParts({ popup: popup({ homeOnly: true }) }, [page]);
    const entry = sitePages(c).find((p) => p.kind === "custom")!;
    expect(renderSiteSubpage(c, opts, entry)).not.toContain('id="site-pop"');
    const everywhere = withParts({ popup: popup() }, [page]);
    const sub = renderSiteSubpage(everywhere, opts, sitePages(everywhere).find((p) => p.kind === "custom")!);
    expect(sub).toContain('id="site-pop"');
    // In the builder it never opens by itself.
    expect(renderSitePage(withParts({ popup: popup() }), { ...opts, preview: true, editor: true })).toContain(" data-editor>");
  });

  it("draws the floating button only where it can go somewhere", () => {
    const call = renderSitePage(withParts({ float: { kind: "call", side: "right" } }), opts);
    expect(call).toMatch(/<a class="float float-right over-bar" href="tel:\+1\d{10}"><svg/);
    expect(call).toContain("<span>Call us</span></a>");
    const text = renderSitePage(withParts({ float: { kind: "text", side: "left", label: "Text <us>", showOn: "phone" } }), opts);
    expect(text).toMatch(/<a class="float float-left float-phone over-bar" href="sms:\+1\d{10}">/);
    expect(text).toContain("<span>Text &lt;us&gt;</span>");
    const quote = renderSitePage(withParts({ float: { kind: "quote", side: "right", showOn: "computer" } }), opts);
    expect(quote).toContain('<a class="float float-right float-computer" href="#quote">');
    const link = renderSitePage(withParts({ float: { kind: "link", href: "https://book.example/a?b=1&c=2", side: "right" } }), opts);
    expect(link).toContain('href="https://book.example/a?b=1&amp;c=2" rel="noopener"');
    // No phone: no Call button.
    const c = withParts({ float: { kind: "call", side: "right" } });
    c.facts = { ...c.facts, phoneE164: null as never };
    expect(renderSitePage(c, opts)).not.toContain('class="float');
    expect(renderSitePage(withParts({ float: { kind: "call", side: "right", off: true } }), opts)).not.toContain('class="float');
  });

  it("the pop-up opens after its delay once per visitor, traps focus and closes with Escape", async () => {
    const { POPUP_SCRIPT } = await import("@/server/services/dfy/site-render-blocks");
    const html = renderSitePage(withParts({ popup: popup() }), opts);
    const start = html.indexOf('<div class="pop"');
    const markup = html.slice(start, html.indexOf("</div></div></div>", start) + 18);
    localStorage.clear();
    vi.useFakeTimers();
    try {
      document.body.innerHTML = `<button id="before">x</button>${markup}`;
      (document.getElementById("before") as HTMLButtonElement).focus();
      new Function(POPUP_SCRIPT)();
      const pop = document.getElementById("site-pop") as HTMLElement;
      vi.advanceTimersByTime(4900);
      expect(pop.hidden).toBe(true);
      vi.advanceTimersByTime(200);
      expect(pop.hidden).toBe(false);
      expect(document.activeElement).toBe(pop.querySelector(".pop-x"));
      pop.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
      expect(document.activeElement).toBe(pop.querySelector(".pop-body a"));
      pop.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
      expect(document.activeElement).toBe(pop.querySelector(".pop-x"));
      pop.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(pop.hidden).toBe(true);
      expect(document.activeElement).toBe(document.getElementById("before"));
      expect(localStorage.getItem(pop.getAttribute("data-key")!)).toMatch(/^\d+$/);
      // Next page view: already seen, so it stays shut.
      document.body.innerHTML = markup;
      new Function(POPUP_SCRIPT)();
      vi.advanceTimersByTime(20_000);
      expect((document.getElementById("site-pop") as HTMLElement).hidden).toBe(true);
      // The builder can still open it.
      (window as unknown as { __evdPop: (force: boolean) => void }).__evdPop(true);
      expect((document.getElementById("site-pop") as HTMLElement).hidden).toBe(false);
    } finally {
      vi.useRealTimers();
      localStorage.clear();
      document.body.innerHTML = "";
    }
  });
});

describe("tracking", () => {
  const GA_SNIPPET = `<!-- Google tag (gtag.js) --><script async src="https://www.googletagmanager.com/gtag/js?id=G-AB12CD34EF"></script><script>gtag('config', 'G-AB12CD34EF');</script>`;
  const PIXEL_SNIPPET = `<script>!function(f,b,e,v,n,t,s){}(window, document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init', '1234567890123456');fbq('track', 'PageView');</script>`;
  const withTracking = (tracking: unknown) => content(null, { parts: parseSiteParts({ tracking }) } as never);

  it("finds the id in whatever the owner pasted", async () => {
    const { extractTrackingId } = await import("@/lib/site-parts");
    expect(extractTrackingId("ga4", GA_SNIPPET)).toBe("G-AB12CD34EF");
    expect(extractTrackingId("ga4", "g-ab12cd34ef")).toBe("G-AB12CD34EF");
    expect(extractTrackingId("gtm", "(window,document,'script','dataLayer','GTM-K9X2PQ');")).toBe("GTM-K9X2PQ");
    expect(extractTrackingId("metaPixel", PIXEL_SNIPPET)).toBe("1234567890123456");
    expect(extractTrackingId("metaPixel", '<img src="https://www.facebook.com/tr?id=1234567890123456&ev=PageView">')).toBe("1234567890123456");
    expect(extractTrackingId("googleVerify", '<meta name="google-site-verification" content="aBcD_1234-efGhIjKlMnOp" />')).toBe("aBcD_1234-efGhIjKlMnOp");
    expect(extractTrackingId("bingVerify", '<meta name="msvalidate.01" content="0123456789ABCDEF0123456789ABCDEF" />')).toBe("0123456789ABCDEF0123456789ABCDEF");
    expect(extractTrackingId("ga4", "UA-12345-1")).toBeNull();
    expect(extractTrackingId("metaPixel", "my pixel")).toBeNull();
  });

  it("keeps only ids of the right shape, and consent only with something to ask about", () => {
    expect(parseSiteParts({ tracking: { ga4: "G-AB12CD34EF", gtm: "GTM-<script>", metaPixel: "12345678901234", googleVerify: 'x"><script>', bingVerify: "0123456789ABCDEF0123456789ABCDEF", consent: true } })!.tracking).toEqual({
      ga4: "G-AB12CD34EF",
      metaPixel: "12345678901234",
      bingVerify: "0123456789ABCDEF0123456789ABCDEF",
      consent: true,
    });
    expect(parseSiteParts({ tracking: { googleVerify: "aBcD_1234-efGhIjKlMnOp", consent: true } })!.tracking).toEqual({ googleVerify: "aBcD_1234-efGhIjKlMnOp" });
    expect(parseSiteParts({ tracking: { ga4: "nope" } })).toBeUndefined();
  });

  it("adds verification tags everywhere and the tags only on the live site", () => {
    const c = withTracking({ ga4: "G-AB12CD34EF", metaPixel: "12345678901234", googleVerify: "aBcD_1234-efGhIjKlMnOp", bingVerify: "0123456789ABCDEF0123456789ABCDEF" });
    const live = renderSitePage(c, opts);
    expect(live).toContain('<meta name="google-site-verification" content="aBcD_1234-efGhIjKlMnOp">');
    expect(live).toContain('<meta name="msvalidate.01" content="0123456789ABCDEF0123456789ABCDEF">');
    expect(live).toContain('<script>window.__evdTags={"ga4":"G-AB12CD34EF","gtm":null,"pixel":"12345678901234","consent":false,"app":null};');
    expect(live).toContain('if(window.evdLead)window.evdLead("Quote form")');
    for (const o of [{ ...opts, preview: true }, { ...opts, preview: true, editor: true }]) {
      const html = renderSitePage(c, o);
      expect(html).not.toContain("__evdTags");
      expect(html).toContain("google-site-verification");
    }
    // On the business's own domain, lead messages count only from our host.
    const domain = renderSitePage(c, { ...opts, embedFormOrigin: "https://app.everdoer.com", formFrameBase: "https://app.everdoer.com/s/x/form-frame" });
    expect(domain).toContain('"app":"https://app.everdoer.com"');
    expect(renderSitePage(withTracking({ googleVerify: "aBcD_1234-efGhIjKlMnOp" }), opts)).not.toContain("__evdTags");
  });

  it("loads the tags, counts leads and calls, and trusts frame messages only from the app", async () => {
    const { TRACKING_SCRIPT } = await import("@/server/services/dfy/site-render-blocks");
    const w = window as unknown as Record<string, unknown>;
    const run = (cfg: Record<string, unknown>) => {
      w.__evdTags = { ga4: null, gtm: null, pixel: null, consent: false, app: null, ...cfg };
      new Function(TRACKING_SCRIPT)();
    };
    const reset = () => {
      for (const k of ["__evdTags", "evdLead", "fbq", "_fbq", "gtag", "dataLayer"]) delete w[k];
      document.head.querySelectorAll("script[src]").forEach((s) => s.remove());
      document.body.innerHTML = "";
      localStorage.clear();
    };
    reset();
    try {
      document.head.appendChild(document.createElement("script"));
      run({ ga4: "G-AB12CD34EF", pixel: "12345678901234", app: "https://app.everdoer.com" });
      const srcs = [...document.head.querySelectorAll("script[src]")].map((s) => s.getAttribute("src"));
      expect(srcs).toEqual(expect.arrayContaining(["https://www.googletagmanager.com/gtag/js?id=G-AB12CD34EF", "https://connect.facebook.net/en_US/fbevents.js"]));
      const fbq = w.fbq as { queue: unknown[][] };
      const dl = w.dataLayer as unknown[];
      expect(fbq.queue.map((a) => Array.from(a))).toEqual([
        ["init", "12345678901234"],
        ["track", "PageView"],
      ]);
      (w.evdLead as (f: string) => void)("Spring sign-up");
      expect(Array.from(fbq.queue[2])).toEqual(["track", "Lead", { content_name: "Spring sign-up" }]);
      expect(Array.from(dl[dl.length - 1] as ArrayLike<unknown>)).toEqual(["event", "generate_lead", { form_name: "Spring sign-up" }]);
      document.body.innerHTML = '<a href="tel:+17055550100">Call</a>';
      document.body.addEventListener("click", (e) => e.preventDefault());
      (document.querySelector("a") as HTMLAnchorElement).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      expect(Array.from(fbq.queue[3])).toEqual(["track", "Contact"]);
      window.dispatchEvent(new MessageEvent("message", { data: { evdForm: 1, lead: "Frame form" }, origin: "https://evil.example" }));
      expect(fbq.queue).toHaveLength(4);
      window.dispatchEvent(new MessageEvent("message", { data: { type: "evform:submitted" }, origin: "https://app.everdoer.com" }));
      expect(Array.from(fbq.queue[4])).toEqual(["track", "Lead", { content_name: "Quote form" }]);
    } finally {
      reset();
    }
  });

  it("with consent on, asks first and loads nothing until OK", async () => {
    const { TRACKING_SCRIPT } = await import("@/server/services/dfy/site-render-blocks");
    const w = window as unknown as Record<string, unknown>;
    const run = () => {
      w.__evdTags = { ga4: null, gtm: "GTM-K9X2PQ", pixel: null, consent: true, app: null };
      new Function(TRACKING_SCRIPT)();
    };
    const cleanup = () => {
      for (const k of ["__evdTags", "evdLead", "dataLayer"]) delete w[k];
      document.head.querySelectorAll("script[src]").forEach((s) => s.remove());
      document.body.innerHTML = "";
      localStorage.clear();
    };
    cleanup();
    try {
      run();
      expect(document.head.querySelector("script[src*=gtm]")).toBeNull();
      const note = document.querySelector(".cnote") as HTMLElement;
      expect(note).not.toBeNull();
      (note.querySelector("button[data-ok]") as HTMLButtonElement).click();
      expect(document.querySelector(".cnote")).toBeNull();
      expect(localStorage.getItem("evd-consent")).toBe("yes");
      expect(document.head.querySelector("script[src*=gtm]")!.getAttribute("src")).toBe("https://www.googletagmanager.com/gtm.js?id=GTM-K9X2PQ");
      // A later page: already answered yes, no notice.
      document.head.querySelectorAll("script[src]").forEach((s) => s.remove());
      run();
      expect(document.querySelector(".cnote")).toBeNull();
      expect(document.head.querySelector("script[src*=gtm]")).not.toBeNull();
      // "No thanks" is remembered too.
      cleanup();
      run();
      (document.querySelector(".cnote-no") as HTMLButtonElement).click();
      expect(localStorage.getItem("evd-consent")).toBe("no");
      run();
      expect(document.querySelector(".cnote")).toBeNull();
      expect(document.head.querySelector("script[src*=gtm]")).toBeNull();
    } finally {
      cleanup();
    }
  });
});
