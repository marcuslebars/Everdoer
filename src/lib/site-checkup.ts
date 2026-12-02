/**
 * Site checkup (docs/site-builder.md → "Site checkup"): what's worth fixing on the draft, each
 * with where to go to fix it. Runs in the browser on every change. PURE.
 *
 * "fix" = something that's broken or won't show (a block with nothing in it, a link to a section
 * that doesn't exist, a redirect to a page that's gone, a published post with no text).
 * "tip"  = something that would help people or Google (photo descriptions, page descriptions,
 * a share picture, a tab icon, a pop-up that opens too soon).
 */
import { blockProblem, blockTitle } from "./site-builder";
import type { BlockImage, BlockLink, SiteBlock, SiteCustomPage, SiteMenuItem } from "./site-blocks";
import type { SiteParts } from "./site-parts";
import { livePosts, postStatus, todayInZone, type SitePost } from "./site-posts";
import type { SiteRedirect } from "./site-redirects";

export type CheckupWhere =
  | { kind: "block"; id: string; pageId: string | null }
  | { kind: "page"; pageId: string }
  | { kind: "post"; id: string }
  | { kind: "panel"; panel: "home" | "menu" | "popup" | "redirects" | "hero" | "header" };

export interface CheckupIssue {
  /** Stable while the problem lasts (for list keys). */
  id: string;
  level: "fix" | "tip";
  /** Where it is, for people ("Home page · Our work"). */
  place: string;
  message: string;
  where: CheckupWhere;
}

export interface CheckupInput {
  blocks: SiteBlock[];
  customPages: SiteCustomPage[];
  menu: SiteMenuItem[] | null;
  parts: SiteParts | null;
  posts: SitePost[];
  redirects: SiteRedirect[];
  /** The site's pages a link or redirect can go to (paths; "" = home). */
  targets: string[];
  /** The business has a logo (the tab icon and share picture fall back to it). */
  hasLogo: boolean;
  /** The business has photos (the share picture falls back to the first). */
  hasPhotos: boolean;
  /** There's a quote form or a phone number (#quote goes somewhere). */
  hasQuote: boolean;
  /** For "this countdown has ended" (ms; default now). */
  now?: number;
}

/** Built-in sections' anchors on the home page. */
const SECTION_ANCHORS = new Set(["main", "top", "quote", "services", "photos", "about"]);

function imagesOf(block: SiteBlock): Array<BlockImage | null> {
  switch (block.type) {
    case "image_text":
      return [block.image];
    case "gallery":
    case "logos":
      return block.images;
    case "team":
      return block.items.map((m) => m.photo);
    case "beforeafter":
      return [block.before, block.after];
    default:
      return [];
  }
}

function linksOf(block: SiteBlock): BlockLink[] {
  switch (block.type) {
    case "image_text":
    case "cta":
    case "countdown":
      return block.button ? [block.button] : [];
    case "buttons":
      return block.items;
    case "pricing":
      return block.items.flatMap((p) => (p.button ? [p.button] : []));
    default:
      return [];
  }
}

/** A #link's problem on a page with these blocks, or null. */
function anchorProblem(href: string, blocks: SiteBlock[], home: boolean, hasQuote: boolean, homeBlocks: SiteBlock[]): string | null {
  if (!href.startsWith("#")) return null;
  const a = href.slice(1).toLowerCase();
  if (a === "quote") return hasQuote ? null : "goes to the quote form, but the site has no quote form or phone number";
  if (home && SECTION_ANCHORS.has(a)) return null;
  const ids = new Set(blocks.flatMap((b) => (b.type === "section" ? [] : [`b-${b.id}`])));
  if (ids.has(a)) return null;
  // On another page, a home-page section or block isn't there.
  if (!home && (SECTION_ANCHORS.has(a) || homeBlocks.some((b) => b.type !== "section" && `b-${b.id}` === a))) return "goes to a section on the home page, not this page";
  return `goes to "${href}", which isn't on this page`;
}

/** Everything worth fixing on the draft, "fix" first, in page order. */
export function siteCheckup(input: CheckupInput): CheckupIssue[] {
  const out: CheckupIssue[] = [];
  const today = todayInZone(new Date(input.now ?? Date.now()));
  const push = (issue: CheckupIssue) => out.push(issue);

  const pages: Array<{ id: string | null; name: string; blocks: SiteBlock[] }> = [
    { id: null, name: "Home page", blocks: input.blocks },
    ...input.customPages.map((p) => ({ id: p.id, name: p.title.replace(/==/g, "") || "Untitled page", blocks: p.blocks })),
  ];
  for (const page of pages) {
    for (const block of page.blocks) {
      if (block.type === "section" || block.hidden) continue;
      const place = `${page.name} · ${blockTitle(block)}`;
      const where: CheckupWhere = { kind: "block", id: block.id, pageId: page.id };
      const problem = blockProblem(block);
      if (problem) push({ id: `empty:${block.id}`, level: "fix", place, message: `Nothing shows yet: ${problem.replace(/\.$/, "").toLowerCase()}. Unfinished blocks are left off the site.`, where });
      for (const link of linksOf(block)) {
        const why = anchorProblem(link.href, page.blocks, page.id === null, input.hasQuote, input.blocks);
        if (why) push({ id: `anchor:${block.id}:${link.href}`, level: "fix", place, message: `The "${link.label || "button"}" button ${why}.`, where });
      }
      if (block.type === "countdown" && Date.parse(block.ends) <= (input.now ?? Date.now())) {
        push({ id: `ended:${block.id}`, level: "fix", place, message: block.after === "hide" ? "The countdown has ended, so visitors don't see it. Pick a new end time or remove it." : "The countdown has ended and shows its message. Pick a new end time or remove it.", where });
      }
      const missingAlt = imagesOf(block).filter((im): im is BlockImage => Boolean(im?.url) && !im!.alt.trim()).length;
      if (missingAlt) push({ id: `alt:${block.id}`, level: "tip", place, message: `${missingAlt === 1 ? "A photo has" : `${missingAlt} photos have`} no description. Descriptions help people using screen readers, and Google.`, where });
    }
  }

  for (const page of input.customPages) {
    if (page.hidden) continue;
    const name = page.title.replace(/==/g, "") || "Untitled page";
    if (!page.description?.trim()) push({ id: `pagedesc:${page.id}`, level: "tip", place: name, message: "No line under the title. It's also what Google shows under the page's name.", where: { kind: "page", pageId: page.id } });
    if (page.seoTitle && page.seoTitle.length > 60) push({ id: `pagetitle:${page.id}`, level: "tip", place: name, message: `Its title in Google is ${page.seoTitle.length} characters; Google cuts it off after about 60.`, where: { kind: "page", pageId: page.id } });
  }

  const seo = input.parts?.seo;
  if (seo?.title && seo.title.length > 60) push({ id: "hometitle", level: "tip", place: "Home page", message: `Its title in Google is ${seo.title.length} characters; Google cuts it off after about 60.`, where: { kind: "panel", panel: "home" } });
  if (!seo?.favicon && !input.hasLogo) push({ id: "favicon", level: "tip", place: "Whole site", message: "No icon for the browser tab. Add one (a square logo works best).", where: { kind: "panel", panel: "home" } });
  if (!seo?.image && !input.hasPhotos && !input.hasLogo) push({ id: "shareimage", level: "tip", place: "Whole site", message: "No picture for when the site is shared on Facebook or in a text. Add a share picture.", where: { kind: "panel", panel: "home" } });
  const hero = input.parts?.hero;
  if (hero?.photo && !hero.photo.alt.trim()) push({ id: "heroalt", level: "tip", place: "Home page · Top of page", message: "The top photo has no description.", where: { kind: "panel", panel: "hero" } });

  // The menu: links to pages that are hidden don't show.
  const hiddenPages = new Map(input.customPages.filter((p) => p.hidden).map((p) => [p.id, p.title]));
  for (const item of input.menu ?? []) {
    if (item.kind === "page" && hiddenPages.has(item.pageId)) push({ id: `menuhidden:${item.id}`, level: "fix", place: "Menu", message: `"${item.label}" goes to a hidden page, so it's left out of the menu.`, where: { kind: "panel", panel: "menu" } });
    if (item.kind === "posts" && !livePosts(input.posts, today).length) push({ id: `menuposts:${item.id}`, level: "tip", place: "Menu", message: `"${item.label}" shows once a post is published.`, where: { kind: "panel", panel: "menu" } });
    if (item.kind === "link") {
      const why = anchorProblem(item.href, input.blocks, true, input.hasQuote, input.blocks);
      if (why) push({ id: `menuanchor:${item.id}`, level: "fix", place: "Menu", message: `"${item.label}" ${why}.`, where: { kind: "panel", panel: "menu" } });
    }
  }

  for (const post of input.posts) {
    const place = `Post · ${post.title.replace(/==/g, "") || "Untitled"}`;
    if (!post.draft && !post.body.trim()) push({ id: `postbody:${post.id}`, level: "fix", place, message: postStatus(post, today) === "scheduled" ? "It's scheduled but has no text." : "It's published but has no text.", where: { kind: "post", id: post.id } });
    if (!post.draft && !post.excerpt.trim()) push({ id: `postexcerpt:${post.id}`, level: "tip", place, message: "No summary. It shows on the list of posts and in Google.", where: { kind: "post", id: post.id } });
    if (post.cover && !post.cover.alt.trim()) push({ id: `postalt:${post.id}`, level: "tip", place, message: "The cover photo has no description.", where: { kind: "post", id: post.id } });
  }

  const targets = new Set(input.targets);
  const gone = input.redirects.filter((r) => !/^https?:/i.test(r.to) && !targets.has(r.to));
  if (gone.length) push({ id: "redirectgone", level: "fix", place: "Redirects", message: `${gone.length === 1 ? "A redirect goes" : `${gone.length} redirects go`} to a page that isn't on the site.`, where: { kind: "panel", panel: "redirects" } });

  const pop = input.parts?.popup;
  if (pop && !pop.off && pop.trigger === "delay" && (pop.delay ?? 8) < 5) push({ id: "popupsoon", level: "tip", place: "Pop-up", message: `It opens after ${pop.delay} seconds. Covering the page that fast annoys people, and Google ranks phone pages with early pop-ups lower. 8 seconds or more is kinder.`, where: { kind: "panel", panel: "popup" } });

  return [...out.filter((i) => i.level === "fix"), ...out.filter((i) => i.level === "tip")];
}
