/**
 * Redirects and the page-not-found page (docs/site-builder.md → "Redirects and page not found"):
 * old addresses (often from the site the business had before) sent on to a page of this site or
 * another address with a permanent (301) redirect, so links and Google rankings carry over.
 * Stored in company_sites.content.settings.redirects / .notFound, cleaned by parseRedirects
 * (server). PURE.
 */

export interface SiteRedirect {
  id: string;
  /** The old address's path, normalised ("/about-us.html"; lowercase, no trailing slash, no query). */
  from: string;
  /** Where it goes: a path of this site ("" = home, "roof-snow-removal", "posts/spring-tips") or an https address. */
  to: string;
}

/** The owner's page-not-found page; set = shown (with links to the site's pages), missing = as before. */
export interface SiteNotFound {
  heading: string;
  text: string;
}

export const SITE_REDIRECT_LIMITS = { redirects: 150, from: 200, heading: 80, text: 300 } as const;
export const DEFAULT_NOT_FOUND: SiteNotFound = { heading: "We can't find that page", text: "It may have moved or never existed. Here's where to go instead." };
export const REDIRECT_ID_RE = /^r-[a-z0-9]{3,24}$/;
/** A site path a redirect can point at: home, one page, or one post. */
export const SITE_TARGET_RE = /^(?:[a-z0-9-]{1,64}(?:\/[a-z0-9-]{1,64})?)?$/;

/**
 * The path part of what the owner typed or pasted (a path, or a whole old address), normalised the
 * way requests are matched: decoded where safe, lowercase, single slashes, no trailing slash, no
 * query or #fragment. Null for the home page itself or anything that can't be a path.
 */
export function normalizeRedirectPath(input: string): string | null {
  let raw = (input ?? "").trim();
  if (!raw) return null;
  // A whole address: keep only its path.
  const m = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(.*)$/i.exec(raw);
  if (m) raw = m[1] || "/";
  else if (/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?=[/?#]|$)/i.test(raw) && !raw.startsWith("/")) raw = raw.replace(/^[^/?#]+/, "") || "/";
  raw = raw.replace(/[?#].*$/, "");
  try {
    raw = decodeURIComponent(raw);
  } catch {
    /* keep it as typed */
  }
  if (!raw.startsWith("/")) raw = `/${raw}`;
  let path = raw.toLowerCase().replace(/\/{2,}/g, "/").replace(/\/+$/, "");
  path = path.replace(/\s+/g, "-");
  if (!path || path === "/") return null;
  if (path.length > SITE_REDIRECT_LIMITS.from) return null;
  if (!/^\/[\p{L}\p{N}\-._~/%+()!,]+$/u.test(path)) return null;
  if (path.split("/").some((seg) => seg === ".." || seg === ".")) return null;
  return path;
}

/** "https://x.ca/a" stays; "/roof-snow-removal/" → "roof-snow-removal"; "/" → "". Null if it's neither. */
export function normalizeRedirectTarget(input: string): string | null {
  const raw = (input ?? "").trim();
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
    } catch {
      return null;
    }
  }
  const path = raw.replace(/^\/+|\/+$/g, "").toLowerCase();
  return SITE_TARGET_RE.test(path) ? path : null;
}

/**
 * Lines the owner pasted ("old new" per line, separated by spaces, a tab, a comma or "->"), e.g.
 * exported from their old site's page list. Returns the good pairs and the lines that weren't.
 */
export function parseRedirectLines(text: string): { pairs: Array<{ from: string; to: string }>; bad: string[] } {
  const pairs: Array<{ from: string; to: string }> = [];
  const bad: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const l = line.trim();
    if (!l || l.startsWith("#")) continue;
    const parts = l.split(/\s*(?:->|→|=>|\t|,|\s)\s*/).filter(Boolean);
    const from = parts.length === 2 ? normalizeRedirectPath(parts[0]) : null;
    const to = parts.length === 2 ? normalizeRedirectTarget(parts[1]) : null;
    if (from && to !== null) pairs.push({ from, to });
    else bad.push(l);
  }
  return { pairs, bad };
}

/** A new redirect id. */
export function newRedirectId(taken: Iterable<string>): string {
  const used = new Set(taken);
  let id = "";
  do id = `r-${Math.random().toString(36).slice(2, 10)}`;
  while (used.has(id) || !REDIRECT_ID_RE.test(id));
  return id;
}
