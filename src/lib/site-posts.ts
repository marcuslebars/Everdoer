/**
 * The site's posts (docs/site-builder.md → "Posts"): a small blog the owner writes in the builder.
 * Stored in company_sites.content.settings.posts (and the list page's title in settings.blog),
 * cleaned by parsePosts (server). PURE: no React, no network.
 *
 * Bodies are plain text with a little formatting (POST_FORMAT_HELP): "## " and "### " headings,
 * "- " and "1. " lists, "> " quotes, **bold**, *italic*, ==highlight==, [links](https://…) and a
 * photo on its own line as ![description](https://…). The server turns that into HTML.
 */
import { pageSlug, type BlockImage } from "./site-blocks";

export interface SitePost {
  id: string;
  /** Its address under /posts/ (unique among the posts). */
  slug: string;
  title: string;
  /** Publication date, YYYY-MM-DD (the list is newest first). */
  date: string;
  /** One or two lines for the list and for Google (≤ 300). */
  excerpt: string;
  cover?: BlockImage;
  body: string;
  /** Not on the site yet (still previews in the builder). */
  draft?: boolean;
  /** Its description in Google, if not the excerpt (≤ 160). */
  description?: string;
}

/** The list page (/posts): its title and a line under it. */
export interface SiteBlog {
  title: string;
  intro: string;
}

export const SITE_POST_LIMITS = { posts: 40, title: 120, slug: 64, excerpt: 300, body: 12000, description: 160, blogTitle: 60, blogIntro: 300 } as const;
export const DEFAULT_BLOG: SiteBlog = { title: "News and tips", intro: "" };
export const POST_ID_RE = /^p-[a-z0-9]{3,24}$/;
export const POST_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export const POST_FORMAT_HELP: Array<[string, string]> = [
  ["## Heading", "a heading (### for a smaller one)"],
  ["- item", "a list (1. for numbered)"],
  ["**bold** and *italic*", "emphasis"],
  ["[words](https://…)", "a link"],
  ["![description](https://…)", "a photo on its own line"],
  ["> words", "a quote"],
];

/** A post's address from its title ("Spring clean-up checklist" → "spring-clean-up-checklist"). */
export function postSlug(title: string, taken: Iterable<string> = []): string {
  const base = pageSlug(title).slice(0, SITE_POST_LIMITS.slug).replace(/-+$/, "") || "post";
  const used = new Set(taken);
  let slug = base;
  for (let n = 2; used.has(slug); n += 1) slug = `${base.slice(0, SITE_POST_LIMITS.slug - String(n).length - 1)}-${n}`;
  return slug;
}

/** Today as YYYY-MM-DD in the visitor's (owner's) own time zone. */
export function todayIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** A new draft post with a fresh id and address. */
export function newPost(posts: SitePost[], now: Date = new Date(), title = "New post"): SitePost {
  const ids = new Set(posts.map((p) => p.id));
  let id = "";
  do id = `p-${Math.random().toString(36).slice(2, 10)}`;
  while (ids.has(id) || !POST_ID_RE.test(id));
  return { id, slug: postSlug(title, posts.map((p) => p.slug)), title, date: todayIso(now), excerpt: "", body: "", draft: true };
}

/**
 * Today's date (YYYY-MM-DD) where the business is. Posts go live on their date at midnight there;
 * Ontario by default, since that's where the businesses are.
 */
export function todayInZone(now: Date = new Date(), zone = "America/Toronto"): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** A post's state: a draft, published with a date still to come (scheduled), or live on the site. */
export function postStatus(post: Pick<SitePost, "draft" | "date">, today: string = todayInZone()): "draft" | "scheduled" | "live" {
  if (post.draft) return "draft";
  return post.date > today ? "scheduled" : "live";
}

/** Posts on the site (published, dated today or before), newest first. */
export function livePosts(posts: SitePost[] | undefined, today: string = todayInZone()): SitePost[] {
  return (posts ?? []).filter((p) => postStatus(p, today) === "live").sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1));
}

/** "2026-03-14" → "March 14, 2026" (the date as written, no time-zone shift). */
export function formatPostDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return `${months[Number(m[2]) - 1] ?? ""} ${Number(m[3])}, ${m[1]}`;
}

export type PostFormat = "h2" | "h3" | "bold" | "italic" | "list" | "numbered" | "quote" | "link";

/**
 * The formatting toolbar: wraps the selection (bold, italic, link) or prefixes its lines (headings,
 * lists, quote). Returns the new text and the selection to restore.
 */
export function applyPostFormat(text: string, start: number, end: number, kind: PostFormat): { text: string; start: number; end: number } {
  const sel = text.slice(start, end);
  const wrap = (before: string, after: string, placeholder: string) => {
    const inner = sel || placeholder;
    const next = text.slice(0, start) + before + inner + after + text.slice(end);
    return { text: next, start: start + before.length, end: start + before.length + inner.length };
  };
  if (kind === "bold") return wrap("**", "**", "bold words");
  if (kind === "italic") return wrap("*", "*", "italic words");
  if (kind === "link") {
    const inner = sel || "link words";
    const next = `${text.slice(0, start)}[${inner}](https://)${text.slice(end)}`;
    const urlAt = start + inner.length + 3;
    return { text: next, start: urlAt, end: urlAt + "https://".length };
  }
  // Line formats: from the start of the first selected line to the end of the last.
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const nl = text.indexOf("\n", end);
  const lineEnd = nl === -1 ? text.length : nl;
  const lines = text.slice(lineStart, lineEnd).split("\n");
  const strip = (l: string) => l.replace(/^(#{2,3} |- |\* |\d+\. |> )/, "");
  const prefix = (l: string, i: number) => (kind === "h2" ? "## " : kind === "h3" ? "### " : kind === "list" ? "- " : kind === "numbered" ? `${i + 1}. ` : "> ") + strip(l);
  const already = lines.every((l) => (kind === "h2" ? /^## /.test(l) : kind === "h3" ? /^### /.test(l) : kind === "list" ? /^[-*] /.test(l) : kind === "numbered" ? /^\d+\. /.test(l) : /^> /.test(l)));
  const out = lines.map((l, i) => (already ? strip(l) : prefix(l, i))).join("\n");
  const next = text.slice(0, lineStart) + out + text.slice(lineEnd);
  return { text: next, start: lineStart, end: lineStart + out.length };
}
