import { cleanLine } from "@/lib/site-blocks";
import { DEFAULT_NOT_FOUND, normalizeRedirectPath, normalizeRedirectTarget, REDIRECT_ID_RE, SITE_REDIRECT_LIMITS as L, type SiteNotFound, type SiteRedirect } from "@/lib/site-redirects";

import { cleanText } from "./site-blocks";

/**
 * Redirects and the page-not-found page (docs/site-builder.md → "Redirects and page not found"):
 * cleaning what the builder sends, and finding the redirect for a request. PURE.
 */

/**
 * The redirects, untrusted: each with an old path and a target (a path of this site or an http(s)
 * address); the first one for a path wins; a redirect to itself is dropped. Up to L.redirects.
 */
export function parseRedirects(raw: unknown): SiteRedirect[] {
  if (!Array.isArray(raw)) return [];
  const out: SiteRedirect[] = [];
  const froms = new Set<string>();
  const ids = new Set<string>();
  for (const item of raw) {
    if (out.length >= L.redirects) break;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    const from = typeof r.from === "string" ? normalizeRedirectPath(r.from) : null;
    const to = typeof r.to === "string" ? normalizeRedirectTarget(r.to) : null;
    if (!from || to === null || froms.has(from)) continue;
    if (`/${to}` === from) continue;
    let id = typeof r.id === "string" && REDIRECT_ID_RE.test(r.id) && !ids.has(r.id) ? r.id : "";
    for (let n = out.length + 1; !id || ids.has(id); n += 1) id = `r-redir${n}`;
    ids.add(id);
    froms.add(from);
    out.push({ id, from, to });
  }
  return out;
}

/** The page-not-found page's words (missing = no page of our own: the site's old behaviour). */
export function parseNotFound(raw: unknown): SiteNotFound | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  return { heading: cleanLine(r.heading, L.heading) || DEFAULT_NOT_FOUND.heading, text: cleanText(r.text, L.text).replace(/\n+/g, " ") };
}

/** The redirect for a requested path (matched the way paths are normalised), or null. */
export function findRedirect(redirects: SiteRedirect[] | undefined, path: string): SiteRedirect | null {
  if (!redirects?.length) return null;
  const p = normalizeRedirectPath(path);
  return p ? (redirects.find((r) => r.from === p) ?? null) : null;
}

/** A redirect's absolute address: a path of this site under its home address, or the address itself. */
export function redirectLocation(redirect: SiteRedirect, homeUrl: string): string {
  if (/^https?:\/\//i.test(redirect.to)) return redirect.to;
  const home = homeUrl.replace(/\/+$/, "");
  return redirect.to ? `${home}/${redirect.to}` : `${home}/`;
}
