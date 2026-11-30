import { X } from "lucide-react";

import type { BlockImage } from "@/lib/site-blocks";
import { SITE_PART_LIMITS, type SiteSeo } from "@/lib/site-parts";
import { cn } from "@/lib/utils";

import { ImagePicker } from "./ImagePicker";

const inputCls =
  "w-full bg-background border border-border rounded-md px-2.5 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/50";
const labelCls = "block text-xs font-medium text-foreground mb-1";
const hintCls = "text-xs text-muted-foreground mt-1";
const smallBtn = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";

/** Roughly how the page shows up in Google: title, address and description, cut where Google cuts. */
export function SearchPreview({ title, url, description }: { title: string; url: string; description: string }) {
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
  return (
    <div className="rounded-md border border-border bg-white p-3 text-left dark:bg-zinc-950" aria-label="How it may look in Google">
      <p className="truncate text-[12px] text-[#4d5156] dark:text-zinc-400">{url.replace(/^https?:\/\//, "")}</p>
      <p className="mt-0.5 text-[17px] leading-snug text-[#1a0dab] dark:text-[#8ab4f8]">{cut(title, 60)}</p>
      <p className="mt-1 text-[13px] leading-snug text-[#4d5156] dark:text-zinc-400">{cut(description, 158)}</p>
    </div>
  );
}

/** Count against the length Google shows. */
function Counter({ value, max }: { value: number; max: number }) {
  return <span className={cn("text-[11px]", value > max ? "text-amber-600" : "text-muted-foreground")}>{value}/{max}</span>;
}

export function ImageField({
  label,
  hint,
  value,
  fallback,
  photos,
  uploadImage,
  onChange,
  square,
}: {
  label: string;
  hint: string;
  value: BlockImage | undefined;
  /** What shows without one (to picture the default). */
  fallback: string | null;
  photos: string[];
  uploadImage: (file: File) => Promise<string>;
  onChange: (img: BlockImage | undefined) => void;
  square?: boolean;
}) {
  const shown = value?.url ?? fallback;
  return (
    <div>
      <span className={labelCls}>{label}</span>
      {shown ? <img src={shown} alt="" className={cn("mb-2 rounded border border-border object-cover", square ? "h-12 w-12" : "h-24 w-full")} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        <ImagePicker label={value ? "Change" : "Choose"} photos={photos} uploadImage={uploadImage} onPick={onChange} />
        {value ? (
          <button type="button" className={smallBtn} onClick={() => onChange(undefined)}>
            Use the default
          </button>
        ) : null}
      </div>
      <p className={hintCls}>{hint}</p>
    </div>
  );
}

/**
 * The home page's settings (docs/site-builder.md → "Search and sharing"): its title and
 * description in Google, and the site-wide share picture and tab icon.
 */
export function HomeSettingsPanel({
  seo,
  defaults,
  siteUrl,
  defaultImage,
  defaultIcon,
  photos,
  uploadImage,
  onChange,
  onClose,
}: {
  seo: SiteSeo;
  defaults: { title: string; description: string };
  siteUrl: string;
  defaultImage: string | null;
  defaultIcon: string | null;
  photos: string[];
  uploadImage: (file: File) => Promise<string>;
  onChange: (next: SiteSeo, typing?: boolean) => void;
  onClose: () => void;
}) {
  const set = (patch: Partial<SiteSeo>, typing?: boolean) => {
    const next = { ...seo, ...patch } as Record<string, unknown>;
    for (const k of Object.keys(next)) if (!next[k]) delete next[k];
    onChange(next as SiteSeo, typing);
  };
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Page</p>
          <h3 className="truncate text-sm font-semibold text-foreground">Home page: search and sharing</h3>
        </div>
        <button type="button" className="rounded p-1 text-muted-foreground hover:bg-secondary" onClick={onClose} aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        <SearchPreview title={seo.title || defaults.title} url={siteUrl} description={seo.description || defaults.description} />
        <label className="block">
          <span className="mb-1 flex items-center justify-between">
            <span className="text-xs font-medium text-foreground">Title in Google</span>
            <Counter value={(seo.title || defaults.title).length} max={60} />
          </span>
          <input className={inputCls} value={seo.title ?? ""} maxLength={SITE_PART_LIMITS.seoTitle} placeholder={defaults.title} onChange={(e) => set({ title: e.target.value }, true)} />
          <span className={hintCls}>Leave empty for ours. Name what you do and where: "Snow removal in Barrie | Northshore".</span>
        </label>
        <label className="block">
          <span className="mb-1 flex items-center justify-between">
            <span className="text-xs font-medium text-foreground">Description in Google</span>
            <Counter value={(seo.description || defaults.description).length} max={155} />
          </span>
          <textarea className={cn(inputCls, "resize-y")} rows={3} value={seo.description ?? ""} maxLength={SITE_PART_LIMITS.seoDescription} placeholder={defaults.description} onChange={(e) => set({ description: e.target.value }, true)} />
        </label>
        <ImageField
          label="Picture when shared"
          hint="Shown when any page is shared on Facebook or in a text. Wide pictures (1200×630) work best."
          value={seo.image}
          fallback={defaultImage}
          photos={photos}
          uploadImage={uploadImage}
          onChange={(img) => set({ image: img })}
        />
        <ImageField
          label="Tab icon"
          hint="The little picture in the browser tab and on phone home screens. A square logo works best."
          value={seo.favicon}
          fallback={defaultIcon}
          photos={photos}
          uploadImage={uploadImage}
          onChange={(img) => set({ favicon: img })}
          square
        />
      </div>
    </div>
  );
}
