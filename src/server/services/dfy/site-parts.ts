import { HERO_PHOTO_PLACES, SITE_PART_LIMITS, type HeroPhotoPlace, type SiteHero, type SiteParts } from "@/lib/site-parts";

import { cleanLine, PHOTO_FX, type BlockLayout } from "@/lib/site-blocks";

import { cleanImage, cleanLink, parseBlockLayout } from "./site-blocks";

/** The builder's parts (hero…), untrusted: unknown fields dropped, every value checked. Undefined when empty. */
export function parseSiteParts(raw: unknown): SiteParts | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const out: SiteParts = {};
  const hero = parseHero(r.hero);
  if (hero) out.hero = hero;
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
