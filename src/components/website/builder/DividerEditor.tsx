import { FlipHorizontal } from "lucide-react";

import { DIVIDER_HEIGHT, DIVIDER_LABELS, DIVIDER_PATHS, DIVIDER_SHAPES, type BlockDivider, type BlockLayout, type DividerShape } from "@/lib/site-blocks";
import { cn } from "@/lib/utils";

const smallBtn = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";
const on = "bg-primary text-primary-foreground border-primary";

const REPEATING = new Set<DividerShape>(["zigzag", "scallop", "cloud"]);

/** A little picture of a shape, as the edge of a block (filled part = the block). */
export function DividerIcon({ shape, top = false, flip = false }: { shape: DividerShape; top?: boolean; flip?: boolean }) {
  const t = [flip ? "translate(1200 0) scale(-1 1)" : "", top ? "translate(0 100) scale(1 -1)" : ""].filter(Boolean).join(" ");
  return (
    // Repeating shapes are shown zoomed in (a third of the width) so their teeth read at this size.
    <svg viewBox={REPEATING.has(shape) ? "400 0 400 100" : "0 0 1200 100"} preserveAspectRatio="none" className="h-4 w-full" aria-hidden="true">
      <g transform={t || undefined} fill="currentColor">
        {DIVIDER_PATHS[shape].map((p, i) => (
          <path key={i} d={p.d} fillOpacity={p.opacity} />
        ))}
      </g>
    </svg>
  );
}

function EdgeEditor({ label, top, value, onChange }: { label: string; top: boolean; value: BlockDivider | undefined; onChange: (v: BlockDivider | undefined) => void }) {
  const [min, max] = DIVIDER_HEIGHT;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-foreground">{label}</span>
        {value ? (
          <button type="button" className={cn(smallBtn, value.flip && on)} aria-pressed={Boolean(value.flip)} onClick={() => onChange({ ...value, flip: value.flip ? undefined : true })}>
            <FlipHorizontal className="h-3 w-3" /> Flip
          </button>
        ) : null}
      </div>
      <div className="grid grid-cols-4 gap-1" role="group" aria-label={`${label} shape`}>
        <button type="button" className={cn(smallBtn, "justify-center", !value && on)} aria-pressed={!value} onClick={() => onChange(undefined)}>
          None
        </button>
        {DIVIDER_SHAPES.map((shape) => (
          <button
            key={shape}
            type="button"
            title={DIVIDER_LABELS[shape]}
            aria-label={DIVIDER_LABELS[shape]}
            aria-pressed={value?.shape === shape}
            className={cn("flex h-8 flex-col justify-center rounded-md border border-border px-1.5 text-primary hover:bg-secondary", value?.shape === shape && "border-primary bg-primary/10")}
            onClick={() => onChange({ shape, height: value?.height ?? 64, ...(value?.flip ? { flip: true } : {}) })}
          >
            <DividerIcon shape={shape} top={top} flip={value?.flip} />
          </button>
        ))}
      </div>
      {value ? (
        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">Height</span>
            <span className="text-muted-foreground">{value.height}px</span>
          </div>
          <input type="range" aria-label={`${label} height`} className="w-full accent-[hsl(var(--primary))]" min={min} max={max} step={4} value={value.height} onChange={(e) => onChange({ ...value, height: Number(e.target.value) })} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * A block's shaped edges (docs/site-builder.md → "Dividers"): wave, slant, zigzag… at the top
 * and/or bottom. The block's background is cut into the shape, over the block next to it, so
 * it shows best when the two have different backgrounds.
 */
export function DividerEditor({
  layout,
  onChange,
  edges = "both",
}: {
  layout: BlockLayout | undefined;
  onChange: (patch: Partial<BlockLayout>, typing?: boolean) => void;
  /** The top of the page has nothing above it: only its bottom edge. */
  edges?: "both" | "bottom";
}) {
  return (
    <div className="space-y-4">
      {edges === "both" ? <EdgeEditor label="Top edge" top value={layout?.dividerTop} onChange={(v) => onChange({ dividerTop: v })} /> : null}
      <EdgeEditor label="Bottom edge" top={false} value={layout?.dividerBottom} onChange={(v) => onChange({ dividerBottom: v })} />
      <p className="text-[11px] text-muted-foreground">The block's background is cut into the shape. A block with no colour of its own gets a light tint so the shape shows; pick a tone, colour, photo or background art for a different look.</p>
    </div>
  );
}
