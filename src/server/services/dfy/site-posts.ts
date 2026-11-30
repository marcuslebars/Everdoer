import { cleanLine } from "@/lib/site-blocks";
import { DEFAULT_BLOG, livePosts, POST_ID_RE, POST_SLUG_RE, postSlug, SITE_POST_LIMITS as L, type SiteBlog, type SitePost } from "@/lib/site-posts";

import { cleanImage, cleanText } from "./site-blocks";
import { esc, safeHref } from "./site-render";

/**
 * Posts (docs/site-builder.md → "Posts"): cleaning what the builder sends, turning a post's
 * lightly formatted text into safe HTML, and the RSS feed. PURE.
 */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function validDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = DATE_RE.exec(v);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) && Number(m[1]) >= 1990 && Number(m[1]) <= 2100 ? v : null;
}

/**
 * The posts, untrusted: up to SITE_POST_LIMITS.posts, each with a title; ids and addresses made
 * unique (a clash gets "-2"), dates checked (else today), bodies cleaned of control characters.
 * Kept in the order given (the list on the site sorts by date).
 */
export function parsePosts(raw: unknown, today: string = new Date().toISOString().slice(0, 10)): SitePost[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set<string>();
  const slugs = new Set<string>();
  const out: SitePost[] = [];
  for (const item of raw) {
    if (out.length >= L.posts) break;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    const title = cleanLine(r.title, L.title);
    if (!title) continue;
    let id = typeof r.id === "string" && POST_ID_RE.test(r.id) && !ids.has(r.id) ? r.id : "";
    for (let n = out.length + 1; !id || ids.has(id); n += 1) id = `p-post${n}`;
    ids.add(id);
    const wanted = typeof r.slug === "string" && POST_SLUG_RE.test(r.slug) ? r.slug : "";
    const slug = wanted && !slugs.has(wanted) ? wanted : postSlug(wanted || title, slugs);
    slugs.add(slug);
    const post: SitePost = {
      id,
      slug,
      title,
      date: validDate(r.date) ?? today,
      excerpt: cleanText(r.excerpt, L.excerpt).replace(/\n+/g, " "),
      body: cleanText(r.body, L.body),
    };
    const cover = cleanImage(r.cover);
    if (cover) post.cover = cover;
    if (r.draft === true) post.draft = true;
    const description = cleanLine(r.description, L.description);
    if (description) post.description = description;
    out.push(post);
  }
  return out;
}

/** The list page's title and intro (missing = ours). */
export function parseBlog(raw: unknown): SiteBlog | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const title = cleanLine(r.title, L.blogTitle);
  const intro = cleanText(r.intro, L.blogIntro).replace(/\n+/g, " ");
  if (!title && !intro) return undefined;
  return { title: title || DEFAULT_BLOG.title, intro };
}

// ── Body → HTML ─────────────────────────────────────────────────────────────

/** A link's address: https/http, a #section, tel: or mailto:. Already escaped for an attribute. */
function linkHref(raw: string): string | null {
  if (/^#[a-z][a-z0-9-]{0,40}$/i.test(raw)) return raw;
  if (/^tel:\+?\d{7,15}$/.test(raw)) return raw;
  if (/^mailto:[^\s@<>"'?&]+@[^\s@<>"'?&]+$/i.test(raw)) return esc(raw);
  return safeHref(raw);
}

/** Bold, italic and highlight on already-escaped text (the markers are plain ASCII, never escaped). */
function emphasis(escaped: string): string {
  return escaped
    .replace(/\*\*([^*\n]+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*(?=\S)([^*\n]*?\S)\*(?!\w)/g, "$1<em>$2</em>")
    .replace(/(^|[^\w])_(?=\S)([^_\n]*?\S)_(?!\w)/g, "$1<em>$2</em>")
    .replace(/==([^=\n]+?)==/g, '<mark class="hl">$1</mark>');
}

/** One line or paragraph's inline formatting: links first (on the raw text), the rest escaped. */
export function postInline(raw: string): string {
  const re = /\[([^\]\n]{1,200})\]\(([^)\s]{1,2000})\)/g;
  let out = "";
  let last = 0;
  for (let m = re.exec(raw); m; m = re.exec(raw)) {
    out += emphasis(esc(raw.slice(last, m.index)));
    const href = linkHref(m[2]);
    const text = emphasis(esc(m[1]));
    out += href ? `<a href="${href}"${/^https?:/i.test(m[2]) ? ' rel="noopener"' : ""}>${text}</a>` : text;
    last = m.index + m[0].length;
  }
  return out + emphasis(esc(raw.slice(last)));
}

/**
 * A post's text as HTML. Paragraphs are blank-line separated; a paragraph whose lines all start
 * with "- " / "* " is a list, "1. " a numbered list, "> " a quote; "## " / "### " lines are
 * headings (h2/h3); a line that is only ![description](https://…) is a photo. Everything is
 * escaped; only https/http photos and the link kinds above get through.
 */
export function renderPostBody(body: string): string {
  const out: string[] = [];
  for (const block of body.replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const lines = block.split("\n").filter((l) => l.trim());
    // Headings and photos can sit inside a paragraph block: the lines between them group up.
    let run: string[] = [];
    const flush = () => {
      if (run.length) out.push(textBlock(run));
      run = [];
    };
    for (const line of lines) {
      const h = /^(#{2,3})\s+(.+)$/.exec(line);
      const img = /^!\[([^\]\n]{0,200})\]\((https?:\/\/[^)\s]{1,2000})\)$/.exec(line.trim());
      if (h) {
        flush();
        out.push(`<h${h[1].length}>${postInline(h[2])}</h${h[1].length}>`);
      } else if (img) {
        flush();
        const src = safeHref(img[2]);
        if (src) out.push(`<figure class="post-img"><img src="${src}" alt="${esc(img[1])}" loading="lazy" decoding="async">${img[1] ? `<figcaption>${esc(img[1])}</figcaption>` : ""}</figure>`);
      } else run.push(line);
    }
    flush();
  }
  return out.join("\n");
}

/** Lines that aren't headings or photos: a list, a numbered list, a quote, or a paragraph. */
function textBlock(lines: string[]): string {
  if (lines.every((l) => /^[-*]\s+/.test(l))) return `<ul>${lines.map((l) => `<li>${postInline(l.replace(/^[-*]\s+/, ""))}</li>`).join("")}</ul>`;
  if (lines.every((l) => /^\d{1,3}[.)]\s+/.test(l))) return `<ol>${lines.map((l) => `<li>${postInline(l.replace(/^\d{1,3}[.)]\s+/, ""))}</li>`).join("")}</ol>`;
  if (lines.every((l) => /^>\s?/.test(l))) return `<blockquote><p>${lines.map((l) => postInline(l.replace(/^>\s?/, ""))).join("<br>")}</p></blockquote>`;
  return `<p>${lines.map(postInline).join("<br>")}</p>`;
}

/** A post's text with the formatting removed (descriptions, the feed, reading time). */
export function postPlainText(body: string): string {
  return body
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^(#{2,3}|[-*]|\d+[.)]|>)\s+/gm, "")
    .replace(/\*\*|==/g, "")
    .replace(/(^|\s)[*_](?=\S)|(?<=\S)[*_](?=\s|$)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** About how long a post takes to read (200 words a minute, at least 1). */
export function readingMinutes(body: string): number {
  const words = postPlainText(body).split(" ").filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}

// ── Feed ────────────────────────────────────────────────────────────────────

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** RSS 2.0 for the live posts (newest first, at most 20), with absolute links. */
export function postsFeedXml(posts: SitePost[] | undefined, site: { name: string; homeUrl: string; blog?: SiteBlog }): string {
  const home = site.homeUrl.replace(/\/+$/, "");
  const blog = site.blog ?? DEFAULT_BLOG;
  const items = livePosts(posts)
    .slice(0, 20)
    .map((p) => {
      const url = `${home}/posts/${p.slug}`;
      const [y, m, d] = p.date.split("-").map(Number);
      const pub = new Date(Date.UTC(y, m - 1, d, 12)).toUTCString();
      const summary = p.excerpt || postPlainText(p.body).slice(0, 300);
      return `  <item>
    <title>${xml(p.title.replace(/==/g, ""))}</title>
    <link>${xml(url)}</link>
    <guid isPermaLink="true">${xml(url)}</guid>
    <pubDate>${pub}</pubDate>
    <description>${xml(summary)}</description>
  </item>`;
    })
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>${xml(`${blog.title} | ${site.name}`)}</title>
  <link>${xml(`${home}/posts`)}</link>
  <atom:link href="${xml(`${home}/posts/feed.xml`)}" rel="self" type="application/rss+xml"/>
  <description>${xml(blog.intro || `${blog.title} from ${site.name}`)}</description>
  <language>en-ca</language>
${items}
</channel>
</rss>
`;
}
