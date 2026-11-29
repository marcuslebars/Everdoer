/**
 * Site-wide style for generated sites, on top of the look (docs/site-builder.md → "Fonts and
 * site style"): fonts, heading and text sizes, colours, button shape and corner rounding.
 * Shared by the server (parse + CSS) and the builder. PURE.
 *
 * Every field is optional: missing = what the look does. The CSS it produces is built only from
 * the font table below, clamped numbers and checked hex colours.
 */

import { BLOCK_ANIMATIONS, type BlockAnimation } from "./site-blocks";

export interface FontPair {
  id: string;
  label: string;
  /** CSS font-family values (from this table only). */
  heading: string;
  body: string;
  /** Google Fonts families with the weights each actually has (a missing weight breaks the request). */
  families: string[];
  /** Weights the heading face has, to clamp "Bold" to. */
  headingWeights: number[];
  note: string;
}

export const FONT_PAIRS: readonly FontPair[] = [
  { id: "archivo", label: "Archivo", heading: '"Archivo",system-ui,sans-serif', body: '"Archivo",system-ui,sans-serif', families: ["Archivo:wght@400;500;600;700;800"], headingWeights: [400, 600, 800], note: "Strong and plain" },
  { id: "jakarta", label: "Plus Jakarta Sans", heading: '"Plus Jakarta Sans",system-ui,sans-serif', body: '"Plus Jakarta Sans",system-ui,sans-serif', families: ["Plus+Jakarta+Sans:wght@400;500;600;700;800"], headingWeights: [400, 600, 800], note: "Friendly and modern" },
  { id: "fraunces", label: "Fraunces + Instrument Sans", heading: '"Fraunces",Georgia,serif', body: '"Instrument Sans",system-ui,sans-serif', families: ["Fraunces:wght@400;600;800", "Instrument+Sans:wght@400;500;600;700"], headingWeights: [400, 600, 800], note: "Calm and upscale" },
  { id: "playfair", label: "Playfair Display + Inter", heading: '"Playfair Display",Georgia,serif', body: '"Inter",system-ui,sans-serif', families: ["Playfair+Display:wght@400;600;800", "Inter:wght@400;500;600;700"], headingWeights: [400, 600, 800], note: "Elegant" },
  { id: "dm-serif", label: "DM Serif Display + DM Sans", heading: '"DM Serif Display",Georgia,serif', body: '"DM Sans",system-ui,sans-serif', families: ["DM+Serif+Display", "DM+Sans:wght@400;500;600;700"], headingWeights: [400], note: "Classic magazine" },
  { id: "space-grotesk", label: "Space Grotesk + Inter", heading: '"Space Grotesk",system-ui,sans-serif', body: '"Inter",system-ui,sans-serif', families: ["Space+Grotesk:wght@400;600;700", "Inter:wght@400;500;600;700"], headingWeights: [400, 600, 700], note: "Technical" },
  { id: "montserrat", label: "Montserrat + Open Sans", heading: '"Montserrat",system-ui,sans-serif', body: '"Open Sans",system-ui,sans-serif', families: ["Montserrat:wght@400;600;800", "Open+Sans:wght@400;600;700"], headingWeights: [400, 600, 800], note: "Clean and confident" },
  { id: "lora", label: "Lora + Source Sans 3", heading: '"Lora",Georgia,serif', body: '"Source Sans 3",system-ui,sans-serif', families: ["Lora:wght@400;600;700", "Source+Sans+3:wght@400;600;700"], headingWeights: [400, 600, 700], note: "Warm and readable" },
  { id: "oswald", label: "Oswald + Roboto", heading: '"Oswald",Impact,sans-serif', body: '"Roboto",system-ui,sans-serif', families: ["Oswald:wght@400;600;700", "Roboto:wght@400;500;700"], headingWeights: [400, 600, 700], note: "Tall and punchy" },
  { id: "poppins", label: "Poppins", heading: '"Poppins",system-ui,sans-serif', body: '"Poppins",system-ui,sans-serif', families: ["Poppins:wght@400;500;600;800"], headingWeights: [400, 600, 800], note: "Round and bright" },
  { id: "merriweather", label: "Merriweather + Lato", heading: '"Merriweather",Georgia,serif', body: '"Lato",system-ui,sans-serif', families: ["Merriweather:wght@400;700;900", "Lato:wght@400;700"], headingWeights: [400, 700, 900], note: "Trustworthy" },
  { id: "bebas", label: "Bebas Neue + Work Sans", heading: '"Bebas Neue",Impact,sans-serif', body: '"Work Sans",system-ui,sans-serif', families: ["Bebas+Neue", "Work+Sans:wght@400;500;600;700"], headingWeights: [400], note: "Bold signage" },
];

export type ButtonShape = "square" | "rounded" | "pill";

export interface SiteDesign {
  /** A FONT_PAIRS id. */
  fonts?: string;
  /** Headings at this % of the look's size (80–140). */
  headingScale?: number;
  /** Body text size, px (15–20). */
  textSize?: number;
  headingWeight?: 400 | 600 | 800;
  headingCase?: "normal" | "upper";
  /** Button colour (#rrggbb); the main colour stays the look's `color`. */
  accent?: string;
  /** Page background and text colours. */
  background?: string;
  text?: string;
  buttons?: ButtonShape;
  /** Corner rounding for cards, photos and videos, px (0–28). */
  radius?: number;
  /** Every block animates in like this as it scrolls into view (a block can choose its own or none). */
  animate?: BlockAnimation;
  /** How long animations take: slow 1.1 s, normal 0.7 s (default), fast 0.45 s. */
  animSpeed?: "slow" | "fast";
  /** Main buttons: solid (the look's own, default), outline, soft, shadow or gradient. */
  buttonStyle?: ButtonStyle;
  /** What buttons do under the pointer (default: the look's slight brighten). */
  buttonHover?: ButtonHover;
  /** How ==highlighted words== look: marker (default), underline, box or colour. */
  highlight?: HighlightStyle;
}

export const BUTTON_STYLES = ["outline", "soft", "shadow", "gradient"] as const;
export type ButtonStyle = (typeof BUTTON_STYLES)[number];
export const BUTTON_HOVERS = ["lift", "grow", "glow", "shine"] as const;
export type ButtonHover = (typeof BUTTON_HOVERS)[number];
export const HIGHLIGHT_STYLES = ["marker", "underline", "box", "color"] as const;
export type HighlightStyle = (typeof HIGHLIGHT_STYLES)[number];

export const SITE_DESIGN_LIMITS = { headingScale: [80, 140], textSize: [15, 20], radius: [0, 28] } as const;

const HEX = /^#[0-9a-f]{6}$/i;

export function fontPair(id: string | undefined): FontPair | null {
  return FONT_PAIRS.find((f) => f.id === id) ?? null;
}

/** The stored design, cleaned; undefined when nothing is set. */
export function parseSiteDesign(raw: unknown): SiteDesign | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: SiteDesign = {};
  const int = (v: unknown, [min, max]: readonly [number, number]) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : undefined);
  if (typeof r.fonts === "string" && fontPair(r.fonts)) out.fonts = r.fonts;
  const hs = int(r.headingScale, SITE_DESIGN_LIMITS.headingScale);
  if (hs !== undefined && hs !== 100) out.headingScale = hs;
  const ts = int(r.textSize, SITE_DESIGN_LIMITS.textSize);
  if (ts !== undefined) out.textSize = ts;
  if (r.headingWeight === 400 || r.headingWeight === 600 || r.headingWeight === 800) out.headingWeight = r.headingWeight;
  if (r.headingCase === "normal" || r.headingCase === "upper") out.headingCase = r.headingCase;
  for (const k of ["accent", "background", "text"] as const) {
    const v = r[k];
    if (typeof v === "string" && HEX.test(v)) out[k] = v.toLowerCase();
  }
  if (r.buttons === "square" || r.buttons === "rounded" || r.buttons === "pill") out.buttons = r.buttons;
  const radius = int(r.radius, SITE_DESIGN_LIMITS.radius);
  if (radius !== undefined) out.radius = radius;
  if ((BLOCK_ANIMATIONS as readonly string[]).includes(r.animate as string)) out.animate = r.animate as BlockAnimation;
  if (r.animSpeed === "slow" || r.animSpeed === "fast") out.animSpeed = r.animSpeed;
  if ((BUTTON_STYLES as readonly string[]).includes(r.buttonStyle as string)) out.buttonStyle = r.buttonStyle as ButtonStyle;
  if ((BUTTON_HOVERS as readonly string[]).includes(r.buttonHover as string)) out.buttonHover = r.buttonHover as ButtonHover;
  if ((HIGHLIGHT_STYLES as readonly string[]).includes(r.highlight as string) && r.highlight !== "marker") out.highlight = r.highlight as HighlightStyle;
  return Object.keys(out).length ? out : undefined;
}

/** One Google Fonts stylesheet for a pairing (or for many, for the builder's font cards). */
export function fontsHref(pairs: readonly FontPair[]): string | null {
  const families = [...new Set(pairs.flatMap((p) => p.families))];
  return families.length ? `https://fonts.googleapis.com/css2?${families.map((f) => `family=${f}`).join("&")}&display=swap` : null;
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
}

function mix(a: string, b: string, amount: number): string {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const c = (shift: number) => Math.round(((pa >> shift) & 255) * (1 - amount) + ((pb >> shift) & 255) * amount);
  return `#${[16, 8, 0].map((s) => c(s).toString(16).padStart(2, "0")).join("")}`;
}

const RADIUS_TARGETS = ".blk-figure,.gallery li,.blk-quotes li,.blk-video,.blk-map,.hero-photo,.door,.fact,.steps li,.rate,.form,.blk-embed";

// Main buttons keep the look's colours: the styles work from the button's own background and text.
const BTN = "body[class][class] .btn-accent";
const BUTTON_STYLE_CSS: Record<ButtonStyle, string> = {
  outline: `${BTN}{background:transparent;color:inherit;border-color:currentColor}`,
  soft: `${BTN}{background:color-mix(in srgb,currentColor 14%,transparent);color:inherit;border-color:transparent}`,
  shadow: `${BTN}{box-shadow:0 12px 26px -8px rgba(15,23,42,.45)}`,
  gradient: `${BTN}{background-image:linear-gradient(135deg,rgba(255,255,255,.28),rgba(255,255,255,0) 45%,rgba(0,0,0,.2))}`,
};
const BUTTON_HOVER_CSS: Record<ButtonHover, string> = {
  lift: "body[class] .btn{transition:transform .2s ease,box-shadow .2s ease}@media (hover:hover){body[class] .btn:hover{transform:translateY(-3px);box-shadow:0 14px 28px -10px rgba(15,23,42,.5)}}",
  grow: "body[class] .btn{transition:transform .2s ease}@media (hover:hover){body[class] .btn:hover{transform:scale(1.05)}}",
  glow: "body[class] .btn{transition:box-shadow .25s ease}@media (hover:hover){body[class] .btn:hover{box-shadow:0 0 0 5px color-mix(in srgb,currentColor 22%,transparent),0 0 28px color-mix(in srgb,currentColor 30%,transparent)}}",
  shine:
    "body[class] .btn{position:relative;overflow:hidden}body[class] .btn::after{content:\"\";position:absolute;top:0;bottom:0;left:-60%;width:40%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.45),transparent);transform:skewX(-20deg);transition:left .6s ease;pointer-events:none}@media (hover:hover){body[class] .btn:hover::after{left:120%}}",
};
const HIGHLIGHT_CSS: Record<Exclude<HighlightStyle, "marker">, string> = {
  underline: "body[class] .hl{background-image:linear-gradient(transparent 84%,var(--a) 84%)}",
  box: "body[class] .hl{background-image:linear-gradient(var(--a),var(--a));color:var(--on-a);padding:0 .18em;border-radius:.15em}",
  color: "body[class] .hl{background-image:none;color:var(--a)}",
};

/**
 * The design as CSS, placed after the look's CSS. Selectors start with `body[class]` (and
 * `body[class][class]` for heading sizes) so they win over the look's rules without !important.
 */
export function designCss(design: SiteDesign | undefined): string {
  if (!design) return "";
  const out: string[] = [];
  const vars: string[] = [];
  const pair = fontPair(design.fonts);
  const dark = Boolean(design.background && HEX.test(design.background) && luminance(design.background) < 0.3);
  if (design.background && HEX.test(design.background)) {
    vars.push(`--paper:${design.background}`, `--card:${dark ? mix(design.background, "#ffffff", 0.08) : "#ffffff"}`, `--rule:${mix(design.background, dark ? "#ffffff" : "#000000", dark ? 0.18 : 0.12)}`);
    if (!design.text) vars.push(`--ink:${dark ? "#f8fafc" : "#15202a"}`, `--ink-2:${dark ? "#cbd5e1" : "#46525e"}`);
    // The soft brand tint (tinted blocks, reviews, a light hero) has to stay dark on a dark page.
    if (dark) vars.push("--p-soft:color-mix(in srgb,var(--p) 24%,var(--paper))");
  }
  if (design.text && HEX.test(design.text)) vars.push(`--ink:${design.text}`, `--ink-2:${mix(design.text, design.background ?? "#ffffff", 0.3)}`);
  if (vars.length) out.push(`body[class]{${vars.join(";")}}`, "body[class][class]{background:var(--paper);color:var(--ink)}");
  if (dark) {
    // Parts the looks paint white or with the light tint, repainted to match the dark page.
    out.push(
      "body[class][class] :is(.door,.rate,.quote,.form,.foot,.top,.steps li,.fact,.sheet,.hero.clean .rating,.hero.plain .rating,.hero.clean .btn-ghost,.bar .btn-call){background:var(--card);color:var(--ink)}",
      "body[class][class] .hero.clean h1,body[class][class] .hero.plain h1{color:var(--ink)}",
    );
  }
  if (pair) {
    out.push(`body[class]{font-family:${pair.body};font-variation-settings:normal}`);
    out.push(`body[class] h1,body[class] h2,body[class] h3,body[class] .wordmark,body[class] .foot-name,body[class] .price,body[class] .score-num,body[class] .big-phone{font-family:${pair.heading};font-variation-settings:normal;font-optical-sizing:auto}`);
  }
  if (design.textSize) out.push(`body[class]{font-size:${design.textSize}px}`);
  if (design.headingWeight) {
    const weights = pair?.headingWeights ?? [400, 600, 800];
    const w = weights.reduce((best, x) => (Math.abs(x - design.headingWeight!) < Math.abs(best - design.headingWeight!) ? x : best), weights[0]);
    out.push(`body[class] h1,body[class] h2,body[class] .wordmark{font-weight:${w}}`);
  }
  if (design.headingCase === "upper") out.push("body[class][class] h1,body[class][class] h2{text-transform:uppercase}");
  if (design.headingCase === "normal") out.push("body[class][class] h1,body[class][class] h2,body[class][class] .hero h1.caps{text-transform:none}");
  if (design.headingScale && design.headingScale !== 100) {
    const k = design.headingScale / 100;
    out.push(`body[class][class] h1,body[class][class] .hero h1{font-size:calc(clamp(2.1rem,6.2vw,3.6rem) * ${k})}`, `body[class][class] h2{font-size:calc(clamp(1.6rem,4.6vw,2.3rem) * ${k})}`);
  }
  if (design.buttons) out.push(`body[class] .btn{border-radius:${design.buttons === "square" ? "2px" : design.buttons === "rounded" ? "10px" : "999px"}}`);
  if (design.buttonStyle) out.push(BUTTON_STYLE_CSS[design.buttonStyle]);
  if (design.buttonHover) out.push(BUTTON_HOVER_CSS[design.buttonHover]);
  if (design.highlight && design.highlight !== "marker") out.push(HIGHLIGHT_CSS[design.highlight]);
  if (design.animSpeed) out.push(`body[class]{--fx-dur:${design.animSpeed === "slow" ? "1.1s" : ".45s"}}`);
  if (typeof design.radius === "number") out.push(`body[class] :is(${RADIUS_TARGETS}){border-radius:${design.radius}px}`);
  return out.join("\n");
}
