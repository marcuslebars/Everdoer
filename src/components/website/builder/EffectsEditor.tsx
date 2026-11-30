import { Play } from "lucide-react";

import { BLOCK_ANIMATION_LABELS, BLOCK_ANIMATIONS, GL_PHOTO_FX, PHOTO_FX, PHOTO_FX_LABELS, type BlockAnimation, type BlockLayout, type SiteBlockType } from "@/lib/site-blocks";
import { cn } from "@/lib/utils";

const labelCls = "block text-xs font-medium text-foreground mb-1";
const smallBtn = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";
const on = "bg-primary text-primary-foreground border-primary";
/** Blocks with cards or photos to tilt. */
const TILT_TYPES = new Set<SiteBlockType>(["section", "gallery", "testimonials", "image_text", "video", "accordion", "stats", "pricing", "team", "features"]);
/** Blocks with a list of cards, photos or buttons to bring in one by one. */
const STAGGER_TYPES = new Set<SiteBlockType>(["section", "gallery", "testimonials", "buttons", "contact", "accordion", "stats", "pricing", "team", "features", "logos"]);

/**
 * A block's effects (docs/site-builder.md → "Effects"): its scroll-in animation (or the site's
 * default, or none), parallax on its background photo, photo zoom on hover, and shadows.
 */
export function EffectsEditor({
  type,
  layout,
  siteAnimate,
  onChange,
  onPlay,
}: {
  type: SiteBlockType;
  layout: BlockLayout | undefined;
  /** The site's default animation (Style), shown as the "Site default" choice. */
  siteAnimate: BlockAnimation | null;
  onChange: (patch: Partial<BlockLayout>) => void;
  /** Play the block's animation once in the preview. */
  onPlay: () => void;
}) {
  const l = layout ?? {};
  const current = l.animate ?? "default";
  const playing = (l.animate && l.animate !== "none") || (!l.animate && siteAnimate) || l.stagger;
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="text-xs font-medium text-foreground">As it scrolls into view</span>
          <button type="button" className={smallBtn} disabled={!playing} onClick={onPlay}>
            <Play className="h-3 w-3" /> Play
          </button>
        </div>
        <div className="flex flex-wrap gap-1">
          <button type="button" className={cn(smallBtn, current === "default" && on)} aria-pressed={current === "default"} onClick={() => onChange({ animate: undefined })}>
            Site default{siteAnimate ? ` (${BLOCK_ANIMATION_LABELS[siteAnimate]})` : " (none)"}
          </button>
          <button type="button" className={cn(smallBtn, current === "none" && on)} aria-pressed={current === "none"} onClick={() => onChange({ animate: "none" })}>
            None
          </button>
          {BLOCK_ANIMATIONS.map((a) => (
            <button key={a} type="button" className={cn(smallBtn, current === a && on)} aria-pressed={current === a} onClick={() => onChange({ animate: a })}>
              {BLOCK_ANIMATION_LABELS[a]}
            </button>
          ))}
        </div>
      </div>
      <div>
        <span className={labelCls}>Shadows</span>
        <div className="flex gap-1">
          {(
            [
              [undefined, "None"],
              ["soft", "Soft"],
              ["strong", "Strong"],
            ] as const
          ).map(([v, label]) => (
            <button key={label} type="button" className={cn(smallBtn, l.shadow === v && on)} aria-pressed={l.shadow === v} onClick={() => onChange({ shadow: v })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {TILT_TYPES.has(type) ? (
        <label className="flex items-center justify-between text-sm">
          <span>Cards and photos tilt in 3D under the pointer</span>
          <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={Boolean(l.tilt)} onChange={(e) => onChange({ tilt: e.target.checked || undefined })} />
        </label>
      ) : null}
      {STAGGER_TYPES.has(type) ? (
        <label className="flex items-center justify-between text-sm">
          <span>Cards and photos come in one by one</span>
          <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={Boolean(l.stagger)} onChange={(e) => onChange({ stagger: e.target.checked || undefined })} />
        </label>
      ) : null}
      {type === "gallery" || type === "image_text" ? (
        <label className="flex items-center justify-between text-sm">
          <span>Zoom photos under the pointer</span>
          <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={Boolean(l.hoverZoom)} onChange={(e) => onChange({ hoverZoom: e.target.checked || undefined })} />
        </label>
      ) : null}
      {l.bgImage && !l.art ? (
        <div>
          <span className={labelCls}>Background photo effect</span>
          <div className="flex flex-wrap gap-1">
            <button type="button" className={cn(smallBtn, !l.photoFx && on)} aria-pressed={!l.photoFx} onClick={() => onChange({ photoFx: undefined })}>
              None
            </button>
            {PHOTO_FX.map((fx) => (
              <button key={fx} type="button" className={cn(smallBtn, l.photoFx === fx && on)} aria-pressed={l.photoFx === fx} onClick={() => onChange({ photoFx: fx })}>
                {PHOTO_FX_LABELS[fx]}
              </button>
            ))}
          </div>
          {l.photoFx && GL_PHOTO_FX.has(l.photoFx) ? (
            <p className="mt-1 text-[11px] text-muted-foreground">Drawn with WebGL on devices that can handle it; everyone else sees the photo as it is. Works with photos you upload or pick here.</p>
          ) : null}
        </div>
      ) : null}
      {l.bgImage ? (
        <label className="flex items-center justify-between text-sm">
          <span>Background photo stays put as you scroll (parallax)</span>
          <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={Boolean(l.parallax)} onChange={(e) => onChange({ parallax: e.target.checked || undefined })} />
        </label>
      ) : null}
    </div>
  );
}
