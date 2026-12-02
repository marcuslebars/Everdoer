import { createContext, useContext } from "react";

import type { UploadedImage } from "@/lib/site-api";

/**
 * The builder's uploaded images ("Your uploads"), provided by the screen; absent = no library.
 * Loaded on first use, then kept: a new upload is added to the front.
 */
export interface BuilderUploads {
  /** Null until loaded. */
  items: UploadedImage[] | null;
  loading: boolean;
  load: () => void;
  /** A new upload (its public URL), added to the front. */
  added: (url: string) => void;
  /** Delete these uploads; returns how many went (the server keeps any the saved site uses). */
  remove: (paths: string[]) => Promise<{ deleted: string[]; kept: string[] }>;
}

export const BuilderUploadsContext = createContext<BuilderUploads | null>(null);

export function useBuilderUploads(): BuilderUploads | null {
  return useContext(BuilderUploadsContext);
}

/** The storage path in a site-images public URL ("org/company/block-….jpg"), else null. */
export function uploadPath(url: string): string | null {
  const marker = "/storage/v1/object/public/site-images/";
  const i = url.indexOf(marker);
  return i === -1
    ? null
    : decodeURIComponent(url.slice(i + marker.length).split("?")[0]);
}
