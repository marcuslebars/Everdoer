/** Settings → Your website: the company's generated page (docs/done-for-you.md → "Generated sites"). */
import type { SiteBlog, SitePost } from "@/lib/site-posts";
import type { SiteNotFound, SiteRedirect } from "@/lib/site-redirects";
import type { SiteBlock, SiteCustomPage, SiteEditsDraft, SiteMenuItem } from "@/lib/site-blocks";
import type { SiteDesign } from "@/lib/site-design";
import type { AiBlockType, AiFieldKind, AiTextAction } from "@/lib/site-ai";
import type { SiteParts } from "@/lib/site-parts";
import type { SiteStyle, SiteThemeChoice, SiteThemeId } from "@/lib/site-style";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { apiFetch } from "@/lib/api-client";
import { supabase } from "@/lib/supabase";

export type SiteStatus = "draft" | "published" | "unpublished";
export type SiteMode = "full" | "price_page";

export interface SiteView {
  companyId: string;
  companyName: string;
  hasWebsite: boolean;
  canManage: boolean;
  /** The business's logo and photos (the first photo is the big one at the top of the page). */
  logoUrl: string | null;
  photos: string[];
  maxPhotos: number;
  /** Whether connecting a custom domain is set up on the server. */
  domainsEnabled: boolean;
  /** The look picked before the page exists, and what "Pick for me" means for this trade. */
  style: SiteStyle;
  autoTheme: SiteThemeId;
  site: null | {
    slug: string;
    status: SiteStatus;
    mode: SiteMode;
    url: string;
    previewUrl: string;
    generatedAt: string | null;
    publishedAt: string | null;
    copySource: "ai" | "template" | "mixed" | null;
    headline: string;
    subhead: string;
    about: string;
    generated: { headline: string; subhead: string; about: string } | null;
    edited: { headline: boolean; subhead: boolean; about: boolean };
    showPrices: boolean;
    /** The owner's saved note to the writer (used on every rebuild). */
    copyNote: string | null;
    /** Sections between the top and the quote form, in page order. */
    sections: SiteSectionView[];
    /** Each service's one-liner (the owner's, else ours) and ours, for "Use ours". */
    services: Array<{ key: string; label: string; blurb: string; generated: string; edited: boolean }>;
    faqs: SiteFaq[];
    generatedFaqs: SiteFaq[];
    faqsEdited: boolean;
    steps: SiteStep[];
    generatedSteps: SiteStep[];
    stepsEdited: boolean;
    /** The builder's blocks for the middle of the page (the built-in sections until customised). */
    blocks: SiteBlock[];
    blocksCustomised: boolean;
    /** The owner's own pages, with the address each actually got (null while hidden). */
    customPages: Array<SiteCustomPage & { livePath: string | null }>;
    /** The top menu; null = no menu. */
    menu: SiteMenuItem[] | null;
    /** The owner's raw wording edits (headline, section headings, questions…), edited in place by the builder. */
    edits: SiteEditsDraft;
    /** Site-wide fonts, sizes, colours, buttons and corners; null = the look's own. */
    design: SiteDesign | null;
    /** The hero (and later header and footer) as the builder edits them; null = all the look's own. */
    parts: SiteParts | null;
    /** The look "auto" picks for this trade (the hero panel's "look's own" photo place). */
    autoLook: SiteThemeId;
    /** The photo at the top when the owner hasn't chosen one (their first, else stock). */
    defaultHeroPhoto: string | null;
    /** The business has a phone number (the floating Call and Text buttons need one). */
    hasPhone?: boolean;
    /** The owner's posts and the list page's title (docs/site-builder.md → "Posts"). */
    posts?: SitePost[];
    blog?: SiteBlog | null;
    /** Old addresses sent on, the page-not-found page, and the pages a redirect can go to. */
    redirects?: SiteRedirect[];
    notFound?: SiteNotFound | null;
    linkTargets?: Array<{ path: string; label: string }>;
    /** The home page's title and description in Google as we'd write them. */
    seoDefaults: { title: string; description: string };
    /** When the builder's earlier saves were made, newest first. */
    versions: string[];
    /** The stock photo for the top while the owner has no photos (Unsplash). */
    stock: null | {
      available: boolean;
      enabled: boolean;
      photo: null | { url: string; alt: string; photographer: string; photographerUrl: string; pageUrl: string };
    };
    /** Service and town pages (full websites only; null before the page is readable). */
    pages: SitePagesView | null;
    /** The page's look (theme + colour). */
    theme: SiteThemeChoice;
    color: string | null;
    servicesCount: number;
    pricedCount: number;
    factsUsed: string[];
    /** Our address for the page (the custom domain, once live, is `url`). */
    ourUrl: string;
    faviconUrl: string | null;
    domain: null | {
      name: string;
      status: "pending" | "active" | "none";
      dns: { records: Array<{ type: "CNAME" | "TXT"; name: string; value: string; status: string | null }>; certificate: string | null; problem?: string | null };
      checkedAt: string | null;
    };
  };
}

export type SiteSectionId = "services" | "steps" | "photos" | "about" | "reviews" | "faqs";
export interface SiteSectionView {
  id: SiteSectionId;
  label: string;
  hidden: boolean;
  /** False when the section has nothing to show yet (it stays off the page either way). */
  available: boolean;
}
export interface SiteFaq {
  question: string;
  answer: string;
}
export interface SiteStep {
  title: string;
  text: string;
}

export interface SitePagesView {
  /** False on a services and prices page (the business has its own website). */
  enabled: boolean;
  services: boolean;
  areas: boolean;
  /** The owner's town list; null = read from the service area (`areaTowns`). */
  towns: string[] | null;
  areaTowns: string[];
  list: Array<{ kind: "service" | "area"; label: string; url: string; previewUrl: string }>;
}

export type SiteImageKind = "logo" | "photo" | "favicon" | "block";

export interface SiteEditInput {
  headline?: string | null;
  subhead?: string | null;
  about?: string | null;
  serviceBlurbs?: Record<string, string | null>;
  faqs?: SiteFaq[] | null;
  steps?: SiteStep[] | null;
  sections?: Array<{ id: SiteSectionId; hidden: boolean }>;
  pages?: { services?: boolean; areas?: boolean; towns?: string[] | null };
  stockPhoto?: boolean;
  showPrices?: boolean;
  mode?: SiteMode;
  /** The builder's blocks; null goes back to the built-in sections. */
  blocks?: SiteBlock[] | null;
  customPages?: SiteCustomPage[];
  menu?: SiteMenuItem[] | null;
  /** The builder's whole edits object (replaces the stored one). */
  edits?: SiteEditsDraft;
  design?: SiteDesign | null;
  parts?: SiteParts | null;
  theme?: SiteThemeChoice;
  color?: string | null;
  posts?: SitePost[];
  blog?: SiteBlog | null;
  redirects?: SiteRedirect[];
  notFound?: SiteNotFound | null;
}

export type SiteAction = "generate" | "regenerate" | "publish" | "unpublish" | "stock-next";

export interface SiteStatCounts {
  views: number;
  calls: number;
  quotes: number;
}

/** The last 30 days of the company's site (null when it has no site). */
export interface SiteStats {
  published: boolean;
  days: number;
  totals: SiteStatCounts;
  previous: SiteStatCounts;
  daily: Array<SiteStatCounts & { day: string }>;
  sources: Array<{ source: string; label: string; views: number }>;
  pages: Array<SiteStatCounts & { path: string; label: string }>;
}

const path = (orgId: string, companyId: string) => `/api/organizations/${orgId}/companies/${companyId}/site`;
const KEY = "company-site";

export const fetchSite = (orgId: string, companyId: string) => apiFetch<SiteView>(path(orgId, companyId));
export const saveSiteEdits = (orgId: string, companyId: string, body: SiteEditInput) =>
  apiFetch<SiteView>(path(orgId, companyId), { method: "PATCH", body: JSON.stringify(body) });
export const runSiteAction = (orgId: string, companyId: string, action: SiteAction, publish?: boolean, note?: string | null) =>
  apiFetch<SiteView>(path(orgId, companyId), {
    method: "POST",
    body: JSON.stringify({ action, ...(publish !== undefined ? { publish } : {}), ...(note !== undefined ? { note } : {}) }),
  });

export function useSite(orgId: string, companyId: string | null) {
  return useQuery({ queryKey: [KEY, orgId, companyId], queryFn: () => fetchSite(orgId, companyId!), enabled: Boolean(orgId && companyId) });
}

export function useSaveSiteEdits(orgId: string, companyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SiteEditInput) => saveSiteEdits(orgId, companyId, body),
    onSuccess: (data) => qc.setQueryData([KEY, orgId, companyId], data),
  });
}

export const fetchSiteStats = (orgId: string, companyId: string) => apiFetch<SiteStats | null>(`${path(orgId, companyId)}/stats`);

export function useSiteStats(orgId: string, companyId: string | null) {
  return useQuery({
    queryKey: ["company-site-stats", orgId, companyId],
    queryFn: () => fetchSiteStats(orgId, companyId!),
    enabled: Boolean(orgId && companyId),
    staleTime: 5 * 60_000,
  });
}

export function useSiteAction(orgId: string, companyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { action: SiteAction; publish?: boolean; note?: string | null }) =>
      runSiteAction(orgId, companyId, input.action, input.publish, input.note),
    onSuccess: (data) => qc.setQueryData([KEY, orgId, companyId], data),
  });
}

// ── Images (logo, photos, tab icon) ─────────────────────────────────────────

const LIMITS: Record<SiteImageKind, { edge: number; square: boolean; type: "image/png" | "image/jpeg" }> = {
  logo: { edge: 800, square: false, type: "image/png" },
  favicon: { edge: 256, square: true, type: "image/png" },
  photo: { edge: 1600, square: false, type: "image/jpeg" },
  block: { edge: 1600, square: false, type: "image/jpeg" },
};

/**
 * Re-encode in the browser before upload: a size cap, PNG (keeps a logo's transparent background)
 * or JPEG for photos, and no camera EXIF/GPS. The tab icon is centred on a square.
 */
export async function prepareSiteImage(file: Blob, kind: SiteImageKind): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file (PNG or JPG).");
  if (file.size > 15 * 1024 * 1024) throw new Error("That image is too big. Choose one under 15 MB.");
  const limit = LIMITS[kind];
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("Couldn't read that image. Try a PNG or JPG.");
  });
  const scale = Math.min(1, limit.edge / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = limit.square ? limit.edge : w;
  canvas.height = limit.square ? limit.edge : h;
  const g = canvas.getContext("2d");
  if (!g) throw new Error("This browser can't process images.");
  if (limit.square) {
    const fit = Math.min(limit.edge / bitmap.width, limit.edge / bitmap.height);
    const dw = bitmap.width * fit;
    const dh = bitmap.height * fit;
    g.drawImage(bitmap, (limit.edge - dw) / 2, (limit.edge - dh) / 2, dw, dh);
  } else {
    if (limit.type === "image/jpeg") {
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, w, h);
    }
    g.drawImage(bitmap, 0, 0, w, h);
  }
  bitmap.close?.();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, limit.type, 0.85));
  if (!blob) throw new Error("Couldn't process that image.");
  return blob;
}

const imagesPath = (orgId: string, companyId: string) => `${path(orgId, companyId)}/images`;

export async function uploadSiteImage(orgId: string, companyId: string, kind: SiteImageKind, file: File): Promise<SiteView> {
  if (!supabase) throw new Error("Uploads aren't available right now.");
  const blob = await prepareSiteImage(file, kind);
  const upload = await apiFetch<{ path: string; token: string; contentType: string }>(imagesPath(orgId, companyId), {
    method: "POST",
    body: JSON.stringify({ kind }),
  });
  const { error } = await supabase.storage.from("site-images").uploadToSignedUrl(upload.path, upload.token, blob, { contentType: upload.contentType });
  if (error) throw new Error(error.message || "Upload failed.");
  return apiFetch<SiteView>(imagesPath(orgId, companyId), { method: "PATCH", body: JSON.stringify({ action: "save", kind, path: upload.path }) });
}

export function useSiteImages(orgId: string, companyId: string) {
  const qc = useQueryClient();
  const set = (data: SiteView) => qc.setQueryData([KEY, orgId, companyId], data);
  const upload = useMutation({
    mutationFn: (input: { kind: SiteImageKind; file: File }) => uploadSiteImage(orgId, companyId, input.kind, input.file),
    onSuccess: set,
  });
  const change = useMutation({
    mutationFn: (input: { action: "remove" | "cover"; kind: SiteImageKind; url?: string }) =>
      apiFetch<SiteView>(imagesPath(orgId, companyId), { method: "PATCH", body: JSON.stringify(input) }),
    onSuccess: set,
  });
  return { upload, change };
}

// ── Your own domain ──────────────────────────────────────────────────────────

const domainPath = (orgId: string, companyId: string) => `${path(orgId, companyId)}/domain`;

export function useSiteDomain(orgId: string, companyId: string) {
  const qc = useQueryClient();
  const set = (data: SiteView) => qc.setQueryData([KEY, orgId, companyId], data);
  const connect = useMutation({
    mutationFn: (domain: string) => apiFetch<SiteView>(domainPath(orgId, companyId), { method: "POST", body: JSON.stringify({ domain }) }),
    onSuccess: set,
  });
  const check = useMutation({
    mutationFn: () => apiFetch<SiteView>(domainPath(orgId, companyId), { method: "PATCH" }),
    onSuccess: set,
  });
  const remove = useMutation({
    mutationFn: () => apiFetch<SiteView>(domainPath(orgId, companyId), { method: "DELETE" }),
    onSuccess: set,
  });
  return { connect, check, remove };
}

// ── Job photos → "Our work" ──────────────────────────────────────────────────

export interface SiteJobPhotos {
  hasSite: boolean;
  /** Free photo slots on the page. */
  room: number;
  photos: Array<{ id: string; url: string | null; takenAt: string; jobTitle: string | null; onSite: boolean }>;
}

const JOB_PHOTOS_KEY = "company-site-job-photos";

/** The company's latest job photos (or one job's) for "Add to my website". */
export function useSiteJobPhotos(orgId: string, companyId: string | null, bookingId?: string | null, enabled = true) {
  return useQuery({
    queryKey: [JOB_PHOTOS_KEY, orgId, companyId, bookingId ?? null],
    queryFn: () => apiFetch<SiteJobPhotos>(`${path(orgId, companyId!)}/job-photos${bookingId ? `?booking=${encodeURIComponent(bookingId)}` : ""}`),
    enabled: Boolean(orgId && companyId && enabled),
    staleTime: 30_000,
  });
}

export function useAddJobPhotoToSite(orgId: string, companyId: string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobPhotoId: string) =>
      apiFetch<SiteView>(`${path(orgId, companyId!)}/images`, { method: "PATCH", body: JSON.stringify({ action: "from-job", jobPhotoId }) }),
    onSuccess: (data) => {
      qc.setQueryData([KEY, orgId, companyId], data);
      void qc.invalidateQueries({ queryKey: [JOB_PHOTOS_KEY, orgId, companyId] });
    },
  });
}

// ── Site builder (docs/site-builder.md) ──────────────────────────────────────

export interface BuilderDraft {
  blocks: SiteBlock[];
  customPages: SiteCustomPage[];
  menu: SiteMenuItem[] | null;
  edits: SiteEditsDraft;
  /** The look, main colour and site style (fonts, sizes, colours, buttons, corners). */
  theme: SiteThemeChoice;
  color: string | null;
  design: SiteDesign | null;
  /** The hero (and later header and footer). */
  parts: SiteParts | null;
  /** The owner's posts and the list page's title. */
  posts: SitePost[];
  blog: SiteBlog | null;
  /** Old addresses sent on, and the page-not-found page. */
  redirects: SiteRedirect[];
  notFound: SiteNotFound | null;
}

/** The home page (or one of the owner's pages) drawn from the unsaved draft, for the live preview. */
export async function fetchBuilderPreview(orgId: string, companyId: string, draft: BuilderDraft, page: string | null = null, posts: { post?: string | null; list?: boolean; notFound?: boolean } = {}): Promise<string> {
  // The posts only travel when this draw shows them (a post, the list, or a "Latest posts" block).
  const showsPosts = Boolean(posts.post || posts.list || posts.notFound) || draft.blocks.some((b) => b.type === "posts") || draft.customPages.some((p) => p.blocks.some((b) => b.type === "posts"));
  // Redirects never affect a drawing; the not-found page's words only when it's the one shown.
  const { posts: list, blog, redirects: _redirects, notFound, ...rest } = draft;
  const body = {
    ...rest,
    page,
    ...(showsPosts ? { posts: list, blog, post: posts.post ?? null, postsList: Boolean(posts.list) } : {}),
    ...(posts.notFound ? { notFound: notFound ?? {}, showNotFound: true } : {}),
  };
  const data = await apiFetch<{ html: string }>(`${path(orgId, companyId)}/preview`, { method: "POST", body: JSON.stringify(body) });
  return data.html;
}

/** AI writing help: draft a post (title, summary and text) from a topic. */
export async function aiWritePost(orgId: string, companyId: string, prompt: string): Promise<{ title: string; excerpt: string; body: string }> {
  return apiFetch<{ title: string; excerpt: string; body: string }>(`${path(orgId, companyId)}/ai`, { method: "POST", body: JSON.stringify({ mode: "post", prompt }) });
}

/** AI writing help: rewrite (or write) one field's text. */
export async function aiWriteText(orgId: string, companyId: string, body: { action: AiTextAction; kind: AiFieldKind; text: string; prompt?: string }): Promise<string> {
  const data = await apiFetch<{ text: string }>(`${path(orgId, companyId)}/ai`, { method: "POST", body: JSON.stringify({ mode: "text", ...body }) });
  return data.text;
}

/** AI writing help: draft a block's words from a sentence (no id yet; the screen adds one). */
export async function aiWriteBlock(orgId: string, companyId: string, body: { type: AiBlockType; prompt: string }): Promise<Record<string, unknown>> {
  const data = await apiFetch<{ block: Record<string, unknown> }>(`${path(orgId, companyId)}/ai`, { method: "POST", body: JSON.stringify({ mode: "block", ...body }) });
  return data.block;
}

/** The builder's earlier saves, newest first, each as a draft to load into the editor. */
export async function fetchSiteVersions(orgId: string, companyId: string): Promise<Array<{ savedAt: string; draft: Partial<BuilderDraft> }>> {
  return apiFetch<Array<{ savedAt: string; draft: Partial<BuilderDraft> }>>(`${path(orgId, companyId)}/versions`);
}

/** Upload an image for a block (re-encoded in the browser first); returns its public URL. */
export async function uploadBlockImage(orgId: string, companyId: string, file: File): Promise<string> {
  if (!supabase) throw new Error("Uploads aren't available right now.");
  const blob = await prepareSiteImage(file, "block");
  const upload = await apiFetch<{ path: string; token: string; contentType: string }>(imagesPath(orgId, companyId), {
    method: "POST",
    body: JSON.stringify({ kind: "block" }),
  });
  const { error } = await supabase.storage.from("site-images").uploadToSignedUrl(upload.path, upload.token, blob, { contentType: upload.contentType });
  if (error) throw new Error(error.message || "Upload failed.");
  const saved = await apiFetch<{ url: string }>(imagesPath(orgId, companyId), { method: "PATCH", body: JSON.stringify({ action: "save", kind: "block", path: upload.path }) });
  return saved.url;
}

/** One image uploaded in the builder, for its library ("Your uploads"). */
export interface UploadedImage {
  url: string;
  path: string;
  createdAt: string | null;
  bytes: number | null;
  /** The saved site (or one of its saved versions) still uses it. */
  onSite: boolean;
}

/** The builder's uploaded images, newest first. */
export async function fetchUploads(orgId: string, companyId: string): Promise<UploadedImage[]> {
  return apiFetch<UploadedImage[]>(imagesPath(orgId, companyId));
}

/** Delete uploaded images; any the saved site still uses are kept (and listed back). */
export async function deleteUploads(orgId: string, companyId: string, paths: string[]): Promise<{ deleted: string[]; kept: string[] }> {
  return apiFetch<{ deleted: string[]; kept: string[] }>(imagesPath(orgId, companyId), { method: "PATCH", body: JSON.stringify({ action: "delete-uploads", paths }) });
}
