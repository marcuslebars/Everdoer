/**
 * The address a visitor gives a preview build (docs/live-demo.md, "Preview builds"): what is
 * accepted, what it is stored and read as, and the sentence for each refusal. PURE.
 *
 * A build reads the business's OWN website. A social page or a directory listing can't be read
 * (they sit behind a login) and isn't theirs to price from, so those are turned away with a
 * sentence that says what to enter instead, before anything is spent.
 */
import { DEFAULT_VOICE_NAME } from "@/server/agent/profile";
import { assertFetchableUrl, normalizeWebsiteUrl } from "@/server/net/safe-fetch";

import { siteKeyOf } from "./card";

export const PREVIEW_WEBSITE_MAX = 300;
/** What "the same website" is keyed by; the database holds site_key to the same shape. */
export const SITE_KEY_RE = /^[a-z0-9][a-z0-9.-]{2,119}$/;

/** Social networks, directories and link pages: these domains and anything under them. */
const NOT_A_BUSINESS_SITE = [
  "facebook.com",
  "fb.com",
  "fb.me",
  "instagram.com",
  "linkedin.com",
  "twitter.com",
  "x.com",
  "tiktok.com",
  "youtube.com",
  "youtu.be",
  "pinterest.com",
  "nextdoor.com",
  "nextdoor.ca",
  "yelp.com",
  "yelp.ca",
  "yellowpages.ca",
  "homestars.com",
  "kijiji.ca",
  "linktr.ee",
  "g.page",
  "goo.gl",
  "share.google",
];
/** Google itself (search results, Maps, a Business Profile); sites.google.com is a real website and stays allowed. */
const GOOGLE_HOSTS = new Set(["google.com", "maps.google.com", "business.google.com", "google.ca", "maps.google.ca"]);

export type PreviewWebsite =
  | { ok: true; /** Scheme, host and path: what is read and stored. */ website: string; /** The host without "www.". */ siteKey: string }
  | { ok: false; code: "invalid" | "not_a_site" | "unreachable"; error: string };

export const PREVIEW_WEBSITE_ERRORS = {
  invalid: "Enter your website address, like yourbusiness.ca.",
  not_a_site: `That's a social or listing page. Enter your business's own website, or ask ${DEFAULT_VOICE_NAME} to call you instead.`,
  unreachable: "We can't read that address. Enter your business's public website.",
} as const;

function refuse(code: keyof typeof PREVIEW_WEBSITE_ERRORS): PreviewWebsite {
  return { ok: false, code, error: PREVIEW_WEBSITE_ERRORS[code] };
}

/**
 * What "the same address" means when a recent card is shown again: the host (without "www.")
 * and the path, whatever the scheme, the "www." or a trailing slash. The path is part of it
 * because one host can hold many businesses (sites.google.com/view/…): a card is only ever
 * shown again for the address it was built from.
 */
export function addressKey(website: string): string {
  const url = new URL(website);
  return `${siteKeyOf(url)}${url.pathname.replace(/\/+$/, "")}`;
}

/** Is this host a social network, a directory or a link page (not a business's own site)? */
export function isNotABusinessSite(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "").replace(/^(www|m|mobile)\./, "");
  if (GOOGLE_HOSTS.has(host)) return true;
  return NOT_A_BUSINESS_SITE.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/**
 * Check what a visitor typed ("acme.ca", "https://www.acme.ca/services?x=1#top") and return
 * the address to read: https unless they wrote http, no query string, no fragment.
 */
export function checkPreviewWebsite(raw: unknown): PreviewWebsite {
  if (typeof raw !== "string" || raw.trim().length === 0 || raw.length > PREVIEW_WEBSITE_MAX * 2) return refuse("invalid");
  if (/\s/.test(raw.trim())) return refuse("invalid");
  const normalized = normalizeWebsiteUrl(raw);
  if (!normalized) return refuse("invalid");

  let url: URL;
  try {
    url = assertFetchableUrl(normalized);
  } catch {
    // A private or internal host, an odd port, a login in the address: nothing we will fetch.
    return refuse("unreachable");
  }
  url.search = "";
  url.hash = "";
  url.hostname = url.hostname.replace(/\.$/, "");
  const siteKey = siteKeyOf(url);
  // A name, not a bare IP address: a business's website has letters in its last part.
  if (!SITE_KEY_RE.test(siteKey) || !/[a-z]/.test(siteKey.split(".").pop() ?? "")) return refuse("invalid");
  if (isNotABusinessSite(url.hostname)) return refuse("not_a_site");

  const website = url.toString();
  if (website.length < 8 || website.length > PREVIEW_WEBSITE_MAX || /[?#]/.test(website)) return refuse("invalid");
  return { ok: true, website, siteKey };
}
