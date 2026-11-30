/** Redirects and the page-not-found page (docs/site-builder.md → "Redirects and page not found"). */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

let db: FakeDb;
vi.mock("@/server/supabase/admin", () => ({ createSupabaseAdminClient: () => db.client }));

import { normalizeRedirectPath, normalizeRedirectTarget, parseRedirectLines } from "@/lib/site-redirects";
import { snowCompany } from "@/server/services/dfy/__fixtures__/sample-sites";
import { parseSiteContent } from "@/server/services/dfy/site-content";
import { generateSite, setSiteStatus, updateSiteEdits } from "@/server/services/dfy/site-generator";
import { pagesRewritePath } from "@/server/services/dfy/site-host";
import { findRedirect, parseNotFound, parseRedirects, redirectLocation } from "@/server/services/dfy/site-redirects";
import { serveSite } from "@/server/services/dfy/site-serve";

const ORG = "org-1";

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

describe("addresses", () => {
  it("normalises old addresses the way requests are matched", () => {
    expect(normalizeRedirectPath("/About-Us/")).toBe("/about-us");
    expect(normalizeRedirectPath("https://www.oldsite.ca/services/Plowing.html?x=1#top")).toBe("/services/plowing.html");
    expect(normalizeRedirectPath("oldsite.ca/blog/spring")).toBe("/blog/spring");
    expect(normalizeRedirectPath("about us")).toBe("/about-us");
    expect(normalizeRedirectPath("/our%20work")).toBe("/our-work");
    expect(normalizeRedirectPath("//a//b/")).toBe("/a/b");
    expect(normalizeRedirectPath("/café")).toBe("/café");
    for (const bad of ["", "/", "https://x.ca/", "/a/../b", "/<script>", "/" + "a".repeat(250)]) expect(normalizeRedirectPath(bad), bad).toBeNull();
    expect(normalizeRedirectTarget("/")).toBe("");
    expect(normalizeRedirectTarget("/Roof-Snow-Removal/")).toBe("roof-snow-removal");
    expect(normalizeRedirectTarget("posts/spring-tips")).toBe("posts/spring-tips");
    expect(normalizeRedirectTarget("https://book.example/a b")).toBe("https://book.example/a%20b");
    expect(normalizeRedirectTarget("javascript:alert(1)")).toBeNull();
    expect(normalizeRedirectTarget("/a/b/c")).toBeNull();
  });

  it("reads a pasted list, and says which lines didn't work", () => {
    const { pairs, bad } = parseRedirectLines("/about-us.html  /\nhttps://old.ca/services/plow -> /snow-plowing\n# a comment\n/blog/x,/posts/x\nonly-one-part\n/a /b /c");
    expect(pairs).toEqual([
      { from: "/about-us.html", to: "" },
      { from: "/services/plow", to: "snow-plowing" },
      { from: "/blog/x", to: "posts/x" },
    ]);
    expect(bad).toEqual(["only-one-part", "/a /b /c"]);
  });

  it("cleans the saved list: first one wins, no redirect to itself, bad ones dropped", () => {
    const r = parseRedirects([
      { id: "r-one", from: "/Old", to: "/" },
      { id: "r-one", from: "/old/", to: "roof" },
      { from: "/loop", to: "loop" },
      { from: "/x", to: "javascript:alert(1)" },
      { from: "/far", to: "https://elsewhere.example/p" },
    ]);
    expect(r.map(({ from, to }) => [from, to])).toEqual([
      ["/old", ""],
      ["/far", "https://elsewhere.example/p"],
    ]);
    expect(new Set(r.map((x) => x.id)).size).toBe(2);
    expect(findRedirect(r, "/OLD/")?.to).toBe("");
    expect(findRedirect(r, "/nope")).toBeNull();
    expect(redirectLocation(r[0], "https://acme.ca/")).toBe("https://acme.ca/");
    expect(redirectLocation({ id: "r-x1", from: "/a", to: "posts/b" }, "https://pages.example/acme")).toBe("https://pages.example/acme/posts/b");
    expect(redirectLocation(r[1], "https://acme.ca/")).toBe("https://elsewhere.example/p");
    expect(parseNotFound({ heading: "", text: "Try these." })).toEqual({ heading: "We can't find that page", text: "Try these." });
    expect(parseNotFound(null)).toBeUndefined();
  });

  it("the pages host sends any other address under a site to its lookup", () => {
    expect(pagesRewritePath("pages.crankleads.com", "/acme/services/old-page.html", undefined, "pages.crankleads.com")).toBe("/s/acme/path.lookup?p=%2Fservices%2Fold-page.html");
    expect(pagesRewritePath("pages.crankleads.com", "/acme/About-Us.html", undefined, "pages.crankleads.com")).toBe("/s/acme/path.lookup?p=%2FAbout-Us.html");
  });
});

describe("serving", () => {
  const get = (path: string) => new Request(`https://pages.example${path}`);

  it("redirects old addresses permanently, shows the owner's not-found page, else the neutral 404", async () => {
    await generateSite(db.client, "c1");
    await updateSiteEdits(db.client, "c1", { redirects: [{ from: "/about-us.html", to: "/" }, { from: "/old-plowing", to: "/posts" }, { from: "/book", to: "https://book.example/x" }] });
    const slug = String(db.tables.company_sites[0].slug);
    const stored = parseSiteContent(db.tables.company_sites[0].content)!;
    expect(stored.settings.redirects).toHaveLength(3);
    // Not published: nothing.
    expect((await serveSite(get("/x"), slug, { kind: "path", path: "/about-us.html" })).status).toBe(404);
    await setSiteStatus(db.client, "c1", "published");
    const home = await serveSite(get("/x"), slug, { kind: "path", path: "/About-Us.html" });
    expect(home.status).toBe(301);
    expect(home.headers.get("location")).toMatch(new RegExp(`/${slug}/$`));
    const single = await serveSite(get("/x"), slug, { kind: "page", path: "old-plowing" });
    expect(single.status).toBe(301);
    expect(single.headers.get("location")).toMatch(new RegExp(`/${slug}/posts$`));
    expect((await serveSite(get("/x"), slug, { kind: "page", path: "book" })).headers.get("location")).toBe("https://book.example/x");
    // No redirect and no not-found page of their own: the neutral 404, unmarked.
    const miss = await serveSite(get("/x"), slug, { kind: "path", path: "/nothing/here" });
    expect(miss.status).toBe(404);
    expect(miss.headers.get("x-everdoer-not-found-page")).toBeNull();
    // With their own page: a branded 404, marked for the Worker, never indexed.
    await updateSiteEdits(db.client, "c1", { notFound: { heading: "Lost?", text: "Try these." } });
    const own = await serveSite(get("/x"), slug, { kind: "path", path: "/nothing/here" });
    expect(own.status).toBe(404);
    expect(own.headers.get("x-everdoer-not-found-page")).toBe("1");
    expect(own.headers.get("x-robots-tag")).toBe("noindex");
    const html = await own.text();
    expect(html).toContain("<h1>Lost?</h1>");
    expect(html).toContain("Try one of these");
    expect(html).toContain(">Home page</a>");
    expect(html).toContain('<meta name="robots" content="noindex">');
    // Real pages still win over redirects.
    expect((await serveSite(get("/x"), slug, { kind: "home" })).status).toBe(200);
  });
});
