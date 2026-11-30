import { X } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { mergeLayout } from "@/lib/site-builder";
import { SITE_BLOCK_LIMITS, type BlockAnimation, type BlockLayout } from "@/lib/site-blocks";
import { HERO_PHOTO_PLACE_LABELS, HERO_PHOTO_PLACES, SITE_PART_LIMITS, type HeroPhotoPlace, type SiteHero } from "@/lib/site-parts";
import { cn } from "@/lib/utils";

import { ArtEditor } from "./ArtEditor";
import { DividerEditor } from "./DividerEditor";
import { EffectsEditor } from "./EffectsEditor";
import { ImagePicker } from "./ImagePicker";
import { FocusPicker } from "./FocusPicker";
import { LayoutEditor } from "./LayoutEditor";

const inputCls =
  "w-full bg-background border border-border rounded-md px-2.5 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/50";
const labelCls = "block text-xs font-medium text-foreground mb-1";
const hintCls = "text-xs text-muted-foreground mt-1";
const smallBtn = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";
const on = "bg-primary text-primary-foreground border-primary";

function Section({ title, children, open }: { title: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details className="group rounded-md border border-border" open={open}>
      <summary className="cursor-pointer select-none px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</summary>
      <div className="space-y-3 border-t border-border px-3 py-3">{children}</div>
    </details>
  );
}

/**
 * The top of the home page (docs/site-builder.md → "Top of page"): its photo and where it goes, a
 * line above the headline, which buttons show, and the same size, colour, art, effect and divider
 * settings as a block. The headline and the line under it are edited on the page.
 */
export function HeroPanel({
  hero,
  look,
  currentPhoto,
  photos,
  uploadImage,
  siteAnimate,
  onChange,
  onPlay,
  onClose,
}: {
  hero: SiteHero;
  /** The site's look, for what "the look's own" photo place means. */
  look: "bold" | "clean" | "classic";
  /** The photo the top shows now (theirs or stock), if any. */
  currentPhoto: string | null;
  photos: string[];
  uploadImage: (file: File) => Promise<string>;
  siteAnimate: BlockAnimation | null;
  onChange: (next: SiteHero, typing?: boolean) => void;
  onPlay: () => void;
  onClose: () => void;
}) {
  const set = (patch: Partial<SiteHero>, typing?: boolean) => {
    const next: SiteHero = { ...hero, ...patch };
    for (const k of Object.keys(next) as Array<keyof SiteHero>) if (next[k] === undefined || next[k] === false || next[k] === "") delete next[k];
    onChange(next, typing);
  };
  const setLayout = (patch: Partial<BlockLayout>, typing?: boolean) => set({ layout: mergeLayout(hero.layout, patch) }, typing);
  const lookPlace: HeroPhotoPlace = look === "classic" ? "behind" : "beside";
  const place = hero.photoPlace ?? lookPlace;
  const behind = place === "behind" && Boolean(currentPhoto) && !hero.layout?.art;
  const height = hero.fullScreen ? "screen" : hero.layout?.minHeight ? "custom" : "auto";
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Home page</p>
          <h3 className="truncate text-sm font-semibold text-foreground">Top of page</h3>
        </div>
        <button type="button" className="rounded p-1 text-muted-foreground hover:bg-secondary" onClick={onClose} aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        <p className="text-xs text-muted-foreground">Click the headline or the line under it on the page to change the words.</p>

        <Section title="Photo" open>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Where the photo goes">
            {HERO_PHOTO_PLACES.map((p) => (
              <button key={p} type="button" className={cn(smallBtn, place === p && on)} aria-pressed={place === p} onClick={() => set({ photoPlace: p === lookPlace && !hero.photoPlace ? undefined : p })}>
                {HERO_PHOTO_PLACE_LABELS[p]}
              </button>
            ))}
          </div>
          {place !== "none" ? (
            <>
              {currentPhoto && !hero.photo ? <img src={currentPhoto} alt="" className="h-28 w-full rounded-md border border-border object-cover" /> : null}
              {!currentPhoto ? <p className={hintCls}>No photo yet. Add one below.</p> : null}
              <div className="flex flex-wrap items-center gap-2">
                <ImagePicker label={currentPhoto ? "Change photo" : "Add a photo"} photos={photos} uploadImage={uploadImage} onPick={(img) => set({ photo: img })} />
                {hero.photo ? (
                  <button type="button" className={smallBtn} onClick={() => set({ photo: undefined })}>
                    Use my first photo
                  </button>
                ) : null}
              </div>
              {hero.photo ? <FocusPicker url={hero.photo.url} focus={hero.photo.focus} onChange={(f, typing) => set({ photo: { ...hero.photo!, focus: f } }, typing)} /> : null}
              {hero.photo ? (
                <label className="block">
                  <span className={labelCls}>Describe the photo (for screen readers and Google)</span>
                  <input className={inputCls} value={hero.photo.alt} maxLength={SITE_BLOCK_LIMITS.short} placeholder="A cleared driveway at dawn" onChange={(e) => set({ photo: { ...hero.photo!, alt: e.target.value } }, true)} />
                </label>
              ) : null}
              {hero.layout?.art ? <p className="text-[11px] text-amber-700 dark:text-amber-300">Background art is on, so the photo shows beside the text or not at all.</p> : null}
            </>
          ) : null}
        </Section>

        <Section title="Words and buttons" open>
          <label className="block">
            <span className={labelCls}>Line above the headline</span>
            <input className={inputCls} value={hero.kicker ?? ""} maxLength={SITE_PART_LIMITS.kicker} placeholder="Serving Barrie since 2009" onChange={(e) => set({ kicker: e.target.value }, true)} />
            <span className={hintCls}>Optional. Tip: put ==two equals signs== around words in the headline to highlight them.</span>
          </label>
          <div className="space-y-2">
            <Toggle label="Call button" on={!hero.hideCall} onChange={(v) => set({ hideCall: !v })} />
            <Toggle label="Get a quote button" on={!hero.hideQuote} onChange={(v) => set({ hideQuote: !v })} />
            <Toggle label="Book online button (when online booking is on)" on={!hero.hideBooking} onChange={(v) => set({ hideBooking: !v })} />
            <Toggle label="Google rating" on={!hero.hideRating} onChange={(v) => set({ hideRating: !v })} />
          </div>
          <div>
            <span className={labelCls}>One more button (optional)</span>
            <div className="grid grid-cols-2 gap-1.5">
              <input
                className={inputCls}
                value={hero.button?.label ?? ""}
                maxLength={SITE_BLOCK_LIMITS.label}
                placeholder="See our work"
                onChange={(e) => set({ button: e.target.value || hero.button?.href ? { label: e.target.value, href: hero.button?.href ?? "" } : undefined }, true)}
              />
              <input
                className={inputCls}
                value={hero.button?.href ?? ""}
                placeholder="#services or https://…"
                onChange={(e) => set({ button: e.target.value || hero.button?.label ? { label: hero.button?.label ?? "", href: e.target.value.trim() } : undefined }, true)}
              />
            </div>
            <span className={hintCls}>A web address, a phone (tel:+17055550100), or a spot on the page like #services or #quote.</span>
          </div>
        </Section>

        <Section title="Size and layout">
          <div>
            <span className={labelCls}>Height</span>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  ["auto", "Fits the words"],
                  ["tall", "Tall"],
                  ["screen", "Full screen"],
                ] as const
              ).map(([v, label]) => (
                <button
                  key={v}
                  type="button"
                  className={cn(smallBtn, (height === v || (v === "tall" && height === "custom")) && on)}
                  aria-pressed={height === v || (v === "tall" && height === "custom")}
                  onClick={() => (v === "screen" ? set({ fullScreen: true, layout: mergeLayout(hero.layout, { minHeight: undefined }) }) : set({ fullScreen: undefined, layout: mergeLayout(hero.layout, { minHeight: v === "tall" ? 680 : undefined }) }))}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <LayoutEditor type="section" layout={hero.layout} onChange={setLayout} uploadImage={uploadImage} photos={photos} />
        </Section>

        <Section title="Effects">
          <EffectsEditor
            type="section"
            layout={behind ? { ...hero.layout, bgImage: currentPhoto ?? undefined } : { ...hero.layout, bgImage: undefined }}
            siteAnimate={siteAnimate}
            onChange={(patch) => setLayout(patch)}
            onPlay={onPlay}
          />
          {!behind ? <p className="text-[11px] text-muted-foreground">Photo effects work when the photo is behind the text.</p> : null}
        </Section>

        <Section title="Background art">
          <ArtEditor layout={hero.layout} onChange={(patch, typing) => setLayout(patch, typing)} />
        </Section>

        <Section title="Bottom edge">
          <DividerEditor layout={hero.layout} edges="bottom" onChange={(patch) => setLayout(patch)} />
        </Section>
      </div>
    </div>
  );
}

function Toggle({ label, on: value, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span>{label}</span>
      <Switch checked={value} onCheckedChange={onChange} aria-label={label} />
    </div>
  );
}
