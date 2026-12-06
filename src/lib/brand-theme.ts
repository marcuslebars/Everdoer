/**
 * The colours of a brand's customer-facing documents — the quote page, the
 * invoice page, the invoice PDF and the quote / invoice emails.
 *
 * PURE and dependency-free, so the browser pages and the server renderers (pdf-lib,
 * email HTML) derive exactly the same colours from the same three inputs: the
 * brand's main colour, its accent colour and its document style.
 *
 * Two styles:
 *
 *   classic  A white document with a thin rule in the brand colour and the logo on
 *            white. What every brand had before styles existed, and still the default.
 *
 *   bold     The logo sits on a band filled with the brand colour, the accent colour
 *            draws the rule and the highlights, and the amount to pay sits on a card
 *            in the brand colour. For brands whose logo is made for a dark background
 *            (a white or light logo vanishes on a classic document).
 *
 * Every pairing here is chosen by contrast, never assumed: a brand colour can be
 * navy or it can be cyan, and text on it has to be readable either way.
 */

export type DocumentStyle = "classic" | "bold";

export const DOCUMENT_STYLES: readonly DocumentStyle[] = ["classic", "bold"];

/** Used when a brand has set no colour. Neutral, never platform-coloured. */
export const DEFAULT_PRIMARY = "#1f2937";
export const INK = "#111827";
export const MUTED = "#6b7280";
export const BORDER = "#e5e7eb";
const WHITE = "#ffffff";
const SOFT = "#f9fafb";

export type Rgb = [number, number, number];

export function parseHex(color: string | null | undefined): Rgb | null {
  if (typeof color !== "string") return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  const hex = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

/**
 * "#RRGGBB" as the brand wrote it (case kept, so the colour on the page is the
 * colour in their settings), a 3-digit colour expanded, or null when it isn't hex.
 */
export function normalizeHex(color: string | null | undefined): string | null {
  if (typeof color !== "string") return null;
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return null;
  return `#${m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1]}`;
}

/** What the database accepts for a brand colour: a full "#RRGGBB". */
export const FULL_HEX_RE = /^#[0-9A-Fa-f]{6}$/;

/** A settings-form message for a colour field. "" means "not set" and is fine. */
export function colorProblem(label: string, value: string): string | null {
  const v = value.trim();
  if (!v || FULL_HEX_RE.test(v)) return null;
  return `${label} should look like #1A2B3C.`;
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(color: string | null | undefined): number | null {
  const rgb = parseHex(color);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio, 1 to 21. A colour that can't be read counts as no contrast. */
export function contrastRatio(a: string | null | undefined, b: string | null | undefined): number {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return 1;
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

/** Text colour for a fill: white or near-black, whichever reads better. */
export function textOn(fill: string): string {
  if (luminance(fill) === null) return WHITE;
  return contrastRatio(fill, WHITE) >= contrastRatio(fill, INK) ? WHITE : INK;
}

/** The colour itself when it reads as text on white; near-black otherwise. */
export function readableOnWhite(color: string, min = 4.5): string {
  return contrastRatio(color, WHITE) >= min ? color : INK;
}

/** `a` blended toward `b` (t = 0 gives a, t = 1 gives b). A solid colour, for PDFs. */
export function mix(a: string, b: string, t: number): string {
  const ra = parseHex(a);
  const rb = parseHex(b);
  if (!ra || !rb) return normalizeHex(a) ?? normalizeHex(b) ?? INK;
  const k = Math.min(1, Math.max(0, t));
  return `#${ra.map((v, i) => Math.round(v + (rb[i] - v) * k).toString(16).padStart(2, "0")).join("")}`;
}

/** Anything but an explicit "bold" is classic, so junk in storage never restyles a brand. */
export function parseDocumentStyle(raw: unknown): DocumentStyle {
  return raw === "bold" ? "bold" : "classic";
}

export interface BrandTheme {
  style: DocumentStyle;
  /** The brand colour, or the neutral default. */
  primary: string;

  /** The header the logo sits on. */
  band: string;
  onBand: string;
  /** Secondary text on the band. */
  bandMuted: string;
  /** The thin rule: across the top (classic) or under the band (bold). */
  rule: string;

  /** The brand colour as text, a link or an outline on white. */
  ink: string;
  /** A solid button on white. */
  action: string;
  onAction: string;

  /** The card holding the amount to pay. */
  panel: string;
  onPanel: string;
  panelMuted: string;
  /** null = the panel is filled and needs no border. */
  panelBorder: string | null;
  /** The amount inside the panel. */
  panelAccent: string;
  /** A solid button inside the panel. */
  panelAction: string;
  onPanelAction: string;
  /** An outline button or a link inside the panel. */
  panelInk: string;
}

export interface BrandThemeInput {
  primaryColor?: string | null;
  accentColor?: string | null;
  style?: DocumentStyle | string | null;
}

/** Below this an accent can't be told from the fill it sits on. */
const ACCENT_MIN_CONTRAST = 3;

export function brandTheme(input: BrandThemeInput): BrandTheme {
  const primary = normalizeHex(input.primaryColor) ?? DEFAULT_PRIMARY;
  const accent = normalizeHex(input.accentColor);
  const style = parseDocumentStyle(input.style);
  const ink = readableOnWhite(primary);
  const action = primary;
  const onAction = textOn(primary);

  if (style === "classic") {
    return {
      style,
      primary,
      band: WHITE,
      onBand: INK,
      bandMuted: MUTED,
      rule: primary,
      ink,
      action,
      onAction,
      panel: SOFT,
      onPanel: INK,
      panelMuted: MUTED,
      panelBorder: BORDER,
      panelAccent: ink,
      panelAction: action,
      onPanelAction: onAction,
      panelInk: ink,
    };
  }

  const onBand = textOn(primary);
  // The accent only earns its place on the band when it can actually be seen there.
  const highlight = accent && contrastRatio(accent, primary) >= ACCENT_MIN_CONTRAST ? accent : null;
  const panelAction = highlight ?? onBand;
  return {
    style,
    primary,
    band: primary,
    onBand,
    bandMuted: mix(primary, onBand, 0.72),
    rule: highlight ?? mix(primary, onBand, 0.25),
    ink,
    action,
    onAction,
    panel: primary,
    onPanel: onBand,
    panelMuted: mix(primary, onBand, 0.72),
    panelBorder: null,
    panelAccent: highlight ?? onBand,
    panelAction,
    onPanelAction: textOn(panelAction),
    panelInk: onBand,
  };
}
