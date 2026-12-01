import { FEATURE_ICONS, type FeatureIcon } from "@/lib/site-feature-icons";
import {
  BLOCK_TONES,
  cleanLine,
  parseVideoUrl,
  pageSlug,
  SITE_BLOCK_LIMITS,
  SOCIAL_NETWORKS,
  BLOCK_ANIMATIONS,
  BLOCK_LAYOUT_LIMITS,
  BLOCK_WIDTHS,
  ART_KINDS,
  FORM_FIELD_TYPES,
  GALLERY_STYLES,
  MARQUEE_SEPARATORS,
  PHOTO_FX,
  DIVIDER_HEIGHT,
  DIVIDER_SHAPES,
  type BlockArt,
  type CalcItem,
  COUNTDOWN_AFTER,
  type CountdownAfter,
  type FormFieldType,
  type GalleryStyle,
  type ImageFocus,
  type MarqueeSeparator,
  type BlockDivider,
  type BlockImage,
  type BlockLayout,
  type BlockLink,
  type BlockTone,
  type CustomSiteBlock,
  type SiteBlock,
  type SiteCustomPage,
  type SiteMenuItem,
  type SocialNetwork,
} from "@/lib/site-blocks";

import { SITE_SECTION_IDS, parseSiteSections, type SiteSection, type SiteSectionId } from "./site-content";

/**
 * Site blocks — the PURE model behind the drag-and-drop builder (docs/site-builder.md).
 *
 * A page's middle (between the hero and the quote form) is an ordered list of blocks:
 *   - `section` blocks are the six built-in sections we generate from facts (services, steps,
 *     photos, about, reviews, faqs). They can be moved and hidden, never deleted or edited here
 *     (their words come from the facts and the owner's wording edits).
 *   - every other type is the owner's own content: text, image + text, gallery, video,
 *     call-to-action, testimonials, buttons, contact (with map and social links) and a code embed.
 *
 * Owner content is the owner's own claim (like `edits`), so it isn't fact-screened. It IS
 * sanitised: plain text only (the renderer escapes it), https images, links limited to
 * http(s)/tel/mailto/#anchors, videos reduced to a YouTube/Vimeo id, and embed code only ever
 * drawn inside a sandboxed iframe with no same-origin access.
 *
 * Stored on `company_sites.content.settings.blocks` (null = not customised: the built-in
 * sections in `settings.sections` order). Settings survive a regenerate, so blocks do too.
 */

export {
  BLOCK_TONES,
  BLOCK_TYPE_LABELS,
  blockTemplate,
  cleanLine,
  CUSTOM_BLOCK_TYPES,
  parseVideoUrl,
  SITE_BLOCK_LIMITS,
  SOCIAL_NETWORKS,
  type BlockImage,
  type BlockLayout,
  type BlockLink,
  type BlockTone,
  type CustomBlockType,
  type CustomSiteBlock,
  type SiteBlock,
  type SiteBlockType,
  type SiteCustomPage,
  type SiteMenuItem,
  type SocialNetwork,
} from "@/lib/site-blocks";

// ── Cleaning ────────────────────────────────────────────────────────────────

/** Multi-line text: keeps line breaks and blank-line paragraphs, nothing else. */
export function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, " ")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

/** An https URL, else null. */
export function cleanHttpsUrl(value: unknown): string | null {
  const v = cleanLine(value, 2000);
  if (!v) return null;
  try {
    const url = new URL(v);
    return url.protocol === "https:" && url.hostname.includes(".") ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * A link a block may point at: http(s), tel (digits only), mailto (one address) or an in-page
 * #anchor. "example.com" becomes https://example.com/. Anything else (javascript:, data:, …) is null.
 */
export function cleanBlockHref(value: unknown): string | null {
  const v = cleanLine(value, 2000);
  if (!v) return null;
  if (/^#[a-z][a-z0-9-]{0,40}$/i.test(v)) return v;
  if (/^tel:/i.test(v)) {
    const digits = v.slice(4).replace(/[\s().-]/g, "");
    return /^\+?\d{7,15}$/.test(digits) ? `tel:${digits}` : null;
  }
  if (/^mailto:/i.test(v)) {
    const addr = v.slice(7);
    return /^[^\s@<>"'?&]+@[^\s@<>"'?&]+\.[a-z]{2,}$/i.test(addr) ? `mailto:${addr}` : null;
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (!url.hostname.includes(".")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function cleanLink(raw: unknown): BlockLink | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const label = cleanLine(r.label, SITE_BLOCK_LIMITS.label);
  const href = cleanBlockHref(r.href);
  return label && href ? { label, href } : null;
}

export function cleanImage(raw: unknown): BlockImage | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const url = cleanHttpsUrl(r.url);
  if (!url) return null;
  const out: BlockImage = { url, alt: cleanLine(r.alt, SITE_BLOCK_LIMITS.short) };
  const caption = cleanLine(r.caption, SITE_BLOCK_LIMITS.imageCaption);
  if (caption) out.caption = caption;
  const focus = cleanFocus(r.focus);
  if (focus) out.focus = focus;
  return out;
}

/** A focal point (whole % 0–100 each way); the middle (50, 50) or anything malformed is dropped. */
export function cleanFocus(raw: unknown): ImageFocus | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const pct = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : null);
  const x = pct(r.x);
  const y = pct(r.y);
  if (x === null || y === null || (x === 50 && y === 50)) return undefined;
  return { x, y };
}

const NETWORK_HOSTS: Record<SocialNetwork, RegExp> = {
  facebook: /(^|\.)(facebook\.com|fb\.com)$/,
  instagram: /(^|\.)instagram\.com$/,
  tiktok: /(^|\.)tiktok\.com$/,
  youtube: /(^|\.)(youtube\.com|youtu\.be)$/,
  linkedin: /(^|\.)linkedin\.com$/,
  x: /(^|\.)(x\.com|twitter\.com)$/,
  google: /(^|\.)(google\.[a-z.]+|g\.page|goo\.gl)$/,
  nextdoor: /(^|\.)nextdoor\.(com|ca)$/,
};

/** A social profile link on that network's own site (https), else null. */
export function cleanSocial(raw: unknown): { network: SocialNetwork; url: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const network = r.network as SocialNetwork;
  if (!(SOCIAL_NETWORKS as readonly string[]).includes(network)) return null;
  const href = cleanBlockHref(r.url);
  if (!href || !/^https?:/.test(href)) return null;
  const url = new URL(href);
  url.protocol = "https:";
  return NETWORK_HOSTS[network].test(url.hostname) ? { network, url: url.toString() } : null;
}

function tone(raw: unknown): BlockTone {
  return (BLOCK_TONES as readonly string[]).includes(raw as string) ? (raw as BlockTone) : "plain";
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
}

/** A price or amount: finite, rounded to the cent, within [min, max]; else the fallback. */
function clampMoney(raw: unknown, min: number, max: number, fallback: number): number {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(max, Math.max(min, n)) * 100) / 100;
}

/** An IANA time zone this runtime knows ("America/Toronto"), else Toronto's. */
export function cleanZone(raw: unknown): string {
  if (typeof raw !== "string" || !/^[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(raw) || raw.length > 64) return "America/Toronto";
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: raw });
    return raw;
  } catch {
    return "America/Toronto";
  }
}

function parseCalcItems(raw: unknown): CalcItem[] {
  const seen = new Set<string>();
  return list(raw, L.calcItems, (it): CalcItem | null => {
    const o = (it ?? {}) as Record<string, unknown>;
    const label = cleanLine(o.label, L.calcLabel);
    if (!label) return null;
    let id = typeof o.id === "string" && /^[a-z0-9]{1,12}$/.test(o.id) ? o.id : "";
    for (let n = seen.size + 1; !id || seen.has(id); n++) id = `c${n}`;
    seen.add(id);
    if (o.kind === "number") {
      const min = clampInt(o.min, 0, L.calcMax, 0);
      const max = Math.max(min, clampInt(o.max, 0, L.calcMax, Math.max(min, 100)));
      return { id, kind: "number", label, unit: cleanLine(o.unit, L.calcUnit), price: clampMoney(o.price, 0, L.calcMax, 0), min, max, value: clampInt(o.value, min, max, min) };
    }
    if (o.kind === "choice") {
      const times = o.times === true;
      const options = list(o.options, L.calcOptions, (x) => {
        const p = (x ?? {}) as Record<string, unknown>;
        const optLabel = cleanLine(p.label, L.calcLabel);
        return optLabel ? { label: optLabel, price: times ? clampMoney(p.price, 0, L.calcTimesMax, 1) : clampMoney(p.price, -L.calcMax, L.calcMax, 0) } : null;
      });
      return options.length ? { id, kind: "choice", label, times, options } : null;
    }
    if (o.kind === "extra") return { id, kind: "extra", label, price: clampMoney(o.price, -L.calcMax, L.calcMax, 0) };
    return null;
  });
}

function list<T>(raw: unknown, max: number, each: (item: unknown) => T | null): T[] {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  for (const item of raw) {
    const v = each(item);
    if (v) out.push(v);
    if (out.length >= max) break;
  }
  return out;
}

const L = SITE_BLOCK_LIMITS;

const HEX_RE = /^#[0-9a-f]{6}$/i;

/** A block's layout from untrusted JSON: only the fields that are valid, else undefined. */
/** Newer blocks laid out as a grid of cards (2–4 columns; missing = as many as fit). */
const GRID_TYPES = new Set(["stats", "pricing", "team", "features"]);

export function parseBlockLayout(raw: unknown, type: string): BlockLayout | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: BlockLayout = {};
  const int = (v: unknown, [min, max]: readonly [number, number]) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : undefined);
  if ((BLOCK_WIDTHS as readonly string[]).includes(r.width as string) && r.width !== "normal") out.width = r.width as BlockLayout["width"];
  if (r.align === "center") out.align = "center";
  const space = int(r.space, BLOCK_LAYOUT_LIMITS.space);
  if (space !== undefined) out.space = space;
  const minHeight = int(r.minHeight, BLOCK_LAYOUT_LIMITS.minHeight);
  if (minHeight) out.minHeight = minHeight;
  if (typeof r.bgColor === "string" && HEX_RE.test(r.bgColor)) out.bgColor = r.bgColor.toLowerCase();
  const bgImage = cleanHttpsUrl(r.bgImage);
  if (bgImage) {
    out.bgImage = bgImage;
    out.bgDim = int(r.bgDim, BLOCK_LAYOUT_LIMITS.bgDim) ?? 40;
    const bgFocus = cleanFocus(r.bgFocus);
    if (bgFocus) out.bgFocus = bgFocus;
  }
  if (r.ink === "light" || r.ink === "dark") out.ink = r.ink;
  if (type === "gallery" || type === "testimonials") {
    const columns = int(r.columns, type === "gallery" ? [2, 6] : [1, 3]);
    if (columns) out.columns = columns;
  }
  if (GRID_TYPES.has(type)) {
    const columns = int(r.columns, [2, 4]);
    if (columns) out.columns = columns;
  }
  if (type === "image_text" || type === "contact") {
    const split = int(r.split, BLOCK_LAYOUT_LIMITS.split);
    if (split !== undefined && split !== 50) out.split = split;
  }
  if (r.animate === "none" || (BLOCK_ANIMATIONS as readonly string[]).includes(r.animate as string)) out.animate = r.animate as BlockLayout["animate"];
  if (r.parallax === true && out.bgImage) out.parallax = true;
  if (r.hoverZoom === true && (type === "gallery" || type === "image_text")) out.hoverZoom = true;
  if (r.shadow === "soft" || r.shadow === "strong") out.shadow = r.shadow;
  if (r.stagger === true) out.stagger = true;
  const top = parseDivider(r.dividerTop);
  if (top) out.dividerTop = top;
  const bottom = parseDivider(r.dividerBottom);
  if (bottom) out.dividerBottom = bottom;
  const art = parseArt(r.art);
  if (art) out.art = art;
  if (r.tilt === true) out.tilt = true;
  if (r.hideOn === "phone" || r.hideOn === "computer") out.hideOn = r.hideOn;
  if (out.bgImage && !out.art && (PHOTO_FX as readonly string[]).includes(r.photoFx as string)) out.photoFx = r.photoFx as BlockLayout["photoFx"];
  return Object.keys(out).length ? out : undefined;
}

export function parseArt(raw: unknown): BlockArt | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (!(ART_KINDS as readonly string[]).includes(r.kind as string)) return undefined;
  const colors = Array.isArray(r.colors) ? r.colors.filter((c): c is string => typeof c === "string" && HEX_RE.test(c)).slice(0, 3).map((c) => c.toLowerCase()) : [];
  return { kind: r.kind as BlockArt["kind"], ...(colors.length ? { colors } : {}), ...(r.speed === "slow" || r.speed === "fast" ? { speed: r.speed } : {}) };
}

export function parseDivider(raw: unknown): BlockDivider | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (!(DIVIDER_SHAPES as readonly string[]).includes(r.shape as string)) return undefined;
  const [min, max] = DIVIDER_HEIGHT;
  const height = typeof r.height === "number" && Number.isFinite(r.height) ? Math.min(max, Math.max(min, Math.round(r.height))) : 60;
  return { shape: r.shape as BlockDivider["shape"], height, ...(r.flip === true ? { flip: true } : {}) };
}

/**
 * One custom block from untrusted JSON (the editor's save, or what's stored), or null when it
 * has nothing to show (a gallery with no photos, a video that isn't YouTube/Vimeo, …).
 */
export function parseCustomBlock(raw: unknown, id: string): CustomSiteBlock | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const layout = parseBlockLayout(r.layout, String(r.type));
  const base = { id, hidden: r.hidden === true, tone: tone(r.tone), ...(layout ? { layout } : {}) };
  const heading = cleanLine(r.heading, L.heading);
  switch (r.type) {
    case "text": {
      const body = cleanText(r.body, L.text);
      return heading || body ? { ...base, type: "text", heading, body } : null;
    }
    case "image_text": {
      const body = cleanText(r.body, L.text);
      const image = cleanImage(r.image);
      if (!heading && !body && !image) return null;
      return { ...base, type: "image_text", heading, body, image, imageSide: r.imageSide === "right" ? "right" : "left", button: cleanLink(r.button) };
    }
    case "gallery": {
      const images = list(r.images, L.galleryImages, cleanImage);
      const style = (GALLERY_STYLES as readonly string[]).includes(r.style as string) ? (r.style as GalleryStyle) : "grid";
      return images.length ? { ...base, type: "gallery", heading, images, style, lightbox: r.lightbox !== false, autoplay: style === "slideshow" && r.autoplay === true } : null;
    }
    case "video": {
      const parsed =
        (r.provider === "youtube" || r.provider === "vimeo") && typeof r.videoId === "string"
          ? parseVideoUrl(r.provider === "youtube" ? `https://youtu.be/${r.videoId}` : `https://vimeo.com/${r.videoId}`)
          : parseVideoUrl(r.url);
      return parsed ? { ...base, type: "video", heading, ...parsed, caption: cleanLine(r.caption, L.short) } : null;
    }
    case "cta": {
      const text = cleanText(r.text, L.short * 2);
      const button = cleanLink(r.button);
      return heading || text || button ? { ...base, type: "cta", heading, text, button } : null;
    }
    case "testimonials": {
      const items = list(r.items, L.testimonials, (it) => {
        const o = (it ?? {}) as Record<string, unknown>;
        const quote = cleanText(o.quote, 800);
        const name = cleanLine(o.name, 80);
        return quote && name ? { quote, name, detail: cleanLine(o.detail, 80) } : null;
      });
      return items.length ? { ...base, type: "testimonials", heading, items } : null;
    }
    case "buttons": {
      const items = list(r.items, L.buttons, (it) => {
        const link = cleanLink(it);
        if (!link) return null;
        return { ...link, style: (it as { style?: unknown }).style === "secondary" ? ("secondary" as const) : ("primary" as const) };
      });
      return items.length ? { ...base, type: "buttons", heading, items } : null;
    }
    case "contact": {
      return {
        ...base,
        type: "contact",
        heading,
        text: cleanText(r.text, L.short * 2),
        showPhone: r.showPhone !== false,
        showHours: r.showHours !== false,
        showArea: r.showArea !== false,
        mapQuery: cleanLine(r.mapQuery, L.mapQuery),
        socials: dedupeSocials(list(r.socials, L.socials, cleanSocial)),
      };
    }
    case "embed": {
      const html = typeof r.html === "string" ? r.html.replace(/\r\n?/g, "\n").trim().slice(0, L.embedHtml) : "";
      return html ? { ...base, type: "embed", heading, html, height: clampInt(r.height, L.embedHeightMin, L.embedHeightMax, 400) } : null;
    }
    case "marquee": {
      const items = list(r.items, L.marqueeItems, (it) => {
        const text = cleanLine(typeof it === "string" ? it : (it as { text?: unknown } | null)?.text, L.marqueeItem);
        return text ? { text } : null;
      });
      if (!items.length) return null;
      const separator = (Object.keys(MARQUEE_SEPARATORS) as MarqueeSeparator[]).includes(r.separator as MarqueeSeparator) ? (r.separator as MarqueeSeparator) : "dot";
      return {
        ...base,
        type: "marquee",
        heading,
        items,
        speed: r.speed === "slow" || r.speed === "fast" ? r.speed : "normal",
        reverse: r.reverse === true,
        size: r.size === "small" ? "small" : "large",
        separator,
      };
    }
    case "beforeafter": {
      const before = cleanImage(r.before);
      const after = cleanImage(r.after);
      return before || after ? { ...base, type: "beforeafter", heading, before, after, caption: cleanLine(r.caption, L.short) } : null;
    }
    case "stats": {
      const items = list(r.items, L.statsItems, (it) => {
        const o = (it ?? {}) as Record<string, unknown>;
        const value = cleanLine(o.value, 16);
        return value ? { value, label: cleanLine(o.label, 60) } : null;
      });
      return items.length ? { ...base, type: "stats", heading, items, count: r.count !== false } : null;
    }
    case "pricing": {
      const items = list(r.items, L.pricingItems, (it) => {
        const o = (it ?? {}) as Record<string, unknown>;
        const name = cleanLine(o.name, 40);
        if (!name) return null;
        return {
          name,
          price: cleanLine(o.price, 20),
          period: cleanLine(o.period, 30),
          features: list(o.features, L.pricingFeatures, (f) => cleanLine(f, 80) || null),
          button: cleanLink(o.button),
          featured: o.featured === true,
        };
      });
      return items.length ? { ...base, type: "pricing", heading, text: cleanText(r.text, L.text), items } : null;
    }
    case "team": {
      const items = list(r.items, L.teamItems, (it) => {
        const o = (it ?? {}) as Record<string, unknown>;
        const name = cleanLine(o.name, 60);
        return name ? { name, role: cleanLine(o.role, 60), bio: cleanText(o.bio, 300), photo: cleanImage(o.photo) } : null;
      });
      return items.length ? { ...base, type: "team", heading, items } : null;
    }
    case "features": {
      const items = list(r.items, L.featureItems, (it) => {
        const o = (it ?? {}) as Record<string, unknown>;
        const title = cleanLine(o.title, 60);
        if (!title) return null;
        const icon = (FEATURE_ICONS as readonly string[]).includes(o.icon as string) ? (o.icon as FeatureIcon) : "check";
        return { icon, title, text: cleanText(o.text, 240) };
      });
      return items.length ? { ...base, type: "features", heading, items } : null;
    }
    case "logos": {
      const images = list(r.images, L.logoImages, cleanImage);
      return images.length ? { ...base, type: "logos", heading, images, grayscale: r.grayscale !== false } : null;
    }
    case "map": {
      const address = cleanLine(r.address, 160);
      return address ? { ...base, type: "map", heading, address, height: clampInt(r.height, 200, 800, 380) } : null;
    }
    case "spacer":
      return { ...base, type: "spacer", height: clampInt(r.height, 8, L.spacerMax, 48), line: r.line === true };
    case "posts": {
      const count = typeof r.count === "number" && Number.isFinite(r.count) ? Math.min(12, Math.max(1, Math.round(r.count))) : 3;
      return { ...base, type: "posts", heading, count, showDates: r.showDates !== false, showAll: r.showAll !== false };
    }
    case "form": {
      const seen = new Set<string>();
      const fields = list(r.fields, L.formFields, (it) => {
        const o = (it ?? {}) as Record<string, unknown>;
        const type = (FORM_FIELD_TYPES as readonly string[]).includes(o.type as string) ? (o.type as FormFieldType) : null;
        const label = cleanLine(o.label, L.formLabel);
        if (!type || !label) return null;
        let id = typeof o.id === "string" && /^[a-z0-9]{1,12}$/.test(o.id) ? o.id : "";
        for (let n = seen.size + 1; !id || seen.has(id); n++) id = `f${n}`;
        seen.add(id);
        const options = type === "select" || type === "radio" || type === "checkboxes" ? list(o.options, L.formOptions, (x) => cleanLine(x, L.formOption) || null) : undefined;
        if (options && !options.length) return null;
        const placeholder = cleanLine(o.placeholder, L.formLabel);
        return { id, type, label, required: o.required === true, ...(placeholder ? { placeholder } : {}), ...(options ? { options } : {}) };
      });
      // A form has to be able to reach the person: it needs an email or a phone question.
      if (!fields.some((f) => f.type === "email" || f.type === "phone")) return null;
      return {
        ...base,
        type: "form",
        heading,
        text: cleanText(r.text, L.text),
        fields,
        submitLabel: cleanLine(r.submitLabel, L.label) || "Send",
        successMessage: cleanLine(r.successMessage, 200) || "Thanks, we got it. We'll be in touch soon.",
        leadLabel: cleanLine(r.leadLabel, 120),
      };
    }
    case "countdown": {
      const t = typeof r.ends === "string" && r.ends.length <= 40 ? Date.parse(r.ends) : NaN;
      // Between 2000 and 2100: anything else is a typo, not a deadline.
      if (!Number.isFinite(t) || t < 946_684_800_000 || t > 4_102_444_800_000) return null;
      return {
        ...base,
        type: "countdown",
        heading,
        text: cleanText(r.text, L.short * 2),
        ends: new Date(t).toISOString(),
        zone: cleanZone(r.zone),
        seconds: r.seconds !== false,
        button: cleanLink(r.button),
        after: (COUNTDOWN_AFTER as readonly string[]).includes(r.after as string) ? (r.after as CountdownAfter) : "hide",
        afterText: cleanLine(r.afterText, L.countdownAfter),
      };
    }
    case "calculator": {
      const items = parseCalcItems(r.items);
      if (!items.length) return null;
      return {
        ...base,
        type: "calculator",
        heading,
        text: cleanText(r.text, L.text),
        base: clampMoney(r.base, 0, L.calcMax, 0),
        minimum: clampMoney(r.minimum, 0, L.calcMax, 0),
        items,
        range: clampInt(r.range, 0, L.calcRangeMax, 0),
        note: cleanLine(r.note, L.short),
        showPrices: r.showPrices !== false,
        send: r.send === true,
        submitLabel: cleanLine(r.submitLabel, L.label) || "Send me this quote",
        successMessage: cleanLine(r.successMessage, 200) || "Thanks, we got it. We'll be in touch soon.",
        leadLabel: cleanLine(r.leadLabel, 120),
      };
    }
    case "accordion": {
      const items = list(r.items, L.accordionItems, (it) => {
        const o = (it ?? {}) as Record<string, unknown>;
        const title = cleanLine(o.title, L.accordionTitle);
        return title ? { title, body: cleanText(o.body, L.accordionBody) } : null;
      });
      return items.length ? { ...base, type: "accordion", heading, items, openFirst: r.openFirst === true } : null;
    }
    default:
      return null;
  }
}

function dedupeSocials(items: Array<{ network: SocialNetwork; url: string }>) {
  const seen = new Set<SocialNetwork>();
  return items.filter((s) => (seen.has(s.network) ? false : (seen.add(s.network), true)));
}

const ID_RE = /^[a-z0-9][a-z0-9-]{2,39}$/;

/** The id a built-in section's block always has. */
export function sectionBlockId(section: SiteSectionId): string {
  return `s-${section}`;
}

/**
 * The stored/saved block list → a clean one:
 *   - each built-in section exactly once (a section we add later appears at the end, shown);
 *   - custom blocks that parse, with unique ids (a missing or repeated id gets a fresh one);
 *   - at most SITE_BLOCK_LIMITS.blocks custom blocks.
 * Null/not an array → null (not customised).
 */
export function parseSiteBlocks(raw: unknown): SiteBlock[] | null {
  if (!Array.isArray(raw)) return null;
  const out: SiteBlock[] = [];
  const ids = new Set<string>();
  const sections = new Set<SiteSectionId>();
  let custom = 0;
  let n = 0;
  const freshId = () => {
    let id: string;
    do id = `blk-${(n += 1)}`;
    while (ids.has(id));
    return id;
  };
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (r.type === "section") {
      const section = r.section as SiteSectionId;
      if (!(SITE_SECTION_IDS as readonly string[]).includes(section) || sections.has(section)) continue;
      sections.add(section);
      const id = sectionBlockId(section);
      ids.add(id);
      const layout = parseBlockLayout(r.layout, "section");
      out.push({ id, type: "section", section, hidden: r.hidden === true, ...(layout ? { layout } : {}) });
      continue;
    }
    if (custom >= L.blocks) continue;
    const wanted = typeof r.id === "string" && ID_RE.test(r.id) && !r.id.startsWith("s-") && !ids.has(r.id) ? r.id : null;
    const block = parseCustomBlock(r, wanted ?? "pending");
    if (!block) continue;
    block.id = wanted ?? freshId();
    ids.add(block.id);
    out.push(block);
    custom += 1;
  }
  for (const section of SITE_SECTION_IDS) {
    if (!sections.has(section)) out.push({ id: sectionBlockId(section), type: "section", section, hidden: false });
  }
  return out;
}

/** Built-in sections (the old "Sections" setting) as blocks. */
export function sectionsToBlocks(sections: SiteSection[]): SiteBlock[] {
  return parseSiteSections(sections).map((s) => ({ id: sectionBlockId(s.id), type: "section" as const, section: s.id, hidden: s.hidden }));
}

/** The section order/visibility the blocks imply (keeps `settings.sections` in step). */
export function blocksToSections(blocks: SiteBlock[]): SiteSection[] {
  return parseSiteSections(blocks.flatMap((b) => (b.type === "section" ? [{ id: b.section, hidden: b.hidden }] : [])));
}

/**
 * The old Sections list saved while blocks exist: the built-in sections take the new order and
 * visibility in the slots they already hold; custom blocks stay where they are.
 */
export function applySectionsToBlocks(blocks: SiteBlock[], sections: SiteSection[]): SiteBlock[] {
  const order = parseSiteSections(sections);
  const layouts = new Map(blocks.flatMap((b) => (b.type === "section" && b.layout ? [[b.section, b.layout] as const] : [])));
  let i = 0;
  return blocks.map((b) => {
    if (b.type !== "section") return b;
    const s = order[i++];
    const layout = layouts.get(s.id);
    return { id: sectionBlockId(s.id), type: "section", section: s.id, hidden: s.hidden, ...(layout ? { layout } : {}) };
  });
}

// ── The owner's pages and the menu ──────────────────────────────────────────

/** A page's own blocks: custom blocks only (built-in sections live on the home page). */
export function parsePageBlocks(raw: unknown): CustomSiteBlock[] {
  const all = parseSiteBlocks(Array.isArray(raw) ? raw.filter((b) => (b as { type?: unknown } | null)?.type !== "section") : []) ?? [];
  return all.filter((b): b is CustomSiteBlock => b.type !== "section");
}

const PAGE_ID_RE = /^p-[a-z0-9-]{2,38}$/;
const MENU_ID_RE = /^m-[a-z0-9-]{2,38}$/;

/**
 * The owner's pages from untrusted JSON: at most SITE_BLOCK_LIMITS.pages, each with a title, a
 * clean unique id and an address (from the title when missing). Their blocks are cleaned like
 * the home page's.
 */
export function parseCustomPages(raw: unknown): SiteCustomPage[] {
  if (!Array.isArray(raw)) return [];
  const out: SiteCustomPage[] = [];
  const ids = new Set<string>();
  const paths = new Set<string>();
  let n = 0;
  for (const item of raw) {
    if (out.length >= L.pages) break;
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const title = cleanLine(r.title, L.pageTitle);
    if (!title) continue;
    let id = typeof r.id === "string" && PAGE_ID_RE.test(r.id) && !ids.has(r.id) ? r.id : null;
    while (!id || ids.has(id)) id = `p-page-${(n += 1)}`;
    ids.add(id);
    const base = pageSlug(cleanLine(r.path, 80) || title) || `page-${out.length + 1}`;
    let path = base;
    for (let k = 2; paths.has(path); k += 1) path = `${base}-${k}`.slice(0, 64);
    paths.add(path);
    out.push({
      id,
      path,
      title,
      description: cleanLine(r.description, L.pageDescription),
      showQuote: r.showQuote !== false,
      hidden: r.hidden === true,
      blocks: parsePageBlocks(r.blocks),
      ...pageSeo(r),
    });
  }
  return out;
}

/** A page's own search title, share picture and "keep out of Google" (only what's set). */
function pageSeo(r: Record<string, unknown>): Pick<SiteCustomPage, "seoTitle" | "image" | "noindex"> {
  const seoTitle = cleanLine(r.seoTitle, 70);
  const image = cleanImage(r.image);
  return { ...(seoTitle ? { seoTitle } : {}), ...(image ? { image } : {}), ...(r.noindex === true ? { noindex: true } : {}) };
}

/**
 * The top menu from untrusted JSON, or null (no menu). Items to a page that doesn't exist are
 * dropped; links follow the block link rules.
 */
export function parseSiteMenu(raw: unknown, pages: SiteCustomPage[]): SiteMenuItem[] | null {
  if (!Array.isArray(raw)) return null;
  const pageIds = new Set(pages.map((p) => p.id));
  const out: SiteMenuItem[] = [];
  const ids = new Set<string>();
  let n = 0;
  for (const item of raw) {
    if (out.length >= L.menuItems) break;
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const label = cleanLine(r.label, L.label);
    if (!label) continue;
    let id = typeof r.id === "string" && MENU_ID_RE.test(r.id) && !ids.has(r.id) ? r.id : null;
    while (!id || ids.has(id)) id = `m-item-${(n += 1)}`;
    if (r.kind === "home") out.push({ id, label, kind: "home" });
    else if (r.kind === "posts") out.push({ id, label, kind: "posts" });
    else if (r.kind === "page" && typeof r.pageId === "string" && pageIds.has(r.pageId)) out.push({ id, label, kind: "page", pageId: r.pageId });
    else if (r.kind === "link") {
      const href = cleanBlockHref(r.href);
      if (href) out.push({ id, label, kind: "link", href });
      else continue;
    } else continue;
    ids.add(id);
  }
  return out;
}
