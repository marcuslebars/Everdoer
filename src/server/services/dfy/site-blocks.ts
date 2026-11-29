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

export const CUSTOM_BLOCK_TYPES = ["text", "image_text", "gallery", "video", "cta", "testimonials", "buttons", "contact", "embed"] as const;
export type CustomBlockType = (typeof CUSTOM_BLOCK_TYPES)[number];
export type SiteBlockType = "section" | CustomBlockType;

export const BLOCK_TONES = ["plain", "tinted", "brand"] as const;
export type BlockTone = (typeof BLOCK_TONES)[number];

export const SOCIAL_NETWORKS = ["facebook", "instagram", "tiktok", "youtube", "linkedin", "x", "google", "nextdoor"] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

export const SITE_BLOCK_LIMITS = {
  blocks: 40,
  heading: 120,
  text: 4000,
  short: 300,
  label: 40,
  galleryImages: 24,
  testimonials: 12,
  buttons: 6,
  socials: SOCIAL_NETWORKS.length,
  mapQuery: 200,
  embedHtml: 20_000,
  embedHeightMin: 80,
  embedHeightMax: 2000,
} as const;

export interface BlockLink {
  label: string;
  /** https://…, http://…, tel:+1…, mailto:…, or #anchor (e.g. #quote). */
  href: string;
}

export interface BlockImage {
  url: string;
  alt: string;
}

interface BlockBase {
  id: string;
  hidden: boolean;
}

interface CustomBase extends BlockBase {
  tone: BlockTone;
}

export type SiteBlock =
  | (BlockBase & { type: "section"; section: SiteSectionId })
  | (CustomBase & { type: "text"; heading: string; body: string })
  | (CustomBase & { type: "image_text"; heading: string; body: string; image: BlockImage | null; imageSide: "left" | "right"; button: BlockLink | null })
  | (CustomBase & { type: "gallery"; heading: string; images: BlockImage[] })
  | (CustomBase & { type: "video"; heading: string; provider: "youtube" | "vimeo"; videoId: string; caption: string })
  | (CustomBase & { type: "cta"; heading: string; text: string; button: BlockLink | null })
  | (CustomBase & { type: "testimonials"; heading: string; items: Array<{ quote: string; name: string; detail: string }> })
  | (CustomBase & { type: "buttons"; heading: string; items: Array<BlockLink & { style: "primary" | "secondary" }> })
  | (CustomBase & {
      type: "contact";
      heading: string;
      text: string;
      showPhone: boolean;
      showHours: boolean;
      showArea: boolean;
      mapQuery: string;
      socials: Array<{ network: SocialNetwork; url: string }>;
    })
  | (CustomBase & { type: "embed"; heading: string; html: string; height: number });

export type CustomSiteBlock = Exclude<SiteBlock, { type: "section" }>;

export const BLOCK_TYPE_LABELS: Record<SiteBlockType, string> = {
  section: "Built-in section",
  text: "Text",
  image_text: "Image and text",
  gallery: "Photo gallery",
  video: "Video",
  cta: "Call to action",
  testimonials: "Testimonials",
  buttons: "Buttons",
  contact: "Contact and map",
  embed: "Custom code",
};

// ── Cleaning ────────────────────────────────────────────────────────────────

/** One line of text: whitespace collapsed, control characters dropped, trimmed, capped. */
export function cleanLine(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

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

function cleanLink(raw: unknown): BlockLink | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const label = cleanLine(r.label, SITE_BLOCK_LIMITS.label);
  const href = cleanBlockHref(r.href);
  return label && href ? { label, href } : null;
}

function cleanImage(raw: unknown): BlockImage | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const url = cleanHttpsUrl(r.url);
  return url ? { url, alt: cleanLine(r.alt, SITE_BLOCK_LIMITS.short) } : null;
}

/** A YouTube or Vimeo link (or bare id) → provider + id; anything else null. */
export function parseVideoUrl(value: unknown): { provider: "youtube" | "vimeo"; videoId: string } | null {
  const v = cleanLine(value, 500);
  if (!v) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.replace(/^(www\.|m\.)/, "");
  const yt = (id: string | null | undefined) => (id && /^[A-Za-z0-9_-]{11}$/.test(id) ? { provider: "youtube" as const, videoId: id } : null);
  if (host === "youtu.be") return yt(url.pathname.split("/")[1]);
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (url.pathname === "/watch") return yt(url.searchParams.get("v"));
    const m = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/]+)/);
    return yt(m?.[1]);
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const m = url.pathname.match(/\/(?:video\/)?(\d{5,12})(?:\/|$)/);
    return m ? { provider: "vimeo", videoId: m[1] } : null;
  }
  return null;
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

/**
 * One custom block from untrusted JSON (the editor's save, or what's stored), or null when it
 * has nothing to show (a gallery with no photos, a video that isn't YouTube/Vimeo, …).
 */
export function parseCustomBlock(raw: unknown, id: string): CustomSiteBlock | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const base = { id, hidden: r.hidden === true, tone: tone(r.tone) };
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
      return images.length ? { ...base, type: "gallery", heading, images } : null;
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
      out.push({ id, type: "section", section, hidden: r.hidden === true });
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
  let i = 0;
  return blocks.map((b) => {
    if (b.type !== "section") return b;
    const s = order[i++];
    return { id: sectionBlockId(s.id), type: "section", section: s.id, hidden: s.hidden };
  });
}

/** A new, empty-ish block of a type, for the editor's "Add block" (filled in before it shows). */
export function blockTemplate(type: CustomBlockType, id: string): Record<string, unknown> {
  const base = { id, type, hidden: false, tone: "plain" };
  switch (type) {
    case "text":
      return { ...base, heading: "A heading", body: "Write something here." };
    case "image_text":
      return { ...base, heading: "A heading", body: "Tell visitors about this.", image: null, imageSide: "left", button: null };
    case "gallery":
      return { ...base, heading: "Gallery", images: [] };
    case "video":
      return { ...base, heading: "", url: "", caption: "" };
    case "cta":
      return { ...base, tone: "brand", heading: "Ready to get started?", text: "", button: { label: "Get a quote", href: "#quote" } };
    case "testimonials":
      return { ...base, heading: "What customers say", items: [] };
    case "buttons":
      return { ...base, heading: "", items: [{ label: "Get a quote", href: "#quote", style: "primary" }] };
    case "contact":
      return { ...base, heading: "Get in touch", text: "", showPhone: true, showHours: true, showArea: true, mapQuery: "", socials: [] };
    case "embed":
      return { ...base, heading: "", html: "", height: 400 };
  }
}
