/** Ready-made pages, blocks and styles for the site builder (docs/site-builder.md → "Templates"). */
import { describe, expect, it } from "vitest";

import { parseSiteDesign } from "@/lib/site-design";
import { blockProblem, newBlockId } from "@/lib/site-builder";
import { blockFromDraft, PAGE_TEMPLATES, pageFromTemplate, SECTION_PRESETS, STYLE_PRESETS, type TemplateContext } from "@/lib/site-templates";
import { SITE_THEME_OPTIONS } from "@/lib/site-style";
import { parseCustomPages, parseSiteBlocks } from "@/server/services/dfy/site-blocks";

const full: TemplateContext = {
  name: "Northshore Snow",
  about: "Family run since 2009.",
  services: Array.from({ length: 14 }, (_, i) => ({ label: `Service ${i + 1}`, blurb: `What service ${i + 1} is.` })),
  faqs: Array.from({ length: 25 }, (_, i) => ({ question: `Question ${i + 1}?`, answer: `Answer ${i + 1}.` })),
  steps: [
    { title: "Call", text: "Tell us" },
    { title: "Book", text: "Pick a time" },
    { title: "Done", text: "We clear it" },
  ],
  photos: Array.from({ length: 30 }, (_, i) => `https://img.example/${i}.jpg`),
};
const empty: TemplateContext = { name: "Northshore Snow", about: "", services: [], faqs: [], steps: [], photos: [] };
const mk = (taken: string[]) => newBlockId(taken);

describe("page templates", () => {
  it("every template makes a page the server keeps whole, with a site full of content", () => {
    for (const t of PAGE_TEMPLATES) {
      const page = pageFromTemplate(t, full, [], "p-abc123", mk);
      const [parsed] = parseCustomPages([page]);
      expect(parsed, t.id).toBeTruthy();
      expect(parsed.blocks.map((b) => b.id), t.id).toEqual(page.blocks.map((b) => b.id));
      expect(new Set(page.blocks.map((b) => b.id)).size).toBe(page.blocks.length);
    }
  });

  it("fills in from the site, within the limits", () => {
    const about = pageFromTemplate(PAGE_TEMPLATES.find((t) => t.id === "about")!, full, [], "p-1", mk);
    expect(about.blocks[0]).toMatchObject({ type: "text", heading: "About Northshore Snow", body: "Family run since 2009." });
    expect(about.blocks.map((b) => b.type)).toEqual(["text", "image_text", "features", "cta"]);
    const services = pageFromTemplate(PAGE_TEMPLATES.find((t) => t.id === "services")!, full, [], "p-2", mk);
    const feats = services.blocks[0] as unknown as { items: unknown[] };
    expect(feats.items).toHaveLength(12);
    const faq = pageFromTemplate(PAGE_TEMPLATES.find((t) => t.id === "faq")!, full, [], "p-3", mk);
    expect((faq.blocks[0] as unknown as { items: unknown[] }).items).toHaveLength(20);
    const work = pageFromTemplate(PAGE_TEMPLATES.find((t) => t.id === "work")!, full, [], "p-4", mk);
    expect((work.blocks[0] as unknown as { images: Array<{ alt: string }> }).images).toHaveLength(24);
    expect((work.blocks[0] as unknown as { images: Array<{ alt: string }> }).images[0].alt).toBe("Work by Northshore Snow");
  });

  it("the landing page's button goes to its own form, and contact pages drop the quote form", () => {
    const t = PAGE_TEMPLATES.find((x) => x.id === "landing")!;
    const page = pageFromTemplate(t, full, [], "p-5", mk);
    const form = page.blocks.find((b) => b.type === "form")!;
    expect((page.blocks[0] as unknown as { button: { href: string } }).button.href).toBe(`#b-${form.id}`);
    expect(page.showQuote).toBe(false);
    expect(parseCustomPages([page])[0].blocks[0]).toMatchObject({ button: { href: `#b-${form.id}` } });
  });

  it("with nothing on the site, leaves out what it can't fill and never invents it", () => {
    for (const t of PAGE_TEMPLATES) {
      const page = pageFromTemplate(t, empty, [], "p-6", mk);
      expect(page.blocks.length, t.id).toBeGreaterThan(0);
      expect(JSON.stringify(page), t.id).not.toMatch(/Service 1|Question 1|img\.example/);
    }
    const about = pageFromTemplate(PAGE_TEMPLATES.find((t) => t.id === "about")!, empty, [], "p-7", mk);
    expect(about.blocks.map((b) => b.type)).toEqual(["text", "cta"]);
    // The gallery waits for photos (the builder says so).
    const work = pageFromTemplate(PAGE_TEMPLATES.find((t) => t.id === "work")!, empty, [], "p-8", mk);
    expect(blockProblem(work.blocks[0])).toBe("Add at least one photo.");
  });

  it("gives each new page its own address", () => {
    const t = PAGE_TEMPLATES.find((x) => x.id === "about")!;
    const first = pageFromTemplate(t, full, [], "p-a", mk);
    expect(pageFromTemplate(t, full, [first], "p-b", mk).path).toBe("about-us-2");
  });
});

describe("ready-made blocks", () => {
  it("each one the site can fill parses as built, and says what's missing otherwise", () => {
    for (const p of SECTION_PRESETS) {
      expect(p.missing(full), p.id).toBeNull();
      const block = blockFromDraft(p.build(full), "b-test01");
      const [parsed] = parseSiteBlocks([block])!;
      expect(parsed, p.id).toMatchObject({ id: "b-test01", type: p.type });
      if ((block as { layout?: unknown }).layout) expect((parsed as { layout?: unknown }).layout, p.id).toEqual((block as { layout?: unknown }).layout);
    }
    const blocked = SECTION_PRESETS.filter((p) => p.missing(empty)).map((p) => p.id);
    expect(blocked).toEqual(["services", "steps", "faq", "photo-banner", "recent-work", "ticker"]);
  });
});

describe("ready-made styles", () => {
  it("are real looks with designs the server keeps as they are", () => {
    const looks = SITE_THEME_OPTIONS.map((o) => o.id);
    for (const s of STYLE_PRESETS) {
      expect(looks, s.id).toContain(s.theme);
      expect(s.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(parseSiteDesign(s.design), s.id).toEqual(s.design);
    }
  });
});
