/** Posts (docs/site-builder.md → "Posts"): the model, cleaning, formatting, pages, block, feed, sitemap, menu, saving and serving. */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

let db: FakeDb;
vi.mock("@/server/supabase/admin", () => ({ createSupabaseAdminClient: () => db.client }));

import { applyPostFormat, formatPostDate, livePosts, newPost, postSlug, postStatus, SITE_POST_LIMITS, todayInZone, type SitePost } from "@/lib/site-posts";
import { siteCheckup } from "@/lib/site-checkup";
import { snowCompany } from "@/server/services/dfy/__fixtures__/sample-sites";
import { parseSiteBlocks, parseSiteMenu } from "@/server/services/dfy/site-blocks";
import { buildSiteFacts, defaultSitePagesSettings, factsUsed, parseSiteContent, parseSiteSections, SITE_CONTENT_VERSION, templateSiteCopy, type SiteContent } from "@/server/services/dfy/site-content";
import { generateSite, setSiteStatus, updateSiteEdits } from "@/server/services/dfy/site-generator";
import { findSitePage, postPages, siteSitemapXml } from "@/server/services/dfy/site-pages";
import { parseBlog, parsePosts, postInline, postPlainText, postsFeedXml, readingMinutes, renderPostBody } from "@/server/services/dfy/site-posts";
import { loadPublishedSitePage } from "@/server/services/dfy/site-public";
import { renderSitePage, renderSiteSubpage } from "@/server/services/dfy/site-render";

const ORG = "org-1";
const opts = { url: "https://pages.crankleads.com/northshore", formKey: "evpk_0123456789abcdef0123456789abcdef", bookingUrl: null, turnstileSiteKey: null, creditUrl: null };

const post = (extra: Partial<SitePost> = {}): SitePost => ({ id: "p-spring1", slug: "spring-checklist", title: "Your ==spring== checklist", date: "2026-03-14", excerpt: "Five things to do before the grass wakes up.", body: "## Rake\n\nRake **early**.\n\n- Rake\n- Aerate", ...extra });

function content(posts: SitePost[], settings: Partial<SiteContent["settings"]> = {}): SiteContent {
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
    settings: { showPrices: true, stockPhoto: true, theme: "auto", color: null, sections: parseSiteSections(null), pages: defaultSitePagesSettings(), blocks: null, customPages: [], menu: null, posts, ...settings },
    copyNote: null,
    stockPhoto: null,
    generatedAt: "2026-11-29T12:00:00.000Z",
  };
}

function seed() {
  db = createFakeDb(
    {
      organizations: [{ id: ORG, platform_brand: "crankleads", crankleads_tier: "close", subscription_status: "active" }],
      companies: [{ id: "c1", organization_id: ORG, ...snowCompany.company, industry_pack: { id: "property-maintenance-snow", version: 1, appliedAt: "", recipes: [] }, online_booking_settings: {}, quote_public_base_url: null }],
      service_catalog_items: snowCompany.catalog.map((item, i) => ({ id: `item-${i}`, organization_id: ORG, company_id: "c1", active: true, ...item })),
      public_form_keys: [],
      company_sites: [],
    },
    { company_sites: [["slug"], ["company_id"]] },
  );
}

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  seed();
});

describe("the post model", () => {
  it("makes addresses from titles, unique, and new drafts dated today", () => {
    expect(postSlug("Spring Clean-up: what's included?")).toBe("spring-clean-up-whats-included");
    expect(postSlug("Tips", ["tips", "tips-2"])).toBe("tips-3");
    expect(postSlug("!!!")).toBe("post");
    const p = newPost([post()], new Date(2026, 10, 30), "Tips");
    expect(p).toMatchObject({ slug: "tips", title: "Tips", date: "2026-11-30", draft: true, body: "" });
    expect(p.id).toMatch(/^p-[a-z0-9]{3,24}$/);
    expect(formatPostDate("2026-03-04")).toBe("March 4, 2026");
    expect(livePosts([post({ id: "p-a", date: "2026-01-01" }), post({ id: "p-b", date: "2026-05-01" }), post({ id: "p-c", draft: true })]).map((x) => x.id)).toEqual(["p-b", "p-a"]);
  });

  it("the toolbar wraps the selection or prefixes its lines, and toggles back off", () => {
    expect(applyPostFormat("make this bold", 10, 14, "bold")).toEqual({ text: "make this **bold**", start: 12, end: 16 });
    expect(applyPostFormat("", 0, 0, "italic").text).toBe("*italic words*");
    const link = applyPostFormat("see our prices", 8, 14, "link");
    expect(link.text).toBe("see our [prices](https://)");
    expect(link.text.slice(link.start, link.end)).toBe("https://");
    expect(applyPostFormat("one\ntwo\nthree", 2, 6, "list").text).toBe("- one\n- two\nthree");
    expect(applyPostFormat("one\ntwo", 0, 7, "numbered").text).toBe("1. one\n2. two");
    expect(applyPostFormat("- one\n- two", 0, 11, "list").text).toBe("one\ntwo");
    expect(applyPostFormat("Intro\nTitle", 7, 7, "h2").text).toBe("Intro\n## Title");
    expect(applyPostFormat("## Title", 3, 3, "h3").text).toBe("### Title");
  });
});

describe("cleaning posts", () => {
  it("keeps titled posts within the limits, with unique ids and addresses and real dates", () => {
    const parsed = parsePosts(
      [
        { id: "p-one", slug: "tips", title: "Tips", date: "2026-02-30", excerpt: "a\nb", body: "x\u0007y", draft: true, cover: { url: "javascript:x" }, description: "d" },
        { id: "p-one", slug: "tips", title: "More tips", date: "2026-02-28" },
        { title: "  " },
        { id: "bad id", slug: "Not Ok!", title: "Third <post>", date: "1980-01-01", cover: { url: "https://img.example/c.jpg", alt: "Truck" } },
      ],
      "2026-11-30",
    );
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toEqual({ id: "p-one", slug: "tips", title: "Tips", date: "2026-11-30", excerpt: "a b", body: "x y", draft: true, description: "d" });
    expect(parsed[1]).toMatchObject({ slug: "tips-2", date: "2026-02-28" });
    expect(parsed[1].id).not.toBe("p-one");
    expect(parsed[2]).toMatchObject({ slug: "third-post", title: "Third <post>", date: "2026-11-30", cover: { url: "https://img.example/c.jpg", alt: "Truck" } });
    const many = parsePosts(Array.from({ length: 60 }, (_, i) => ({ title: `Post ${i}`, body: "b".repeat(20_000) })));
    expect(many).toHaveLength(SITE_POST_LIMITS.posts);
    expect(many[0].body).toHaveLength(SITE_POST_LIMITS.body);
    expect(parseBlog({ title: "", intro: "" })).toBeUndefined();
    expect(parseBlog({ title: "", intro: "Our tips" })).toEqual({ title: "News and tips", intro: "Our tips" });
  });
});

describe("formatting a post", () => {
  it("draws headings, lists, quotes, photos, links and emphasis, and escapes everything else", () => {
    const html = renderPostBody(
      [
        "## Before you start <b>",
        "Rake **early** and *often*, ==really==.\nSecond line.",
        "- one\n- [two](https://example.com/a?b=1&c=2)",
        "1. first\n2. second",
        "> Good advice",
        "![A raked lawn](https://img.example/l.jpg)",
        "### Small heading\nText after it",
      ].join("\n\n"),
    );
    expect(html).toContain("<h2>Before you start &lt;b&gt;</h2>");
    expect(html).toContain('<p>Rake <strong>early</strong> and <em>often</em>, <mark class="hl">really</mark>.<br>Second line.</p>');
    expect(html).toContain('<ul><li>one</li><li><a href="https://example.com/a?b=1&amp;c=2" rel="noopener">two</a></li></ul>');
    expect(html).toContain("<ol><li>first</li><li>second</li></ol>");
    expect(html).toContain("<blockquote><p>Good advice</p></blockquote>");
    expect(html).toContain('<figure class="post-img"><img src="https://img.example/l.jpg" alt="A raked lawn" loading="lazy" decoding="async"><figcaption>A raked lawn</figcaption></figure>');
    expect(html).toContain("<h3>Small heading</h3>\n<p>Text after it</p>");
  });

  it("never lets a script or a bad link through", () => {
    expect(postInline('[click](javascript:void0) <script>x</script> "q"')).toBe('click &lt;script&gt;x&lt;/script&gt; &quot;q&quot;');
    expect(postInline("[call](tel:+17055550100) [mail](mailto:a@b.ca) [jump](#quote)")).toBe('<a href="tel:+17055550100">call</a> <a href="mailto:a@b.ca">mail</a> <a href="#quote">jump</a>');
    const bad = renderPostBody("![x](javascript:alert(1))\n\n[y](data:text/html,hi)");
    expect(bad).not.toMatch(/<img|<a |javascript:|data:/);
    expect(renderPostBody('![x" onerror="alert(1)](https://img.example/a.jpg)')).toContain('alt="x&quot; onerror=&quot;alert(1)"');
    expect(postInline("2 * 3 * 4 and snake_case_name")).toBe("2 * 3 * 4 and snake_case_name");
  });

  it("strips formatting for descriptions and counts reading time", () => {
    expect(postPlainText("## Hi\n\n- **one** [two](https://x.y)\n![p](https://x.y/p.jpg)")).toBe("Hi one two");
    expect(readingMinutes("word ".repeat(450))).toBe(2);
    expect(readingMinutes("")).toBe(1);
  });
});

describe("posts pages", () => {
  it("exist once something is published; drafts only in the owner's preview", () => {
    expect(postPages(content([post({ draft: true })]))).toEqual([]);
    expect(findSitePage(content([post({ draft: true })]), "posts")).toBeNull();
    expect(findSitePage(content([post({ draft: true })]), "posts/spring-checklist", { drafts: true })).toMatchObject({ kind: "post" });
    const c = content([post(), post({ id: "p-old1", slug: "fall", title: "Fall", date: "2025-10-01" })]);
    expect(postPages(c).map((p) => p.path)).toEqual(["posts", "posts/spring-checklist", "posts/fall"]);
    expect(findSitePage(c, "posts/")).toMatchObject({ kind: "posts", label: "News and tips" });
    expect(findSitePage(c, "posts/nope")).toBeNull();
    expect(findSitePage(c, "posts/../x")).toBeNull();
    // "posts" is taken: an owner page called Posts gets another address.
    const withPage = content([post()], { customPages: [{ id: "p-mine", path: "posts", title: "Posts", description: "", showQuote: true, hidden: false, blocks: [] }] as never });
    expect(findSitePage(withPage, "posts-2")).toMatchObject({ kind: "custom" });
  });

  it("draws the list: cards newest first, the feed advertised, Blog markup", () => {
    const c = content([post({ id: "p-old1", slug: "fall", title: "Fall clean-up", date: "2025-10-01", cover: { url: "https://img.example/f.jpg", alt: "Leaves" } }), post()], { blog: { title: "Tips", intro: "From our crew." } });
    const html = renderSiteSubpage(c, opts, findSitePage(c, "posts")!);
    expect(html).toContain("<title>Tips | Northshore Snow &amp; Property</title>");
    expect(html).toContain('<link rel="alternate" type="application/rss+xml" title="Tips | Northshore Snow &amp; Property" href="https://pages.crankleads.com/northshore/posts/feed.xml">');
    expect(html).toContain('<p class="sub">From our crew.</p>');
    const first = html.indexOf("spring-checklist");
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(html.indexOf('href="https://pages.crankleads.com/northshore/posts/fall"'));
    expect(html).toContain('<h2 class="post-card-title">Your <mark class="hl">spring</mark> checklist</h2>');
    expect(html).toContain('<time datetime="2026-03-14">March 14, 2026</time>');
    expect(html).toContain('"@type":"Blog"');
    expect(html).toContain('id="quote"');
  });

  it("draws a post: title, date, reading time, cover, text, more posts, BlogPosting", () => {
    const c = content([post({ cover: { url: "https://img.example/c.jpg", alt: "Rake", focus: { x: 20, y: 30 } } }), post({ id: "p-two1", slug: "two", title: "Second", date: "2026-02-01" })]);
    const html = renderSiteSubpage(c, opts, findSitePage(c, "posts/spring-checklist")!);
    expect(html).toContain("<title>Your spring checklist | Northshore Snow &amp; Property</title>");
    expect(html).toContain('<meta name="description" content="Five things to do before the grass wakes up.">');
    expect(html).toContain('<time datetime="2026-03-14">March 14, 2026</time> · 1 min read');
    expect(html).toContain('<img src="https://img.example/c.jpg" alt="Rake" loading="eager" decoding="async" style="object-position:20% 30%">');
    expect(html).toContain('<div class="post-body"><h2>Rake</h2>');
    expect(html).toContain('<h2 id="post-more">More posts</h2>');
    expect(html).toContain('href="https://pages.crankleads.com/northshore/posts/two"');
    expect(html).toContain('"@type":"BlogPosting"');
    expect(html).toContain('"datePublished":"2026-03-14"');
    expect(html).toContain('<meta property="og:image" content="https://img.example/c.jpg">');
    expect(html).not.toContain('content="noindex"');
    // A draft in the owner's preview: marked, and never indexed.
    const d = content([post({ draft: true })]);
    const preview = renderSiteSubpage(d, { ...opts, preview: true }, findSitePage(d, "posts/spring-checklist", { drafts: true })!);
    expect(preview).toContain('<span class="post-draft">Draft</span>');
    expect(preview).toContain('<meta name="robots" content="noindex">');
  });

  it("the Latest posts block shows the newest live posts, and nothing until there are some", () => {
    const blocks = parseSiteBlocks([{ id: "latest", type: "posts", heading: "From the blog", count: 1 }])!;
    expect(blocks[0]).toMatchObject({ type: "posts", count: 1, showDates: true, showAll: true });
    const c = content([post({ id: "p-old1", slug: "fall", title: "Fall", date: "2025-10-01" }), post(), post({ id: "p-new1", slug: "draft", title: "Draft one", date: "2026-12-01", draft: true })], { blocks });
    const html = renderSitePage(c, opts);
    expect(html).toContain('<h3 class="post-card-title">Your <mark class="hl">spring</mark> checklist</h3>');
    expect(html).not.toContain("post-card-title\">Fall");
    expect(html).not.toContain("Draft one");
    expect(html).toContain('<a class="btn btn-ghost" href="https://pages.crankleads.com/northshore/posts">All news and tips');
    const none = content([], { blocks });
    expect(renderSitePage(none, opts)).not.toContain('id="b-latest"');
    expect(renderSitePage(none, { ...opts, preview: true, editor: true })).toContain("Your latest posts will show here");
  });

  it("the sitemap lists posts with their dates; the feed has the live ones; the menu link waits for one", () => {
    const c = content([post(), post({ id: "p-d1", slug: "secret", title: "Secret", draft: true })]);
    const map = siteSitemapXml(c, "https://acme.ca/", "2026-11-01T00:00:00Z");
    expect(map).toContain("<loc>https://acme.ca/posts</loc><lastmod>2026-11-01</lastmod>");
    expect(map).toContain("<loc>https://acme.ca/posts/spring-checklist</loc><lastmod>2026-03-14</lastmod>");
    expect(map).not.toContain("secret");
    const feed = postsFeedXml(c.settings.posts, { name: "Acme & Co", homeUrl: "https://acme.ca/", blog: c.settings.blog });
    expect(feed).toContain("<title>News and tips | Acme &amp; Co</title>");
    expect(feed).toContain("<link>https://acme.ca/posts/spring-checklist</link>");
    expect(feed).toContain("<title>Your spring checklist</title>");
    expect(feed).toContain("<pubDate>Sat, 14 Mar 2026 12:00:00 GMT</pubDate>");
    expect(feed).not.toContain("Secret");
    const menu = parseSiteMenu([{ id: "m-blog", label: "Tips", kind: "posts" }], []);
    expect(menu).toEqual([{ id: "m-blog", label: "Tips", kind: "posts" }]);
    expect(renderSitePage(content([post()], { menu }), opts)).toContain('href="https://pages.crankleads.com/northshore/posts">Tips</a>');
    expect(renderSitePage(content([post({ draft: true })], { menu }), opts)).not.toContain(">Tips</a>");
  });
});

describe("scheduled posts", () => {
  it("go live on their date at midnight Eastern time", () => {
    // 11 p.m. on Dec 11 in Toronto is already Dec 12 in UTC.
    expect(todayInZone(new Date("2026-12-12T04:00:00Z"))).toBe("2026-12-11");
    expect(todayInZone(new Date("2026-12-12T05:00:00Z"))).toBe("2026-12-12");
    expect(todayInZone(new Date("2026-12-12T05:00:00Z"), "America/Vancouver")).toBe("2026-12-11");
    const later = post({ id: "p-later", slug: "winter-tips", title: "Winter tips", date: "2026-12-12" });
    expect(postStatus(later, "2026-12-11")).toBe("scheduled");
    expect(postStatus(later, "2026-12-12")).toBe("live");
    expect(postStatus({ ...later, draft: true }, "2027-01-01")).toBe("draft");
    expect(livePosts([post(), later], "2026-12-11").map((p) => p.id)).toEqual(["p-spring1"]);
    expect(livePosts([post(), later], "2026-12-12").map((p) => p.id)).toEqual(["p-later", "p-spring1"]);
  });

  it("stay off the site (list, page, feed, sitemap) until then, but show in the builder's preview, marked", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T15:00:00Z"));
    try {
      const later = post({ id: "p-later", slug: "winter-tips", title: "Winter tips", date: "2026-12-12" });
      const c = content([post(), later]);
      expect(findSitePage(c, "posts/winter-tips")).toBeNull();
      expect(postPages(c).map((p) => p.path)).toEqual(["posts", "posts/spring-checklist"]);
      expect(postsFeedXml(c.settings.posts, { name: "Acme", homeUrl: "https://x.example/" })).not.toContain("Winter tips");
      expect(siteSitemapXml(c, "https://x.example/", null)).not.toContain("winter-tips");
      const preview = findSitePage(c, "posts/winter-tips", { drafts: true });
      expect(preview).not.toBeNull();
      const html = renderSiteSubpage(c, { ...opts, preview: true, editor: true }, preview!);
      expect(html).toContain('<span class="post-draft">Scheduled</span>');
      expect(html).toContain('<meta name="robots" content="noindex">');
      const input = { blocks: [], customPages: [], menu: [{ id: "m1", label: "Blog", kind: "posts" as const }], parts: null, posts: [{ ...later, body: "" }], redirects: [], targets: [""], hasLogo: true, hasPhotos: true, hasQuote: true, now: Date.now() };
      const issues = siteCheckup(input);
      expect(issues.find((i) => i.id === "postbody:p-later")?.message).toBe("It's scheduled but has no text.");
      expect(issues.find((i) => i.id === "menuposts:m1")).toBeTruthy();
      // The next morning it's live.
      vi.setSystemTime(new Date("2026-12-12T06:00:00Z"));
      expect(findSitePage(c, "posts/winter-tips")).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("saving and serving posts", () => {
  it("saves cleaned posts, keeps them through other saves, serves pages and the feed once published", async () => {
    await generateSite(db.client, "c1");
    await updateSiteEdits(db.client, "c1", { posts: [post(), { title: "Second", body: "Hi" }, { title: "" }], blog: { title: "Tips", intro: "" } });
    const stored = () => parseSiteContent(db.tables.company_sites[0].content)!;
    expect(stored().settings.posts!.map((p) => p.title)).toEqual(["Your ==spring== checklist", "Second"]);
    expect(stored().settings.blog).toEqual({ title: "Tips", intro: "" });
    await updateSiteEdits(db.client, "c1", { blocks: [{ id: "latest", type: "posts", heading: "Latest" }] });
    expect(stored().settings.posts).toHaveLength(2);
    // Saving posts alone doesn't add a version (versions don't carry posts).
    expect(stored().versions?.[0]?.draft).not.toHaveProperty("posts");
    const slug = String(db.tables.company_sites[0].slug);
    expect(await loadPublishedSitePage(slug, db.client, { kind: "page", path: "posts" })).toBeNull();
    await setSiteStatus(db.client, "c1", "published");
    expect((await loadPublishedSitePage(slug, db.client, { kind: "page", path: "posts/spring-checklist" }))?.html).toContain("<h1");
    expect((await loadPublishedSitePage(slug, db.client, { kind: "feed" }))?.html).toContain("<rss");
    expect(await loadPublishedSitePage(slug, db.client, { kind: "page", path: "posts/nope" })).toBeNull();
    await updateSiteEdits(db.client, "c1", { posts: [] });
    expect(stored().settings.posts).toBeUndefined();
    expect(await loadPublishedSitePage(slug, db.client, { kind: "feed" })).toBeNull();
  });
});
