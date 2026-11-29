/**
 * Site builder blocks: the shared, PURE half (docs/site-builder.md). Types, limits, labels, the
 * editor's "Add block" templates and video-link parsing, used by the server (parsing, rendering:
 * src/server/services/dfy/site-blocks.ts) and the builder screen alike. No I/O.
 */

export type SiteBlockSectionId = "services" | "steps" | "photos" | "about" | "reviews" | "faqs";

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
  pages: 10,
  pageTitle: 80,
  pageDescription: 300,
  menuItems: 8,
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

/**
 * How a block sits on the page (docs/site-builder.md → "Sizing and layout"). Every field is
 * optional: missing means the look's default. Built-in sections take it too.
 */
export interface BlockLayout {
  /** How wide the content runs: narrow 720, normal 1080 (default), wide 1320, full edge to edge. */
  width?: "narrow" | "normal" | "wide" | "full";
  align?: "left" | "center";
  /** Space above and below the content, px (0–240). */
  space?: number;
  /** At least this tall, px (0–1200); the content is centred in any extra room. */
  minHeight?: number;
  /** Background colour (#rrggbb), over the tone. */
  bgColor?: string;
  /** Background photo (https), with how dark a layer goes over it (0–85 %). */
  bgImage?: string;
  bgDim?: number;
  /** Text colour on the background: auto picks light on a photo or dark colour. */
  ink?: "auto" | "light" | "dark";
  /** Columns for a gallery (2–6) or testimonials (1–3). */
  columns?: number;
  /** Image + text / contact: how much of the width the image or map takes (30–70 %). */
  split?: number;
  /** Effects (docs/site-builder.md → "Effects"). Missing animate = the site's default; "none" = off. */
  animate?: BlockAnimation | "none";
  /** The background photo stays put while the page scrolls (desktop). */
  parallax?: boolean;
  /** Photos zoom in a little under the pointer (gallery, image + text). */
  hoverZoom?: boolean;
  /** Shadows under the block's cards, photos and videos. */
  shadow?: "soft" | "strong";
}

export const BLOCK_ANIMATIONS = ["fade", "rise", "slide", "zoom"] as const;
export type BlockAnimation = (typeof BLOCK_ANIMATIONS)[number];
export const BLOCK_ANIMATION_LABELS: Record<BlockAnimation, string> = { fade: "Fade in", rise: "Rise up", slide: "Slide in", zoom: "Zoom in" };

export const BLOCK_LAYOUT_LIMITS = { space: [0, 240], minHeight: [0, 1200], bgDim: [0, 85], split: [30, 70] } as const;
export const BLOCK_WIDTHS = ["narrow", "normal", "wide", "full"] as const;

interface BlockBase {
  id: string;
  hidden: boolean;
  layout?: BlockLayout;
}

interface CustomBase extends BlockBase {
  tone: BlockTone;
}

export type SiteBlock =
  | (BlockBase & { type: "section"; section: SiteBlockSectionId })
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

/**
 * One of the owner's own pages (docs/site-builder.md → "Pages and menu"): served at
 * /<site>/<path> (or https://their-domain/<path>), built only from their blocks.
 */
export interface SiteCustomPage {
  id: string;
  /** The address the owner wants ("about-us"); the page gets "-2" etc. if a generated page has it. */
  path: string;
  title: string;
  /** For search results and link previews; empty = from the first text on the page. */
  description: string;
  /** The quote form at the bottom, like every other page. */
  showQuote: boolean;
  /** Hidden pages aren't served, listed in the sitemap or linked from the menu. */
  hidden: boolean;
  blocks: CustomSiteBlock[];
}

/**
 * The owner's own words for the generated parts of the page (company_sites.content.edits): the
 * headline, the built-in sections' text and headings. Missing = ours.
 */
export interface SiteEditsDraft {
  headline?: string | null;
  subhead?: string | null;
  about?: string | null;
  serviceBlurbs?: Record<string, string>;
  faqs?: Array<{ question: string; answer: string }> | null;
  steps?: Array<{ title: string; text: string }> | null;
  titles?: Partial<Record<SiteBlockSectionId, string>>;
}

/** A link in the site's top menu. */
export type SiteMenuItem =
  | { id: string; label: string; kind: "home" }
  | { id: string; label: string; kind: "page"; pageId: string }
  | { id: string; label: string; kind: "link"; href: string };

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

/** One line of text: whitespace collapsed, control characters dropped, trimmed, capped. */
export function cleanLine(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** "About us & more" → "about-us-and-more" (page addresses). */
export function pageSlug(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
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
