import {
  AlignLeft,
  ChevronsUpDown,
  Code2,
  Contact,
  GalleryHorizontalEnd,
  Image as ImageIcon,
  LayoutList,
  Megaphone,
  MousePointerClick,
  MoveHorizontal,
  Quote,
  Video,
  type LucideIcon,
} from "lucide-react";

import type { SiteBlockType } from "@/lib/site-blocks";

export const BLOCK_ICONS: Record<SiteBlockType, LucideIcon> = {
  section: LayoutList,
  text: AlignLeft,
  image_text: ImageIcon,
  gallery: GalleryHorizontalEnd,
  video: Video,
  cta: Megaphone,
  testimonials: Quote,
  buttons: MousePointerClick,
  contact: Contact,
  embed: Code2,
  marquee: MoveHorizontal,
  accordion: ChevronsUpDown,
};
