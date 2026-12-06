/**
 * The non-component half of the shared quote / invoice page frame (BrandDocument.tsx):
 * the brand's shape, the theme hook and a few constants. Kept apart so the component
 * file exports only components.
 */
import { useMemo, type CSSProperties } from "react";

import { MUTED, brandTheme, type BrandTheme, type DocumentStyle } from "@/lib/brand-theme";

/** Inter is already loaded by the app shell; the rest are the fallbacks. */
export const DOCUMENT_FONT = "Inter, system-ui, -apple-system, 'Segoe UI', sans-serif";

export interface DocumentBrand {
  name: string | null;
  logoUrl: string | null;
  primaryColor: string | null;
  accentColor: string | null;
  style?: DocumentStyle | null;
  websiteUrl: string | null;
  replyEmail: string | null;
  replyPhone: string | null;
  address?: string | null;
  taxRegistrationNumber?: string | null;
}

export function useBrandTheme(brand: Pick<DocumentBrand, "primaryColor" | "accentColor" | "style"> | null | undefined): BrandTheme {
  const primaryColor = brand?.primaryColor ?? null;
  const accentColor = brand?.accentColor ?? null;
  const style = brand?.style ?? null;
  return useMemo(() => brandTheme({ primaryColor, accentColor, style }), [primaryColor, accentColor, style]);
}

/** "a1marinecare.ca" from "https://a1marinecare.ca/". */
export function bareUrl(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

/** The small capitals over a block: "BILL TO", "FROM", "NOTES". */
export const sectionLabel: CSSProperties = {
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: "0.06em",
  textTransform: "uppercase",
  color: MUTED,
  margin: "0 0 6px",
};
