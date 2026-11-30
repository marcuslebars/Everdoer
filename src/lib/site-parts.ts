/**
 * The parts of a generated site around the blocks, which the builder edits like blocks
 * (docs/site-builder.md → "Top of page"): for now the hero at the top of the home page. Stored in
 * company_sites.content.settings.parts and cleaned by parseSiteParts (server).
 */
import type { BlockImage, BlockLayout, BlockLink, SocialNetwork } from "./site-blocks";

export const HERO_PHOTO_PLACES = ["beside", "behind", "none"] as const;
export type HeroPhotoPlace = (typeof HERO_PHOTO_PLACES)[number];
export const HERO_PHOTO_PLACE_LABELS: Record<HeroPhotoPlace, string> = { beside: "Photo beside", behind: "Photo behind", none: "No photo" };

export interface SiteHero {
  /** Where the photo goes; missing = the look's own (Classic: behind the text; Bold and Clean: beside it). */
  photoPlace?: HeroPhotoPlace;
  /** The owner's photo for the top; missing = their first photo, else the stock photo. */
  photo?: BlockImage;
  /** A short line above the headline ("Serving Barrie since 2009"). */
  kicker?: string;
  hideCall?: boolean;
  hideQuote?: boolean;
  hideBooking?: boolean;
  hideRating?: boolean;
  /** One more button after the built-in ones. */
  button?: BlockLink;
  /** At least as tall as the screen. */
  fullScreen?: boolean;
  /** Size, alignment, colours, background art, effects and bottom divider, exactly as on a block. */
  layout?: BlockLayout;
}

export interface SiteHeader {
  /** The owner's logo for the site; missing = the company logo. */
  logo?: BlockImage;
  /** Logo height in px (24–96; missing = the look's 44). */
  logoHeight?: number;
  /** What the corner shows: the logo, the name, or both (missing = the logo if there is one, else the name). */
  brand?: "logo" | "name" | "both";
  /** Stays at the top while scrolling. */
  sticky?: boolean;
  /** Its background (#rrggbb); the text turns light or dark to suit. */
  bgColor?: string;
  hidePhone?: boolean;
  /** A button in the header ("Get a quote"). */
  button?: BlockLink;
  /** A strip above the header: a short message, optionally a link. */
  announcement?: { text: string; href?: string; bgColor?: string };
}

export interface SiteFooter {
  /** A few lines about the business. */
  text?: string;
  links?: BlockLink[];
  socials?: Array<{ network: SocialNetwork; url: string }>;
  hideContact?: boolean;
  hideAreas?: boolean;
  /** "© 2026 Business name". */
  copyright?: boolean;
  bgColor?: string;
}

/** Search and sharing for the home page, plus the site-wide share picture and tab icon. */
export interface SiteSeo {
  /** The home page's title in Google; missing = ours (name, trade and area). */
  title?: string;
  /** The home page's description in Google; missing = from the line under the headline. */
  description?: string;
  /** The picture when any page is shared (Facebook, texts); missing = the first photo, else the logo. */
  image?: BlockImage;
  /** The little icon in the browser tab; missing = the logo. */
  favicon?: BlockImage;
}

export const POPUP_TRIGGERS = ["delay", "scroll", "exit"] as const;
export type PopupTrigger = (typeof POPUP_TRIGGERS)[number];
export const POPUP_TRIGGER_LABELS: Record<PopupTrigger, string> = { delay: "After some seconds", scroll: "Part way down the page", exit: "When they go to leave" };
export const POPUP_REPEATS = ["once", "visit", "week"] as const;
export type PopupRepeat = (typeof POPUP_REPEATS)[number];
export const POPUP_REPEAT_LABELS: Record<PopupRepeat, string> = { once: "Once per visitor", visit: "Once per visit", week: "Once a week" };

/** A promo pop-up (docs/site-builder.md → "Pop-up and floating button"). */
export interface SitePopup {
  /** Switched off but kept. */
  off?: boolean;
  heading: string;
  text?: string;
  image?: BlockImage;
  /** Its button (missing = no button, just the message). */
  button?: BlockLink;
  trigger: PopupTrigger;
  /** "delay": seconds after the page opens (2–60). */
  delay?: number;
  /** "scroll": % of the page scrolled (10–90). */
  scroll?: number;
  /** How often one visitor sees it. */
  repeat: PopupRepeat;
  /** Every page, or the home page only. */
  homeOnly?: boolean;
}

export const FLOAT_KINDS = ["call", "text", "quote", "link"] as const;
export type FloatKind = (typeof FLOAT_KINDS)[number];
export const FLOAT_KIND_LABELS: Record<FloatKind, string> = { call: "Call", text: "Text", quote: "Get a quote", link: "A link" };

/** A button that floats in a bottom corner on every page. */
export interface SiteFloat {
  off?: boolean;
  kind: FloatKind;
  /** Its words (missing = the kind's own: "Call us", "Text us", "Get a quote"). */
  label?: string;
  /** "link" only: where it goes. */
  href?: string;
  side: "right" | "left";
  /** Only on phones or only on computers (missing = both). */
  showOn?: "phone" | "computer";
}

/**
 * Analytics, ad pixels and search-engine verification for the whole site (docs/site-builder.md →
 * "Tracking"). Only ids are stored, each checked against its own shape; the site writes the
 * standard snippets itself.
 */
export interface SiteTracking {
  /** Google Analytics 4 measurement id (G-XXXXXXX). */
  ga4?: string;
  /** Google Tag Manager container (GTM-XXXXXX). */
  gtm?: string;
  /** Meta (Facebook/Instagram) Pixel id (digits). */
  metaPixel?: string;
  /** Google Search Console's HTML-tag verification code. */
  googleVerify?: string;
  /** Bing Webmaster Tools' verification code. */
  bingVerify?: string;
  /** Ask visitors before turning tracking on (a small notice with OK / No thanks). */
  consent?: boolean;
}

export const TRACKING_PATTERNS = {
  ga4: /^G-[A-Z0-9]{4,15}$/,
  gtm: /^GTM-[A-Z0-9]{4,12}$/,
  metaPixel: /^\d{8,20}$/,
  googleVerify: /^[A-Za-z0-9_-]{10,100}$/,
  bingVerify: /^[A-Za-z0-9]{10,64}$/,
} as const;
export type TrackingKey = keyof typeof TRACKING_PATTERNS;

/**
 * The id out of whatever the owner pasted: the id itself, or the whole snippet or meta tag their
 * account gave them. Null when nothing of the right shape is in it.
 */
export function extractTrackingId(key: TrackingKey, pasted: string): string | null {
  const text = pasted.trim();
  if (!text) return null;
  const tryOne = (v: string | undefined) => (v && TRACKING_PATTERNS[key].test(v) ? v : null);
  if (tryOne(text)) return text;
  switch (key) {
    case "ga4":
      return tryOne(text.toUpperCase().match(/\bG-[A-Z0-9]{4,15}\b/)?.[0]);
    case "gtm":
      return tryOne(text.toUpperCase().match(/\bGTM-[A-Z0-9]{4,12}\b/)?.[0]);
    case "metaPixel":
      return tryOne(text.match(/fbq\(\s*['"]init['"]\s*,\s*['"](\d{8,20})['"]/)?.[1] ?? text.match(/[?&]id=(\d{8,20})\b/)?.[1] ?? text.match(/\b\d{12,20}\b/)?.[0]);
    case "googleVerify":
      return tryOne(text.match(/google-site-verification["']?\s+content=["']([^"']+)["']/i)?.[1] ?? text.match(/content=["']([^"']+)["'][^>]*google-site-verification/i)?.[1] ?? text.match(/google-site-verification[=:]\s*([A-Za-z0-9_-]{10,100})/i)?.[1]);
    case "bingVerify":
      return tryOne(text.match(/msvalidate\.01["']?\s+content=["']([^"']+)["']/i)?.[1] ?? text.match(/content=["']([^"']+)["'][^>]*msvalidate\.01/i)?.[1]);
  }
}

export interface SiteParts {
  hero?: SiteHero;
  seo?: SiteSeo;
  header?: SiteHeader;
  footer?: SiteFooter;
  popup?: SitePopup;
  float?: SiteFloat;
  tracking?: SiteTracking;
}

export const SITE_PART_LIMITS = {
  seoTitle: 70,
  seoDescription: 160,
  kicker: 80,
  announcement: 120,
  footerText: 400,
  footerLinks: 8,
  socials: 8,
  logoHeight: [24, 96],
  popupHeading: 80,
  popupText: 300,
  popupDelay: [2, 60],
  popupScroll: [10, 90],
  floatLabel: 30,
} as const;

/** What a new pop-up starts as. */
export function defaultPopup(): SitePopup {
  return { heading: "Booking up fast", text: "Ask for a quote today and we'll get back to you with a price.", button: { label: "Get a quote", href: "#quote" }, trigger: "delay", delay: 8, repeat: "once" };
}

/** The builder addresses parts as these ids in the preview (data-block) and its panel. */
export const PART_IDS = { hero: "@hero", header: "@header", footer: "@footer" } as const;
/** The builder asks the preview to open the pop-up with this id ("play"). */
export const POPUP_PREVIEW_ID = "@popup";
export type PartId = (typeof PART_IDS)[keyof typeof PART_IDS];
