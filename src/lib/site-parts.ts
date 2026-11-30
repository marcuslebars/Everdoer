/**
 * The parts of a generated site around the blocks, which the builder edits like blocks
 * (docs/site-builder.md → "Top of page"): for now the hero at the top of the home page. Stored in
 * company_sites.content.settings.parts and cleaned by parseSiteParts (server).
 */
import type { BlockImage, BlockLayout, BlockLink, SocialNetwork } from "./site-blocks";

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

export interface SiteHeader {
  /** The owner's logo for the site; missing = the company logo. */
  logo?: BlockImage;
  /** Logo height in px (24–96; missing = the look's 44). */
  logoHeight?: number;
  /** What the corner shows: the logo, the name, or both (missing = the logo if there is one, else the name). */
  brand?: "logo" | "name" | "both";
  /** Stays at the top while scrolling. */
  sticky?: boolean;
  /** Its background (#rrggbb); the text turns light or dark to suit. */
  bgColor?: string;
  hidePhone?: boolean;
  /** A button in the header ("Get a quote"). */
  button?: BlockLink;
  /** A strip above the header: a short message, optionally a link. */
  announcement?: { text: string; href?: string; bgColor?: string };
}

export interface SiteFooter {
  /** A few lines about the business. */
  text?: string;
  links?: BlockLink[];
  socials?: Array<{ network: SocialNetwork; url: string }>;
  hideContact?: boolean;
  hideAreas?: boolean;
  /** "© 2026 Business name". */
  copyright?: boolean;
  bgColor?: string;
}

/** Search and sharing for the home page, plus the site-wide share picture and tab icon. */
export interface SiteSeo {
  /** The home page's title in Google; missing = ours (name, trade and area). */
  title?: string;
  /** The home page's description in Google; missing = from the line under the headline. */
  description?: string;
  /** The picture when any page is shared (Facebook, texts); missing = the first photo, else the logo. */
  image?: BlockImage;
  /** The little icon in the browser tab; missing = the logo. */
  favicon?: BlockImage;
}

export interface SiteParts {
  hero?: SiteHero;
  seo?: SiteSeo;
  header?: SiteHeader;
  footer?: SiteFooter;
}

export const SITE_PART_LIMITS = { seoTitle: 70, seoDescription: 160, kicker: 80, announcement: 120, footerText: 400, footerLinks: 8, socials: 8, logoHeight: [24, 96] } as const;

/** The builder addresses parts as these ids in the preview (data-block) and its panel. */
export const PART_IDS = { hero: "@hero", header: "@header", footer: "@footer" } as const;
export type PartId = (typeof PART_IDS)[keyof typeof PART_IDS];
