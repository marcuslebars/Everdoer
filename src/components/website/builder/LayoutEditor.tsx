import { X } from "lucide-react";

import { BLOCK_LAYOUT_LIMITS, type BlockLayout, type SiteBlockType } from "@/lib/site-blocks";
import { cn } from "@/lib/utils";

import { ImagePicker } from "./ImagePicker";
import { FocusPicker } from "./FocusPicker";

const labelCls = "block text-xs font-medium text-foreground mb-1";
const smallBtn = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";
const on = "bg-primary text-primary-foreground border-primary";

const WIDTHS: Array<[NonNullable<BlockLayout["width"]>, string]> = [
  ["narrow", "Narrow"],
  ["normal", "Normal"],
  ["wide", "Wide"],
  ["full", "Full"],
];

/** Background colours to start from (any colour can be picked too). */
const SWATCHES = ["#ffffff", "#f5f5f4", "#f1f5f9", "#fef3c7", "#e0f2fe", "#1f2937", "#0f172a", "#000000"];

function Range({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  autoLabel,
  onChange,
  onReset,
}: {
  label: string;
  value: number | undefined;
  min: number;
  max: number;
  step?: number;
  unit: string;
  /** Shown when there's no value (the look's default). */
  autoLabel?: string;
  onChange: (v: number) => void;
  onReset?: () => void;
}) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-xs font-medium text-foreground">{label}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {value === undefined ? (autoLabel ?? "Auto") : `${value}${unit}`}
          {value !== undefined && onReset ? (
            <button type="button" className="rounded px-1 underline hover:text-foreground" onClick={onReset}>
              Reset
            </button>
          ) : null}
        </span>
      </div>
      <input type="range" aria-label={label} className="w-full accent-[hsl(var(--primary))]" min={min} max={max} step={step} value={value ?? min} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

/**
 * Width, alignment, spacing, height, background (colour or photo), text colour, columns and
 * image share for one block (docs/site-builder.md → "Sizing and layout"). `patch` merges into
 * the layout; undefined removes a field (back to the look's default).
 */
export function LayoutEditor({
  type,
  layout,
  onChange,
  uploadImage,
  photos,
}: {
  type: SiteBlockType;
  layout: BlockLayout | undefined;
  onChange: (patch: Partial<BlockLayout>, typing?: boolean) => void;
  uploadImage: (file: File) => Promise<string>;
  photos: string[];
}) {
  const l = layout ?? {};
  const width = l.width ?? "normal";
  return (
    <div className="space-y-4">
      <div>
        <span className={labelCls}>Width</span>
        <div className="flex gap-1">
          {WIDTHS.map(([w, label]) => (
            <button key={w} type="button" className={cn(smallBtn, width === w && on)} aria-pressed={width === w} onClick={() => onChange({ width: w === "normal" ? undefined : w })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div>
        <span className={labelCls}>Show on</span>
        <div className="flex flex-wrap gap-1">
          {(
            [
              [undefined, "Phones and computers"],
              ["phone", "Computers only"],
              ["computer", "Phones only"],
            ] as const
          ).map(([v, label]) => (
            <button key={label} type="button" className={cn(smallBtn, l.hideOn === v && on)} aria-pressed={l.hideOn === v} onClick={() => onChange({ hideOn: v })}>
              {label}
            </button>
          ))}
        </div>
        {l.hideOn ? <p className="mt-1 text-[11px] text-muted-foreground">It shows faded here when the preview is on a {l.hideOn === "phone" ? "phone" : "computer"}, so you can still pick it.</p> : null}
      </div>
      <div>
        <span className={labelCls}>Align</span>
        <div className="flex gap-1">
          {(["left", "center"] as const).map((a) => (
            <button key={a} type="button" className={cn(smallBtn, (l.align ?? "left") === a && on)} aria-pressed={(l.align ?? "left") === a} onClick={() => onChange({ align: a === "left" ? undefined : a })}>
              {a === "left" ? "Left" : "Centre"}
            </button>
          ))}
        </div>
      </div>
      <Range label="Space above and below" value={l.space} min={BLOCK_LAYOUT_LIMITS.space[0]} max={BLOCK_LAYOUT_LIMITS.space[1]} step={4} unit="px" onChange={(v) => onChange({ space: v }, true)} onReset={() => onChange({ space: undefined })} />
      <Range
        label="Height"
        value={l.minHeight}
        min={0}
        max={BLOCK_LAYOUT_LIMITS.minHeight[1]}
        step={10}
        unit="px"
        autoLabel="Fits the content"
        onChange={(v) => onChange({ minHeight: v || undefined }, true)}
        onReset={() => onChange({ minHeight: undefined })}
      />
      <p className="-mt-2 text-[11px] text-muted-foreground">Tip: drag the handle at the bottom of the block on the page, or its sides for the width.</p>

      {type === "gallery" || type === "testimonials" || type === "stats" || type === "pricing" || type === "team" || type === "features" ? (
        <div>
          <span className={labelCls}>Columns</span>
          <div className="flex gap-1">
            {(type === "gallery" ? [2, 3, 4, 5, 6] : type === "testimonials" ? [1, 2, 3] : [2, 3, 4]).map((n) => (
              <button key={n} type="button" className={cn(smallBtn, l.columns === n && on)} aria-pressed={l.columns === n} onClick={() => onChange({ columns: l.columns === n ? undefined : n })}>
                {n}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {type === "image_text" || type === "contact" ? (
        <Range
          label={type === "contact" ? "Map width" : "Image width"}
          value={l.split}
          min={BLOCK_LAYOUT_LIMITS.split[0]}
          max={BLOCK_LAYOUT_LIMITS.split[1]}
          unit="%"
          autoLabel="Half"
          onChange={(v) => onChange({ split: v }, true)}
          onReset={() => onChange({ split: undefined })}
        />
      ) : null}

      <div className="space-y-2">
        <span className={labelCls}>Background colour</span>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={cn("h-7 w-7 rounded-md border border-border text-muted-foreground", !l.bgColor && "ring-2 ring-primary")} aria-label="No background colour" onClick={() => onChange({ bgColor: undefined })}>
            <X className="mx-auto h-3.5 w-3.5" />
          </button>
          {SWATCHES.map((c) => (
            <button key={c} type="button" className={cn("h-7 w-7 rounded-md border border-border", l.bgColor === c && "ring-2 ring-primary")} style={{ background: c }} aria-label={`Background ${c}`} onClick={() => onChange({ bgColor: c })} />
          ))}
          <label className="relative h-7 w-7 cursor-pointer overflow-hidden rounded-md border border-border" title="Pick any colour" style={{ background: "conic-gradient(red, yellow, lime, cyan, blue, magenta, red)" }}>
            <input type="color" aria-label="Pick any background colour" className="absolute inset-0 h-full w-full cursor-pointer opacity-0" value={l.bgColor ?? "#ffffff"} onChange={(e) => onChange({ bgColor: e.target.value.toLowerCase() }, true)} />
          </label>
        </div>
      </div>

      <div className="space-y-2">
        <span className={labelCls}>Background photo</span>
        {l.bgImage ? (
          <div className="space-y-2">
            <FocusPicker url={l.bgImage} focus={l.bgFocus} onChange={(f, typing) => onChange({ bgFocus: f }, typing)} />
            <button type="button" className={smallBtn} onClick={() => onChange({ bgImage: undefined, bgDim: undefined, bgFocus: undefined })}>
              <X className="h-3 w-3" /> Remove
            </button>
            <Range label="Darken the photo" value={l.bgDim ?? 40} min={BLOCK_LAYOUT_LIMITS.bgDim[0]} max={BLOCK_LAYOUT_LIMITS.bgDim[1]} unit="%" onChange={(v) => onChange({ bgDim: v }, true)} />
          </div>
        ) : (
          <ImagePicker label="Add a background photo" uploadImage={uploadImage} photos={photos} onPick={(img) => onChange({ bgImage: img.url, bgDim: 40 })} />
        )}
      </div>

      {l.bgColor || l.bgImage ? (
        <div>
          <span className={labelCls}>Text colour</span>
          <div className="flex gap-1">
            {(["auto", "light", "dark"] as const).map((k) => (
              <button key={k} type="button" className={cn(smallBtn, (l.ink ?? "auto") === k && on)} aria-pressed={(l.ink ?? "auto") === k} onClick={() => onChange({ ink: k === "auto" ? undefined : k })}>
                {k === "auto" ? "Auto" : k === "light" ? "Light" : "Dark"}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
