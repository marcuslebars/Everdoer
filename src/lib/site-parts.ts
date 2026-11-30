/**
 * The parts of a generated site around the blocks, which the builder edits like blocks
 * (docs/site-builder.md → "Top of page"): for now the hero at the top of the home page. Stored in
 * company_sites.content.settings.parts and cleaned by parseSiteParts (server).
 */
import type { BlockImage, BlockLayout, BlockLink } from "./site-blocks";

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

export interface SiteParts {
  hero?: SiteHero;
}

export const SITE_PART_LIMITS = { kicker: 80 } as const;

/** The builder addresses parts as these ids in the preview (data-block) and its panel. */
export const PART_IDS = { hero: "@hero" } as const;
export type PartId = (typeof PART_IDS)[keyof typeof PART_IDS];
