/** Site checkup (docs/site-builder.md → "Site checkup"). */
import { describe, expect, it } from "vitest";

import type { SiteBlock, SiteCustomPage } from "@/lib/site-blocks";
import { siteCheckup, type CheckupInput } from "@/lib/site-checkup";

const base: CheckupInput = { blocks: [], customPages: [], menu: null, parts: null, posts: [], redirects: [], targets: ["", "about-us"], hasLogo: true, hasPhotos: true, hasQuote: true };
const b = (x: Record<string, unknown>) => ({ hidden: false, tone: "plain", ...x }) as unknown as SiteBlock;

describe("site checkup", () => {
  it("a tidy site has nothing to say", () => {
    expect(siteCheckup({ ...base, blocks: [b({ id: "intro", type: "text", heading: "Hi", body: "There" })] })).toEqual([]);
  });

  it("finds empty blocks, broken #links, photos without descriptions; fixes first; hidden blocks skipped", () => {
    const page: SiteCustomPage = {
      id: "p-about",
      path: "about-us",
      title: "About us",
      description: "",
      showQuote: true,
      hidden: false,
      blocks: [b({ id: "cta1", type: "cta", heading: "Go", text: "", button: { label: "See prices", href: "#services" } })],
    } as SiteCustomPage;
    const issues = siteCheckup({
      ...base,
      blocks: [
        b({ id: "empty", type: "text", heading: "", body: "" }),
        b({ id: "gal", type: "gallery", heading: "Work", images: [{ url: "https://x/1.jpg", alt: "" }, { url: "https://x/2.jpg", alt: "Truck" }, { url: "https://x/3.jpg", alt: " " }] }),
        b({ id: "btns", type: "buttons", heading: "", items: [{ label: "Jump", href: "#b-nowhere", style: "primary" }, { label: "Quote", href: "#quote", style: "primary" }, { label: "Work", href: "#b-gal", style: "primary" }] }),
        b({ id: "secret", type: "text", heading: "", body: "", hidden: true }),
      ],
      customPages: [page],
    });
    expect(issues.map((i) => [i.level, i.id])).toEqual([
      ["fix", "empty:empty"],
      ["fix", "anchor:btns:#b-nowhere"],
      ["fix", "anchor:cta1:#services"],
      ["tip", "alt:gal"],
      ["tip", "pagedesc:p-about"],
    ]);
    expect(issues.find((i) => i.id === "alt:gal")!.message).toMatch(/^2 photos have no description/);
    expect(issues.find((i) => i.id === "anchor:cta1:#services")!.message).toContain("a section on the home page, not this page");
    expect(issues.find((i) => i.id === "anchor:cta1:#services")!.where).toEqual({ kind: "block", id: "cta1", pageId: "p-about" });
    expect(issues[0].place).toBe("Home page · Text");
  });

  it("checks the menu, posts, redirects, the pop-up, the tab icon and share picture", () => {
    const issues = siteCheckup({
      ...base,
      hasLogo: false,
      hasPhotos: false,
      customPages: [{ id: "p-old", path: "old", title: "Old", description: "x", showQuote: true, hidden: true, blocks: [] } as unknown as SiteCustomPage],
      menu: [
        { id: "m-1", label: "Old page", kind: "page", pageId: "p-old" },
        { id: "m-2", label: "Tips", kind: "posts" },
        { id: "m-3", label: "Jump", kind: "link", href: "#b-gone" },
      ],
      posts: [
        { id: "p-a1", slug: "a", title: "Empty", date: "2026-01-01", excerpt: "", body: "" },
        { id: "p-b1", slug: "b", title: "Draft", date: "2026-01-01", excerpt: "", body: "", draft: true, cover: { url: "https://x/c.jpg", alt: "" } },
      ],
      redirects: [
        { id: "r-a1", from: "/x", to: "gone-page" },
        { id: "r-b1", from: "/y", to: "https://elsewhere.example/" },
        { id: "r-c1", from: "/z", to: "about-us" },
      ],
      parts: { popup: { heading: "Hi", trigger: "delay", delay: 2, repeat: "once" }, seo: { title: "x".repeat(65) } },
    });
    const ids = issues.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(["menuhidden:m-1", "menuanchor:m-3", "postbody:p-a1", "redirectgone", "postexcerpt:p-a1", "postalt:p-b1", "popupsoon", "hometitle", "favicon", "shareimage"]));
    // "Tips" in the menu: no live post yet (p-a1 is live but empty; it counts as published).
    expect(ids).not.toContain("menuposts:m-2");
    expect(issues.find((i) => i.id === "redirectgone")!.message).toBe("A redirect goes to a page that isn't on the site.");
    expect(issues.find((i) => i.id === "popupsoon")!.where).toEqual({ kind: "panel", panel: "popup" });
    const fixes = issues.filter((i) => i.level === "fix").length;
    expect(issues.slice(0, fixes).every((i) => i.level === "fix")).toBe(true);
  });
});
