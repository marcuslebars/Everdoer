// @vitest-environment node
/**
 * The address a visitor gives a preview build (docs/live-demo.md, "Preview builds"): what is
 * read, and what is turned away before anything is spent.
 */
import { describe, expect, it } from "vitest";

import { addressKey, checkPreviewWebsite, isNotABusinessSite, PREVIEW_WEBSITE_ERRORS, PREVIEW_WEBSITE_MAX, SITE_KEY_RE } from "@/server/services/demo-sessions/website";

/** An address with a login in it (built here so no made-up login sits in the source for a secret scanner to find). */
function withLogin(address: string): string {
  const url = new URL(address);
  url.username = "someone";
  url.password = "x";
  return url.toString();
}

describe("addressKey", () => {
  it("is the host and the path: the same however the address was typed, different for another page", () => {
    const same = ["https://northshoresnow.ca/", "http://northshoresnow.ca", "https://www.northshoresnow.ca/", "https://WWW.NORTHSHORESNOW.CA//"];
    expect(new Set(same.map(addressKey))).toEqual(new Set(["northshoresnow.ca"]));
    expect(addressKey("https://northshoresnow.ca/services/")).toBe("northshoresnow.ca/services");
    expect(addressKey("https://sites.google.com/view/acme")).not.toBe(addressKey("https://sites.google.com/view/bob"));
    expect(addressKey("https://sites.google.com/view/Acme")).not.toBe(addressKey("https://sites.google.com/view/acme"));
    expect(() => addressKey("not a url")).toThrow();
  });
});

describe("checkPreviewWebsite", () => {
  it("accepts a business's own site however it was typed", () => {
    const cases: Array<[string, string, string]> = [
      ["northshoresnow.ca", "https://northshoresnow.ca/", "northshoresnow.ca"],
      ["  WWW.NorthShoreSnow.CA  ", "https://www.northshoresnow.ca/", "northshoresnow.ca"],
      ["https://www.northshoresnow.ca/services/", "https://www.northshoresnow.ca/services/", "northshoresnow.ca"],
      ["http://northshoresnow.ca", "http://northshoresnow.ca/", "northshoresnow.ca"],
      ["northshoresnow.ca.", "https://northshoresnow.ca/", "northshoresnow.ca"],
      ["shop.acme.co.uk/plumbing", "https://shop.acme.co.uk/plumbing", "shop.acme.co.uk"],
      ["https://sites.google.com/view/acme-plumbing", "https://sites.google.com/view/acme-plumbing", "sites.google.com"],
      ["acme.wixsite.com/home", "https://acme.wixsite.com/home", "acme.wixsite.com"],
      ["https://northshoresnow.ca:443/", "https://northshoresnow.ca/", "northshoresnow.ca"],
    ];
    for (const [typed, website, siteKey] of cases) {
      expect(checkPreviewWebsite(typed), typed).toEqual({ ok: true, website, siteKey });
      expect(siteKey).toMatch(SITE_KEY_RE);
    }
  });

  it("never keeps a query string or a fragment", () => {
    const result = checkPreviewWebsite("https://northshoresnow.ca/services?utm_source=x&email=dave@example.com#prices");
    expect(result).toEqual({ ok: true, website: "https://northshoresnow.ca/services", siteKey: "northshoresnow.ca" });
    for (const typed of ["northshoresnow.ca/?a=1", "northshoresnow.ca/#top", "northshoresnow.ca?x", "northshoresnow.ca/a%3Fb"]) {
      const checked = checkPreviewWebsite(typed);
      expect(checked.ok, typed).toBe(true);
      if (checked.ok) expect(checked.website, typed).not.toMatch(/[?#]/);
    }
  });

  it("refuses what isn't an address", () => {
    for (const typed of [undefined, null, 7, {}, "", "   ", "acme", "my website", "acme .ca", "javascript:alert(1)", "ftp://acme.ca", "file:///etc/passwd", "https://", "x".repeat(PREVIEW_WEBSITE_MAX * 2 + 1), `acme.ca/${"a".repeat(PREVIEW_WEBSITE_MAX)}`]) {
      expect(checkPreviewWebsite(typed), String(typed).slice(0, 40)).toEqual({ ok: false, code: "invalid", error: PREVIEW_WEBSITE_ERRORS.invalid });
    }
  });

  it("refuses a bare IP address", () => {
    for (const typed of ["93.184.216.34", "http://93.184.216.34/", "https://[2606:4700:4700::1111]/"]) {
      expect(checkPreviewWebsite(typed), typed).toMatchObject({ ok: false, code: "invalid" });
    }
  });

  it("refuses anything that isn't on the public internet, before a single request", () => {
    for (const typed of [
      "localhost",
      "http://localhost:3000",
      "http://127.0.0.1/",
      "http://10.0.0.5/admin",
      "http://192.168.1.1",
      "http://169.254.169.254/latest/meta-data/",
      "http://[::1]/",
      "http://metadata.google.internal/",
      "https://intranet.local/",
      "https://db.internal/",
      "https://acme.ca:8443/",
      "https://acme.ca:22/",
      withLogin("https://acme.ca/"),
    ]) {
      const result = checkPreviewWebsite(typed);
      expect(result.ok, typed).toBe(false);
      // "invalid" for the shapes that aren't a name at all; "unreachable" for the rest. Never accepted.
      if (result.ok === false) expect(["unreachable", "invalid"], typed).toContain(result.code);
    }
    expect(withLogin("https://acme.ca/")).toMatch(/^https:\/\/[^/@]+@acme\.ca\/$/);
    expect(checkPreviewWebsite(withLogin("https://acme.ca/"))).toEqual({ ok: false, code: "unreachable", error: PREVIEW_WEBSITE_ERRORS.unreachable });
    expect(checkPreviewWebsite("https://acme.ca:8443/")).toEqual({ ok: false, code: "unreachable", error: PREVIEW_WEBSITE_ERRORS.unreachable });
    expect(checkPreviewWebsite("https://db.internal/")).toMatchObject({ code: "unreachable" });
  });

  it("turns a social or listing page away with a sentence that says what to enter", () => {
    for (const typed of [
      "facebook.com/northshoresnow",
      "https://www.facebook.com/northshoresnow",
      "m.facebook.com/northshoresnow",
      "https://l.facebook.com/l.php",
      "instagram.com/northshoresnow",
      "https://ca.linkedin.com/company/northshore",
      "x.com/northshore",
      "tiktok.com/@northshore",
      "youtube.com/@northshore",
      "yelp.ca/biz/northshore-snow-midland",
      "linktr.ee/northshore",
      "homestars.com/companies/123",
      "g.page/northshore",
      "https://maps.app.goo.gl/abc123",
      "https://www.google.com/maps/place/Northshore",
      "google.ca/search",
      "business.google.com/dashboard",
    ]) {
      expect(checkPreviewWebsite(typed), typed).toEqual({ ok: false, code: "not_a_site", error: PREVIEW_WEBSITE_ERRORS.not_a_site });
    }
    expect(PREVIEW_WEBSITE_ERRORS.not_a_site).toMatch(/your business's own website/);
  });

  it("doesn't mistake a business for a social network by its name", () => {
    for (const host of ["xfacebook.com", "facebook.com.acme.ca", "notinstagram.ca", "yelp.acme.ca", "sites.google.com", "x.company", "max.com", "myx.com"]) {
      expect(isNotABusinessSite(host), host).toBe(false);
      expect(checkPreviewWebsite(host).ok, host).toBe(true);
    }
    for (const host of ["FACEBOOK.com", "www.instagram.com", "mobile.twitter.com", "fb.me", "maps.google.com", "www.google.ca"]) expect(isNotABusinessSite(host), host).toBe(true);
  });
});
