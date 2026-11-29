/** Site-wide style over the look: fonts, sizes, colours, buttons, corners (docs/site-builder.md). */
import { describe, expect, it } from "vitest";

import { designCss, FONT_PAIRS, fontsHref, parseSiteDesign } from "@/lib/site-design";
import { snowCompany } from "@/server/services/dfy/__fixtures__/sample-sites";
import { buildSiteFacts, defaultSitePagesSettings, factsUsed, parseSiteContent, parseSiteSections, SITE_CONTENT_VERSION, templateSiteCopy, type SiteContent } from "@/server/services/dfy/site-content";
import { renderSitePage } from "@/server/services/dfy/site-render";

const opts = { url: "https://pages.example/n", formKey: null, bookingUrl: null, turnstileSiteKey: null, creditUrl: null };

function content(design: unknown): SiteContent {
  const facts = buildSiteFacts(snowCompany);
  return parseSiteContent({
    version: SITE_CONTENT_VERSION,
    mode: "full",
    facts,
    factsUsed: factsUsed(facts),
    copy: templateSiteCopy(facts, "full"),
    copySource: "template",
    copyNotes: [],
    edits: {},
    settings: { showPrices: true, stockPhoto: true, theme: "bold", color: null, sections: parseSiteSections(null), pages: defaultSitePagesSettings(), blocks: null, design },
    copyNote: null,
    stockPhoto: null,
    generatedAt: "",
  })!;
}

describe("site design", () => {
  it("keeps only valid, clamped fields; nothing set is undefined", () => {
    expect(parseSiteDesign({ fonts: "playfair", headingScale: 300, textSize: 2, headingWeight: 700, headingCase: "upper", accent: "#ABCDEF", background: "red", buttons: "pill", radius: -4 })).toEqual({
      fonts: "playfair",
      headingScale: 140,
      textSize: 15,
      headingCase: "upper",
      accent: "#abcdef",
      buttons: "pill",
      radius: 0,
    });
    expect(parseSiteDesign({ fonts: "comic-sans", headingScale: 100 })).toBeUndefined();
    expect(parseSiteDesign(null)).toBeUndefined();
  });

  it("every pairing makes a Google Fonts URL with only its own families", () => {
    for (const pair of FONT_PAIRS) {
      const href = fontsHref([pair])!;
      expect(href).toMatch(/^https:\/\/fonts\.googleapis\.com\/css2\?family=/);
      expect(href).toContain("&display=swap");
      for (const fam of pair.families) expect(href).toContain(`family=${fam}`);
    }
  });

  it("CSS: fonts, sizes, weights snapped to what the face has, colours with readable cards, buttons, corners", () => {
    const css = designCss({ fonts: "dm-serif", headingWeight: 800, headingScale: 120, textSize: 18, background: "#111827", buttons: "square", radius: 16 });
    expect(css).toContain('font-family:"DM Serif Display",Georgia,serif');
    expect(css).toContain("font-weight:400"); // DM Serif Display only has 400
    expect(css).toContain("calc(clamp(2.1rem,6.2vw,3.6rem) * 1.2)");
    expect(css).toContain("body[class]{font-size:18px}");
    expect(css).toMatch(/--paper:#111827;--card:#[0-9a-f]{6};--rule:#[0-9a-f]{6}/);
    expect(css).toContain("--ink:#f8fafc"); // light text on a dark page
    expect(css).toContain("body[class] .btn{border-radius:2px}");
    expect(css).toContain("{border-radius:16px}");
    expect(designCss(undefined)).toBe("");
  });

  it("the page loads the pairing's fonts instead of the look's, adds the CSS, and uses the button colour", () => {
    const html = renderSitePage(content({ fonts: "oswald", accent: "#16a34a", headingCase: "normal" }), opts);
    expect(html).toContain('href="https://fonts.googleapis.com/css2?family=Oswald:wght@400;600;700&amp;family=Roboto:wght@400;500;700&amp;display=swap"'.replace(/&amp;/g, "&"));
    expect(html).not.toContain("family=Archivo");
    expect(html).toContain('font-family:"Oswald",Impact,sans-serif');
    expect(html).toContain("--a:#16a34a");
    expect(html).toContain(".hero h1.caps{text-transform:none}");
    // Nothing set: exactly the look as before.
    expect(renderSitePage(content(undefined), opts)).toContain("family=Archivo");
  });
});
