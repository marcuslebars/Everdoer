import {
  FLOAT_KINDS,
  HERO_PHOTO_PLACES,
  POPUP_REPEATS,
  POPUP_TRIGGERS,
  SITE_PART_LIMITS,
  type FloatKind,
  type HeroPhotoPlace,
  type PopupRepeat,
  type PopupTrigger,
  type SiteFloat,
  type SiteFooter,
  type SiteHeader,
  type SiteHero,
  type SiteParts,
  type SitePopup,
  type SiteSeo,
  type SiteTracking,
  TRACKING_PATTERNS,
} from "@/lib/site-parts";

import { cleanLine, PHOTO_FX, type BlockLayout } from "@/lib/site-blocks";

import { cleanBlockHref, cleanImage, cleanLink, cleanSocial, cleanText, parseBlockLayout } from "./site-blocks";

const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v: unknown) => (typeof v === "string" && HEX.test(v) ? v.toLowerCase() : undefined);

/** The builder's parts (hero…), untrusted: unknown fields dropped, every value checked. Undefined when empty. */
export function parseSiteParts(raw: unknown): SiteParts | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: SiteParts = {};
  const hero = parseHero(r.hero);
  if (hero) out.hero = hero;
  const header = parseHeader(r.header);
  if (header) out.header = header;
  const footer = parseFooter(r.footer);
  if (footer) out.footer = footer;
  const seo = parseSeo(r.seo);
  if (seo) out.seo = seo;
  const popup = parsePopup(r.popup);
  if (popup) out.popup = popup;
  const float = parseFloatButton(r.float);
  if (float) out.float = float;
  const tracking = parseTracking(r.tracking);
  if (tracking) out.tracking = tracking;
  return Object.keys(out).length ? out : undefined;
}

const clampInt = (v: unknown, [min, max]: readonly [number, number]) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : undefined);

/** A pop-up needs a heading; the trigger's own number is kept (defaulted), the other dropped. */
function parsePopup(raw: unknown): SitePopup | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const heading = cleanLine(r.heading, SITE_PART_LIMITS.popupHeading);
  if (!heading) return undefined;
  const trigger: PopupTrigger = (POPUP_TRIGGERS as readonly string[]).includes(r.trigger as string) ? (r.trigger as PopupTrigger) : "delay";
  const repeat: PopupRepeat = (POPUP_REPEATS as readonly string[]).includes(r.repeat as string) ? (r.repeat as PopupRepeat) : "once";
  const out: SitePopup = { heading, trigger, repeat };
  if (r.off === true) out.off = true;
  const text = cleanText(r.text, SITE_PART_LIMITS.popupText);
  if (text) out.text = text;
  const image = cleanImage(r.image);
  if (image) out.image = image;
  const button = cleanLink(r.button);
  if (button) out.button = button;
  if (trigger === "delay") out.delay = clampInt(r.delay, SITE_PART_LIMITS.popupDelay) ?? 8;
  if (trigger === "scroll") out.scroll = clampInt(r.scroll, SITE_PART_LIMITS.popupScroll) ?? 50;
  if (r.homeOnly === true) out.homeOnly = true;
  return out;
}

/** A link button needs a link it can go to; the others take theirs from the business. */
function parseFloatButton(raw: unknown): SiteFloat | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (!(FLOAT_KINDS as readonly string[]).includes(r.kind as string)) return undefined;
  const kind = r.kind as FloatKind;
  const out: SiteFloat = { kind, side: r.side === "left" ? "left" : "right" };
  if (kind === "link") {
    const href = cleanBlockHref(r.href);
    if (!href) return undefined;
    out.href = href;
  }
  if (r.off === true) out.off = true;
  const label = cleanLine(r.label, SITE_PART_LIMITS.floatLabel);
  if (label) out.label = label;
  if (r.showOn === "phone" || r.showOn === "computer") out.showOn = r.showOn;
  return out;
}

function parseSeo(raw: unknown): SiteSeo | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: SiteSeo = {};
  const title = cleanLine(r.title, SITE_PART_LIMITS.seoTitle);
  if (title) out.title = title;
  const description = cleanLine(r.description, SITE_PART_LIMITS.seoDescription);
  if (description) out.description = description;
  const image = cleanImage(r.image);
  if (image) out.image = image;
  const favicon = cleanImage(r.favicon);
  if (favicon) out.favicon = favicon;
  return Object.keys(out).length ? out : undefined;
}

function parseHeader(raw: unknown): SiteHeader | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: SiteHeader = {};
  const logo = cleanImage(r.logo);
  if (logo) out.logo = logo;
  const [min, max] = SITE_PART_LIMITS.logoHeight;
  if (typeof r.logoHeight === "number" && Number.isFinite(r.logoHeight)) out.logoHeight = Math.min(max, Math.max(min, Math.round(r.logoHeight)));
  if (r.brand === "logo" || r.brand === "name" || r.brand === "both") out.brand = r.brand;
  if (r.sticky === true) out.sticky = true;
  if (r.hidePhone === true) out.hidePhone = true;
  const bg = hex(r.bgColor);
  if (bg) out.bgColor = bg;
  const button = cleanLink(r.button);
  if (button) out.button = button;
  const a = r.announcement as Record<string, unknown> | null | undefined;
  const text = a && typeof a === "object" ? cleanLine(a.text, SITE_PART_LIMITS.announcement) : "";
  if (text) {
    const href = cleanBlockHref(a!.href);
    const abg = hex(a!.bgColor);
    out.announcement = { text, ...(href ? { href } : {}), ...(abg ? { bgColor: abg } : {}) };
  }
  return Object.keys(out).length ? out : undefined;
}

function parseFooter(raw: unknown): SiteFooter | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: SiteFooter = {};
  const text = cleanText(r.text, SITE_PART_LIMITS.footerText);
  if (text) out.text = text;
  const links = (Array.isArray(r.links) ? r.links : []).map(cleanLink).filter((l): l is NonNullable<typeof l> => Boolean(l)).slice(0, SITE_PART_LIMITS.footerLinks);
  if (links.length) out.links = links;
  const socials = (Array.isArray(r.socials) ? r.socials : []).map(cleanSocial).filter((x): x is NonNullable<typeof x> => Boolean(x)).slice(0, SITE_PART_LIMITS.socials);
  if (socials.length) out.socials = socials;
  for (const k of ["hideContact", "hideAreas", "copyright"] as const) if (r[k] === true) out[k] = true;
  const bg = hex(r.bgColor);
  if (bg) out.bgColor = bg;
  return Object.keys(out).length ? out : undefined;
}

function parseHero(raw: unknown): SiteHero | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: SiteHero = {};
  if ((HERO_PHOTO_PLACES as readonly string[]).includes(r.photoPlace as string)) out.photoPlace = r.photoPlace as HeroPhotoPlace;
  const photo = cleanImage(r.photo);
  if (photo) out.photo = photo;
  const kicker = cleanLine(r.kicker, SITE_PART_LIMITS.kicker);
  if (kicker) out.kicker = kicker;
  for (const k of ["hideCall", "hideQuote", "hideBooking", "hideRating", "fullScreen"] as const) if (r[k] === true) out[k] = true;
  const button = cleanLink(r.button);
  if (button) out.button = button;
  // The hero's own photo is placed by photoPlace, never as a layout background; no top divider (nothing above).
  const layout = parseBlockLayout(r.layout, "section") ?? {};
  // A photo effect applies to the hero's own photo when it sits behind the text (it isn't a layout background).
  const fx = (r.layout as Record<string, unknown> | null | undefined)?.photoFx;
  if (!layout.art && (PHOTO_FX as readonly string[]).includes(fx as string)) layout.photoFx = fx as BlockLayout["photoFx"];
  {
    delete layout.dividerTop;
    delete layout.columns;
    delete layout.split;
    if (Object.keys(layout).length) out.layout = layout;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Tracking ids, each kept only if it has its own exact shape (they go into scripts and meta tags). */
function parseTracking(raw: unknown): SiteTracking | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: SiteTracking = {};
  for (const key of Object.keys(TRACKING_PATTERNS) as Array<keyof typeof TRACKING_PATTERNS>) {
    const v = typeof r[key] === "string" ? (r[key] as string).trim() : "";
    if (v && TRACKING_PATTERNS[key].test(v)) out[key] = v;
  }
  if (r.consent === true && (out.ga4 || out.gtm || out.metaPixel)) out.consent = true;
  return Object.keys(out).length ? out : undefined;
}
