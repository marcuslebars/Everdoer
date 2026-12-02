/**
 * Site builder blocks: the shared, PURE half (docs/site-builder.md). Types, limits, labels, the
 * editor's "Add block" templates and video-link parsing, used by the server (parsing, rendering:
 * src/server/services/dfy/site-blocks.ts) and the builder screen alike. No I/O.
 */

import type { FeatureIcon } from "./site-feature-icons";

export type SiteBlockSectionId = "services" | "steps" | "photos" | "about" | "reviews" | "faqs";

export const CUSTOM_BLOCK_TYPES = ["text", "image_text", "gallery", "video", "cta", "testimonials", "buttons", "contact", "embed", "marquee", "accordion", "beforeafter", "stats", "pricing", "team", "features", "logos", "map", "spacer", "form", "posts", "calculator", "countdown"] as const;
export type CustomBlockType = (typeof CUSTOM_BLOCK_TYPES)[number];
export type SiteBlockType = "section" | CustomBlockType;

export const BLOCK_TONES = ["plain", "tinted", "brand"] as const;
export type BlockTone = (typeof BLOCK_TONES)[number];

export const SOCIAL_NETWORKS = ["facebook", "instagram", "tiktok", "youtube", "linkedin", "x", "google", "nextdoor"] as const;
export const SOCIAL_NETWORK_LABELS: Record<SocialNetwork, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  linkedin: "LinkedIn",
  x: "X",
  google: "Google",
  nextdoor: "Nextdoor",
};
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
  marqueeItems: 12,
  marqueeItem: 80,
  accordionItems: 20,
  accordionTitle: 140,
  accordionBody: 2000,
  statsItems: 6,
  pricingItems: 4,
  pricingFeatures: 10,
  teamItems: 12,
  featureItems: 12,
  logoImages: 12,
  spacerMax: 240,
  formFields: 20,
  formOptions: 12,
  formLabel: 80,
  formOption: 60,
  imageCaption: 140,
  calcItems: 8,
  calcOptions: 8,
  calcLabel: 80,
  calcUnit: 16,
  /** The most any price (or a number question's top value) can be. */
  calcMax: 1_000_000,
  /** The most a "multiplies the price" choice can multiply by. */
  calcTimesMax: 100,
  calcRangeMax: 50,
  countdownAfter: 200,
} as const;

export interface BlockLink {
  label: string;
  /** https://…, http://…, tel:+1…, mailto:…, or #anchor (e.g. #quote). */
  href: string;
}

export interface BlockImage {
  url: string;
  alt: string;
  /** Shown with the photo in a gallery and its viewer (≤ 140). */
  caption?: string;
  /** The part of the photo to keep in view when it's cropped (0–100 % across and down; missing = the middle). */
  focus?: ImageFocus;
}

/** A point on a photo, in % from the left and from the top. */
export interface ImageFocus {
  x: number;
  y: number;
}

/** How a gallery lays out its photos. */
export const GALLERY_STYLES = ["grid", "masonry", "slideshow"] as const;
export type GalleryStyle = (typeof GALLERY_STYLES)[number];
export const GALLERY_STYLE_LABELS: Record<GalleryStyle, string> = { grid: "Grid", masonry: "Masonry", slideshow: "Slideshow" };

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
  /** The part of the background photo to keep in view (missing = the middle). */
  bgFocus?: ImageFocus;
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
  /** Cards, photos and list items come in one after another (with the block's animation). */
  stagger?: boolean;
  /** A shaped edge (docs/site-builder.md → "Dividers"): the block's background is cut into it, over the block next to it. */
  dividerTop?: BlockDivider;
  dividerBottom?: BlockDivider;
  /** Animated background art (docs/site-builder.md → "Background art"), in place of a background photo. */
  art?: BlockArt;
  /** An effect on the background photo (docs/site-builder.md → "3D and WebGL effects"). */
  photoFx?: PhotoFx;
  /** Cards and photos tilt in 3D toward the pointer (hover devices). */
  tilt?: boolean;
  /** Only on computers (hidden on phones) or only on phones (hidden on computers); 720 px is the line. */
  hideOn?: "phone" | "computer";
}

export const PHOTO_FX = ["liquid", "grain", "lines", "circles", "tilt", "pan", "zoom"] as const;
export type PhotoFx = (typeof PHOTO_FX)[number];
export const PHOTO_FX_LABELS: Record<PhotoFx, string> = {
  liquid: "Liquid",
  grain: "Film grain",
  lines: "Reeded glass",
  circles: "Lens rings",
  tilt: "Tilt with the pointer",
  pan: "Slow pan",
  zoom: "Slow zoom",
};
/** Photo effects drawn with WebGL (the rest are CSS). */
export const GL_PHOTO_FX = new Set<PhotoFx>(["liquid", "grain", "lines", "circles"]);

export const ART_KINDS = ["gradient", "blobs", "aurora", "waves", "particles", "bubbles", "dots", "lines", "grain", "shapes3d", "wavegrid3d", "galaxy3d", "globe3d", "blob3d"] as const;
export type ArtKind = (typeof ART_KINDS)[number];
export const ART_LABELS: Record<ArtKind, string> = {
  gradient: "Flowing gradient",
  blobs: "Floating blobs",
  aurora: "Aurora",
  waves: "Waves",
  particles: "Particles",
  bubbles: "Bubbles",
  dots: "Drifting dots",
  lines: "Moving lines",
  grain: "Film grain",
  shapes3d: "3D floating shapes",
  wavegrid3d: "3D wave grid",
  galaxy3d: "3D galaxy",
  globe3d: "3D globe",
  blob3d: "3D liquid blob",
};
/** Art drawn as a 3D scene with WebGL (three.js), with a still version until it's ready or where it can't run. */
export const ART_3D = new Set<ArtKind>(["shapes3d", "wavegrid3d", "galaxy3d", "globe3d", "blob3d"]);
export interface BlockArt {
  kind: ArtKind;
  /** Up to three colours (#rrggbb): the base, then the shapes. None = the site's colours. */
  colors?: string[];
  speed?: "slow" | "fast";
}

export const DIVIDER_SHAPES = ["wave", "waves", "curve", "arch", "slant", "zigzag", "scallop", "pointed", "steps", "cloud"] as const;
export type DividerShape = (typeof DIVIDER_SHAPES)[number];
export const DIVIDER_LABELS: Record<DividerShape, string> = {
  wave: "Wave",
  waves: "Layered waves",
  curve: "Curve",
  arch: "Arch",
  slant: "Slant",
  zigzag: "Zigzag",
  scallop: "Scallop",
  pointed: "Point",
  steps: "Steps",
  cloud: "Cloud",
};
export interface BlockDivider {
  shape: DividerShape;
  /** How tall the shape is, px (16–200). */
  height: number;
  /** Mirrored left to right. */
  flip?: boolean;
}
export const DIVIDER_HEIGHT = [16, 200] as const;

/**
 * Each shape's edge as an SVG path in a 1200×100 box, filled ABOVE the edge (the block's
 * bottom). A top divider is the same path turned upside down. Opacity < 1 layers fade.
 */
export const DIVIDER_PATHS: Record<DividerShape, Array<{ d: string; opacity?: number }>> = {
  wave: [{ d: "M0 0H1200V52C1050 100 900 100 750 66S450 0 300 30 100 86 0 60Z" }],
  waves: [
    { d: "M0 0H1200V40C1000 92 800 96 600 60S200 20 0 70Z", opacity: 0.35 },
    { d: "M0 0H1200V62C1020 30 840 30 660 58S300 100 0 44Z", opacity: 0.55 },
    { d: "M0 0H1200V30C960 70 760 76 560 46S180 10 0 36Z" },
  ],
  curve: [{ d: "M0 0H1200V0C900 133 300 133 0 0Z" }],
  arch: [{ d: "M0 0H1200V100C900 -33 300 -33 0 100Z" }],
  slant: [{ d: "M0 0H1200V0L0 100Z" }],
  zigzag: [{ d: "M0 0H1200V0L1150 100 1100 0 1050 100 1000 0 950 100 900 0 850 100 800 0 750 100 700 0 650 100 600 0 550 100 500 0 450 100 400 0 350 100 300 0 250 100 200 0 150 100 100 0 50 100 0 0Z" }],
  scallop: [{ d: "M0 0H1200V0A50 100 0 0 1 1100 0 50 100 0 0 1 1000 0 50 100 0 0 1 900 0 50 100 0 0 1 800 0 50 100 0 0 1 700 0 50 100 0 0 1 600 0 50 100 0 0 1 500 0 50 100 0 0 1 400 0 50 100 0 0 1 300 0 50 100 0 0 1 200 0 50 100 0 0 1 100 0 50 100 0 0 1 0 0Z" }],
  pointed: [{ d: "M0 0H1200V0L600 100 0 0Z" }],
  steps: [{ d: "M0 0H1200V100H960V75H720V50H480V25H240V0H0Z" }],
  cloud: [{ d: "M0 0H1200V40C1170 80 1110 84 1080 52 1050 96 960 96 940 56 900 92 820 88 810 48 770 96 680 92 670 50 630 90 550 92 540 46 500 86 420 90 410 52 370 94 290 90 280 50 240 88 160 86 150 46 110 84 40 84 0 40Z" }],
};

/** Every scroll-in animation (BLOCK_ANIMATIONS) and stagger, as the classes the page script looks for. */
export function revealClasses(): string[] {
  return [...BLOCK_ANIMATIONS.map((a) => `fx-${a}`), "fx-stagger"];
}

export const BLOCK_ANIMATIONS = ["fade", "rise", "slide", "zoom", "clip", "blur", "flip", "drop"] as const;
export type BlockAnimation = (typeof BLOCK_ANIMATIONS)[number];
export const BLOCK_ANIMATION_LABELS: Record<BlockAnimation, string> = {
  fade: "Fade in",
  rise: "Rise up",
  slide: "Slide in",
  zoom: "Zoom in",
  clip: "Wipe in",
  blur: "Blur in",
  flip: "Flip up",
  drop: "Drop in",
};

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
  | (CustomBase & {
      type: "gallery";
      heading: string;
      images: BlockImage[];
      /** Grid (cropped to the same shape), masonry (whole photos in columns) or a slideshow. */
      style: GalleryStyle;
      /** Clicking a photo opens it big, with arrows, swiping and its caption. */
      lightbox: boolean;
      /** Slideshow only: moves on by itself every few seconds (never for visitors who ask for less motion). */
      autoplay: boolean;
    })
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
  | (CustomBase & { type: "embed"; heading: string; html: string; height: number })
  | (CustomBase & {
      type: "marquee";
      heading: string;
      items: Array<{ text: string }>;
      speed: "slow" | "normal" | "fast";
      /** Moves left to right instead. */
      reverse: boolean;
      size: "small" | "large";
      separator: MarqueeSeparator;
    })
  | (CustomBase & { type: "accordion"; heading: string; items: Array<{ title: string; body: string }>; openFirst: boolean })
  | (CustomBase & { type: "beforeafter"; heading: string; before: BlockImage | null; after: BlockImage | null; caption: string })
  | (CustomBase & { type: "stats"; heading: string; items: Array<{ value: string; label: string }>; /** Numbers count up as they scroll into view. */ count: boolean })
  | (CustomBase & { type: "pricing"; heading: string; text: string; items: PricingPlan[] })
  | (CustomBase & { type: "team"; heading: string; items: Array<{ name: string; role: string; bio: string; photo: BlockImage | null }> })
  | (CustomBase & { type: "features"; heading: string; items: Array<{ icon: FeatureIcon; title: string; text: string }> })
  | (CustomBase & { type: "logos"; heading: string; images: BlockImage[]; /** Grey until hovered. */ grayscale: boolean })
  | (CustomBase & { type: "map"; heading: string; /** What to show on the map: an address or place. */ address: string; height: number })
  | (CustomBase & { type: "spacer"; height: number; /** A thin line across the middle. */ line: boolean })
  | (CustomBase & { type: "posts"; heading: string; /** How many of the newest posts (1–12). */ count: number; showDates: boolean; /** A button to the whole list. */ showAll: boolean })
  | (CustomBase & {
      type: "form";
      heading: string;
      text: string;
      fields: FormField[];
      submitLabel: string;
      /** Shown after it's sent. */
      successMessage: string;
      /** What the lead is about in Everdoer ("Job application"); empty = the heading. */
      leadLabel: string;
    })
  | (CustomBase & {
      type: "calculator";
      heading: string;
      text: string;
      /** The starting price, before anything is picked (0 = none). */
      base: number;
      /** The lowest price ever shown (a minimum charge; 0 = none). */
      minimum: number;
      items: CalcItem[];
      /** Show a range this many percent either side of the price ("$540 – $660"); 0 = one price. */
      range: number;
      /** Small print under the price ("Plus HST. Final price after a quick look."). */
      note: string;
      /** "+$45" next to each choice and extra. */
      showPrices: boolean;
      /** Visitors can send their estimate with their name and phone or email (a lead). */
      send: boolean;
      submitLabel: string;
      /** Shown after it's sent. */
      successMessage: string;
      /** What the lead is about in Everdoer; empty = the heading. */
      leadLabel: string;
    })
  | (CustomBase & {
      type: "countdown";
      heading: string;
      text: string;
      /** When it reaches zero: an ISO instant ("2026-12-12T22:00:00.000Z"). */
      ends: string;
      /** The owner's time zone, for "Ends Friday, December 12 at 5:00 p.m." on the page. */
      zone: string;
      /** Show the seconds ticking. */
      seconds: boolean;
      button: BlockLink | null;
      /** At zero: take the block off the page, or show `afterText` instead of the clock. */
      after: CountdownAfter;
      afterText: string;
    });

/** What a countdown does once it reaches zero. */
export const COUNTDOWN_AFTER = ["hide", "message"] as const;
export type CountdownAfter = (typeof COUNTDOWN_AFTER)[number];

/**
 * One question in a price calculator (docs/site-builder.md → "Price calculator"):
 *   number  a quantity × a price per unit ("Boat length", 24 ft × $22),
 *   choice  pick one; each option adds an amount, or (times) multiplies the whole price,
 *   extra   a tick box that adds an amount.
 */
export type CalcItem =
  | { id: string; kind: "number"; label: string; /** "ft", "sq ft"… */ unit: string; /** Per unit. */ price: number; min: number; max: number; /** Where it starts. */ value: number }
  | { id: string; kind: "choice"; label: string; /** Options multiply the price (1.5 = half as much again) instead of adding to it. */ times: boolean; options: Array<{ label: string; price: number }> }
  | { id: string; kind: "extra"; label: string; price: number };
export type CalcItemKind = CalcItem["kind"];
export const CALC_ITEM_LABELS: Record<CalcItemKind, string> = { number: "Number", choice: "Choice", extra: "Extra" };

/** Kinds of question a form block can ask; name, email and phone fill the lead's own fields. */
export const FORM_FIELD_TYPES = ["name", "email", "phone", "text", "textarea", "number", "date", "select", "radio", "checkboxes"] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];
export const FORM_FIELD_LABELS: Record<FormFieldType, string> = {
  name: "Name",
  email: "Email",
  phone: "Phone",
  text: "Short answer",
  textarea: "Long answer",
  number: "Number",
  date: "Date",
  select: "Dropdown",
  radio: "One choice",
  checkboxes: "Tick boxes",
};
export interface FormField {
  /** Stable within the form (f1, f2…): names the input. */
  id: string;
  type: FormFieldType;
  label: string;
  required: boolean;
  placeholder?: string;
  /** For dropdowns, one choice and tick boxes. */
  options?: string[];
}

export interface PricingPlan {
  name: string;
  price: string;
  /** "per visit", "/month"… */
  period: string;
  features: string[];
  button: BlockLink | null;
  /** Stands out ("Most popular"). */
  featured: boolean;
}

export const MARQUEE_SEPARATORS = { dot: "•", star: "✦", slash: "/", none: "" } as const;
export type MarqueeSeparator = keyof typeof MARQUEE_SEPARATORS;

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
  /** The title in Google and link previews; missing = "Title | Business". */
  seoTitle?: string;
  /** The picture when the page is shared; missing = the site's. */
  image?: BlockImage;
  /** Kept out of Google (and the sitemap), still visible to anyone with the link. */
  noindex?: boolean;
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
  | { id: string; label: string; kind: "link"; href: string }
  /** The posts list (/posts); left out of the menu until a post is published. */
  | { id: string; label: string; kind: "posts" };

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
  marquee: "Scrolling text",
  accordion: "Accordion",
  beforeafter: "Before and after",
  stats: "Numbers",
  pricing: "Pricing",
  team: "Team",
  features: "Features",
  logos: "Logos",
  map: "Map",
  spacer: "Space",
  form: "Form",
  posts: "Latest posts",
  calculator: "Price calculator",
  countdown: "Countdown",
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
      return { ...base, heading: "Gallery", images: [], style: "grid", lightbox: true, autoplay: false };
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
    case "marquee":
      return { ...base, tone: "brand", heading: "", items: [{ text: "Free estimates" }, { text: "Fully insured" }, { text: "Locally owned" }], speed: "normal", reverse: false, size: "large", separator: "star" };
    case "accordion":
      return { ...base, heading: "Good to know", items: [{ title: "A question customers ask", body: "The answer." }], openFirst: false };
    case "beforeafter":
      return { ...base, heading: "Before and after", before: null, after: null, caption: "" };
    case "stats":
      return { ...base, tone: "tinted", heading: "", items: [{ value: "1,200+", label: "Jobs done" }, { value: "15", label: "Years in business" }, { value: "4.9★", label: "Google rating" }], count: true };
    case "pricing":
      return {
        ...base,
        heading: "Simple pricing",
        text: "",
        items: [
          { name: "Basic", price: "$45", period: "per visit", features: ["Driveway", "Walkway"], button: { label: "Get a quote", href: "#quote" }, featured: false },
          { name: "Season", price: "$450", period: "per season", features: ["Every snowfall over 5 cm", "Driveway and walkway", "Salt included"], button: { label: "Get a quote", href: "#quote" }, featured: true },
        ],
      };
    case "team":
      return { ...base, heading: "Meet the team", items: [{ name: "Your name", role: "Owner", bio: "", photo: null }] };
    case "features":
      return {
        ...base,
        heading: "Why choose us",
        items: [
          { icon: "shield_check", title: "Fully insured", text: "Covered on every job." },
          { icon: "clock", title: "On time", text: "We show up when we say." },
          { icon: "thumbs_up", title: "Guaranteed", text: "Not happy? We come back." },
        ],
      };
    case "logos":
      return { ...base, heading: "Certified and trusted", images: [], grayscale: true };
    case "map":
      return { ...base, heading: "Where we are", address: "", height: 380 };
    case "spacer":
      return { ...base, height: 48, line: false };
    case "posts":
      return { ...base, heading: "Latest posts", count: 3, showDates: true, showAll: true };
    case "form":
      return {
        ...base,
        heading: "Send us a message",
        text: "",
        fields: [
          { id: "f1", type: "name", label: "Your name", required: true },
          { id: "f2", type: "phone", label: "Phone", required: false },
          { id: "f3", type: "email", label: "Email", required: false },
          { id: "f4", type: "textarea", label: "How can we help?", required: false },
        ],
        submitLabel: "Send",
        successMessage: "Thanks, we got it. We'll be in touch soon.",
        leadLabel: "",
      };
    case "calculator":
      return {
        ...base,
        tone: "tinted",
        heading: "What will it cost?",
        text: "Pick what you need for a quick estimate.",
        base: 0,
        minimum: 0,
        items: [
          { id: "c1", kind: "number", label: "Size", unit: "sq ft", price: 2, min: 100, max: 5000, value: 500 },
          { id: "c2", kind: "choice", label: "Type of job", times: false, options: [{ label: "Standard", price: 0 }, { label: "Premium", price: 250 }] },
          { id: "c3", kind: "extra", label: "Clean-up and haul away", price: 75 },
        ],
        range: 10,
        note: "An estimate only. We confirm the price before we start.",
        showPrices: true,
        send: true,
        submitLabel: "Send me this quote",
        successMessage: "Thanks, we got it. We'll be in touch soon.",
        leadLabel: "",
      };
    case "countdown": {
      // A week from now, at 5 p.m. in the owner's browser.
      const end = new Date(Date.now() + 7 * 86_400_000);
      end.setHours(17, 0, 0, 0);
      let zone = "America/Toronto";
      try {
        zone = Intl.DateTimeFormat().resolvedOptions().timeZone || zone;
      } catch {
        /* keep the default */
      }
      return {
        ...base,
        tone: "brand",
        heading: "Early-bird pricing ends soon",
        text: "Book before the deadline to save.",
        ends: end.toISOString(),
        zone,
        seconds: true,
        button: { label: "Book now", href: "#quote" },
        after: "hide",
        afterText: "This offer has ended.",
      };
    }
  }
}
