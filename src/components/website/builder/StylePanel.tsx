import { useEffect } from "react";
import { X } from "lucide-react";

import { BLOCK_ANIMATION_LABELS, BLOCK_ANIMATIONS } from "@/lib/site-blocks";
import { FONT_PAIRS, fontsHref, SITE_DESIGN_LIMITS, type ButtonHover, type ButtonShape, type ButtonStyle, type HighlightStyle, type SiteDesign } from "@/lib/site-design";
import { SITE_COLOR_SWATCHES, SITE_THEME_OPTIONS, type SiteThemeChoice, type SiteThemeId } from "@/lib/site-style";
import { STYLE_PRESETS } from "@/lib/site-templates";
import { cn } from "@/lib/utils";

const labelCls = "block text-xs font-medium text-foreground mb-1.5";
const smallBtn = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";
const on = "bg-primary text-primary-foreground border-primary";

/** Loads every pairing's fonts once, so the cards show each in its own face. */
function useFontCards() {
  useEffect(() => {
    const href = fontsHref(FONT_PAIRS);
    if (!href || document.querySelector(`link[data-builder-fonts]`)) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.setAttribute("data-builder-fonts", "");
    document.head.appendChild(link);
  }, []);
}

function ColorRow({ label, value, swatches, onChange, resetLabel = "Look's own" }: { label: string; value: string | null | undefined; swatches: readonly string[]; onChange: (v: string | undefined, typing?: boolean) => void; resetLabel?: string }) {
  return (
    <div>
      <span className={labelCls}>{label}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={cn("inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[11px] text-muted-foreground", !value && "ring-2 ring-primary")} onClick={() => onChange(undefined)}>
          <X className="h-3 w-3" /> {resetLabel}
        </button>
        {swatches.map((c) => (
          <button key={c} type="button" className={cn("h-7 w-7 rounded-md border border-border", value === c && "ring-2 ring-primary")} style={{ background: c }} aria-label={`${label} ${c}`} onClick={() => onChange(c)} />
        ))}
        <label className="relative h-7 w-7 cursor-pointer overflow-hidden rounded-md border border-border" title="Pick any colour" style={{ background: "conic-gradient(red, yellow, lime, cyan, blue, magenta, red)" }}>
          <input type="color" aria-label={`Pick any ${label.toLowerCase()}`} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" value={value ?? "#ffffff"} onChange={(e) => onChange(e.target.value.toLowerCase(), true)} />
        </label>
      </div>
    </div>
  );
}

function Range({ label, value, fallback, min, max, unit, onChange, onReset }: { label: string; value: number | undefined; fallback: number; min: number; max: number; unit: string; onChange: (v: number) => void; onReset: () => void }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-xs font-medium text-foreground">{label}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {value === undefined ? "Look's own" : `${value}${unit}`}
          {value !== undefined ? (
            <button type="button" className="underline hover:text-foreground" onClick={onReset}>
              Reset
            </button>
          ) : null}
        </span>
      </div>
      <input type="range" aria-label={label} className="w-full accent-[hsl(var(--primary))]" min={min} max={max} value={value ?? fallback} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

/**
 * The whole site's look: the look itself, main and button colours, fonts, sizes, page colours,
 * button shape and corners (docs/site-builder.md → "Fonts and site style"). Applies to every page.
 */
export function StylePanel({
  theme,
  autoTheme,
  color,
  design,
  onChange,
  onClose,
}: {
  theme: SiteThemeChoice;
  autoTheme: SiteThemeId;
  color: string | null;
  design: SiteDesign | null;
  onChange: (patch: { theme?: SiteThemeChoice; color?: string | null; design?: SiteDesign | null }, typing?: boolean) => void;
  onClose: () => void;
}) {
  useFontCards();
  const d = design ?? {};
  const setDesign = (patch: Partial<SiteDesign>, typing = false) => {
    const next: Record<string, unknown> = { ...d, ...patch };
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    onChange({ design: Object.keys(next).length ? (next as SiteDesign) : null }, typing);
  };
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Whole site</p>
          <h3 className="truncate text-sm font-semibold text-foreground">Style</h3>
        </div>
        <button type="button" className="rounded p-1 text-muted-foreground hover:bg-secondary" onClick={onClose} aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <div>
          <span className={labelCls}>Ready-made styles</span>
          <div className="grid grid-cols-2 gap-1.5">
            {STYLE_PRESETS.map((p) => {
              const pair = FONT_PAIRS.find((f) => f.id === p.design.fonts);
              const active = theme === p.theme && color === p.color && d.fonts === p.design.fonts && d.accent === p.design.accent;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={active}
                  aria-label={`Style: ${p.label}`}
                  className={cn("rounded-md border px-2.5 py-2 text-left", active ? "border-primary ring-1 ring-primary" : "border-border hover:border-foreground/30")}
                  onClick={() => onChange({ theme: p.theme, color: p.color, design: { ...p.design } })}
                >
                  <span className="mb-1 flex gap-1" aria-hidden="true">
                    <span className="h-3 w-6 rounded-sm" style={{ background: p.color }} />
                    <span className="h-3 w-3 rounded-sm" style={{ background: p.design.accent }} />
                  </span>
                  <span className="block truncate text-sm leading-tight" style={{ fontFamily: pair?.heading, fontWeight: 600, textTransform: p.design.headingCase === "upper" ? "uppercase" : undefined }}>
                    {p.label}
                  </span>
                  <span className="block truncate text-[11px] text-muted-foreground">{p.note}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-1 text-[11px] leading-tight text-muted-foreground">Sets the look, colours, fonts, buttons and motion together. Undo puts yours back.</p>
        </div>

        <div>
          <span className={labelCls}>Look</span>
          <div className="grid grid-cols-2 gap-1.5">
            {SITE_THEME_OPTIONS.map((o) => (
              <button key={o.id} type="button" className={cn("rounded-md border px-2.5 py-2 text-left", theme === o.id ? "border-primary ring-1 ring-primary" : "border-border hover:border-foreground/30")} aria-pressed={theme === o.id} onClick={() => onChange({ theme: o.id })}>
                <span className="block text-sm font-medium">{o.id === "auto" ? `${o.label} (${SITE_THEME_OPTIONS.find((x) => x.id === autoTheme)?.label})` : o.label}</span>
                <span className="block text-[11px] leading-tight text-muted-foreground">{o.description}</span>
              </button>
            ))}
          </div>
        </div>

        <ColorRow label="Main colour" value={color} swatches={SITE_COLOR_SWATCHES} resetLabel="Brand colour" onChange={(v, typing) => onChange({ color: v ?? null }, typing)} />
        <ColorRow label="Button colour" value={d.accent} swatches={["#e07a1f", "#f59e0b", "#16a34a", "#2563eb", "#dc2626", "#111827"]} resetLabel="Brand colour" onChange={(v, typing) => setDesign({ accent: v }, typing)} />

        <div>
          <span className={labelCls}>Fonts</span>
          <div className="grid grid-cols-2 gap-1.5">
            <button type="button" className={cn("rounded-md border px-2.5 py-2 text-left", !d.fonts ? "border-primary ring-1 ring-primary" : "border-border hover:border-foreground/30")} aria-pressed={!d.fonts} onClick={() => setDesign({ fonts: undefined })}>
              <span className="block text-sm font-medium">The look's own</span>
              <span className="block text-[11px] text-muted-foreground">Comes with the look</span>
            </button>
            {FONT_PAIRS.map((f) => (
              <button key={f.id} type="button" className={cn("rounded-md border px-2.5 py-2 text-left", d.fonts === f.id ? "border-primary ring-1 ring-primary" : "border-border hover:border-foreground/30")} aria-pressed={d.fonts === f.id} aria-label={`Fonts: ${f.label}`} onClick={() => setDesign({ fonts: f.id })}>
                <span className="block truncate text-base leading-tight" style={{ fontFamily: f.heading, fontWeight: 600 }}>
                  {f.label.split(" + ")[0]}
                </span>
                <span className="block truncate text-[11px] text-muted-foreground" style={{ fontFamily: f.body }}>
                  {f.note}
                </span>
              </button>
            ))}
          </div>
        </div>

        <Range label="Heading size" value={d.headingScale} fallback={100} min={SITE_DESIGN_LIMITS.headingScale[0]} max={SITE_DESIGN_LIMITS.headingScale[1]} unit="%" onChange={(v) => setDesign({ headingScale: v === 100 ? undefined : v }, true)} onReset={() => setDesign({ headingScale: undefined })} />
        <Range label="Text size" value={d.textSize} fallback={17} min={SITE_DESIGN_LIMITS.textSize[0]} max={SITE_DESIGN_LIMITS.textSize[1]} unit="px" onChange={(v) => setDesign({ textSize: v }, true)} onReset={() => setDesign({ textSize: undefined })} />

        <div>
          <span className={labelCls}>Headings</span>
          <div className="flex flex-wrap gap-1">
            {(
              [
                [400, "Regular"],
                [600, "Semi-bold"],
                [800, "Bold"],
              ] as const
            ).map(([w, label]) => (
              <button key={w} type="button" className={cn(smallBtn, d.headingWeight === w && on)} aria-pressed={d.headingWeight === w} onClick={() => setDesign({ headingWeight: d.headingWeight === w ? undefined : w })}>
                {label}
              </button>
            ))}
            <span className="mx-1 w-px self-stretch bg-border" />
            {(
              [
                ["normal", "Aa"],
                ["upper", "AA"],
              ] as const
            ).map(([c, label]) => (
              <button key={c} type="button" className={cn(smallBtn, d.headingCase === c && on)} aria-pressed={d.headingCase === c} aria-label={c === "upper" ? "All capitals" : "Normal capitals"} onClick={() => setDesign({ headingCase: d.headingCase === c ? undefined : c })}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className={labelCls}>Buttons</span>
          <div className="flex gap-1">
            {(
              [
                ["square", "Square", "rounded-[2px]"],
                ["rounded", "Rounded", "rounded-md"],
                ["pill", "Pill", "rounded-full"],
              ] as Array<[ButtonShape, string, string]>
            ).map(([shape, label, cls]) => (
              <button key={shape} type="button" className={cn("border px-3 py-1 text-xs font-medium", cls, d.buttons === shape ? on : "border-border hover:bg-secondary")} aria-pressed={d.buttons === shape} onClick={() => setDesign({ buttons: d.buttons === shape ? undefined : shape })}>
                {label}
              </button>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
            {(
              [
                [undefined, "Solid"],
                ["outline", "Outline"],
                ["soft", "Soft"],
                ["shadow", "Shadow"],
                ["gradient", "Gradient"],
              ] as Array<[ButtonStyle | undefined, string]>
            ).map(([v, label]) => (
              <button key={label} type="button" className={cn(smallBtn, d.buttonStyle === v && on)} aria-pressed={d.buttonStyle === v} onClick={() => setDesign({ buttonStyle: v })}>
                {label}
              </button>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1">
            <span className="mr-1 text-xs text-muted-foreground">Under the pointer</span>
            {(
              [
                [undefined, "Brighten"],
                ["lift", "Lift"],
                ["grow", "Grow"],
                ["glow", "Glow"],
                ["shine", "Shine"],
              ] as Array<[ButtonHover | undefined, string]>
            ).map(([v, label]) => (
              <button key={label} type="button" className={cn(smallBtn, d.buttonHover === v && on)} aria-pressed={d.buttonHover === v} onClick={() => setDesign({ buttonHover: v })}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className={labelCls}>Highlighted words</span>
          <div className="flex flex-wrap gap-1">
            {(
              [
                [undefined, "Marker"],
                ["underline", "Underline"],
                ["box", "Box"],
                ["color", "Colour"],
              ] as Array<[HighlightStyle | undefined, string]>
            ).map(([v, label]) => (
              <button key={label} type="button" className={cn(smallBtn, d.highlight === v && on)} aria-pressed={d.highlight === v} onClick={() => setDesign({ highlight: v })}>
                {label}
              </button>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Put two equals signs on each side of words in a headline, heading or paragraph to highlight them: <code className="rounded bg-secondary px-1">==Free estimates==</code>. They draw in as the block scrolls into view when it animates.
          </p>
        </div>
        <Range label="Corners on cards and photos" value={d.radius} fallback={10} min={SITE_DESIGN_LIMITS.radius[0]} max={SITE_DESIGN_LIMITS.radius[1]} unit="px" onChange={(v) => setDesign({ radius: v }, true)} onReset={() => setDesign({ radius: undefined })} />

        <div>
          <span className={labelCls}>Animate blocks as they scroll into view</span>
          <div className="flex flex-wrap gap-1">
            <button type="button" className={cn(smallBtn, !d.animate && on)} aria-pressed={!d.animate} onClick={() => setDesign({ animate: undefined })}>
              Off
            </button>
            {BLOCK_ANIMATIONS.map((a) => (
              <button key={a} type="button" className={cn(smallBtn, d.animate === a && on)} aria-pressed={d.animate === a} onClick={() => setDesign({ animate: a })}>
                {BLOCK_ANIMATION_LABELS[a]}
              </button>
            ))}
          </div>
          <div className="mt-2 flex items-center gap-1">
            <span className="mr-1 text-xs text-muted-foreground">Speed</span>
            {(
              [
                ["slow", "Slow"],
                [undefined, "Normal"],
                ["fast", "Fast"],
              ] as const
            ).map(([v, label]) => (
              <button key={label} type="button" className={cn(smallBtn, d.animSpeed === v && on)} aria-pressed={d.animSpeed === v} onClick={() => setDesign({ animSpeed: v })}>
                {label}
              </button>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">Visitors who ask their phone or computer for less motion don't see animations.</p>
        </div>

        <ColorRow label="Page background" value={d.background} swatches={["#ffffff", "#faf7f2", "#f2f4f6", "#f1f5f0", "#111827", "#0b1220"]} onChange={(v, typing) => setDesign({ background: v }, typing)} />
        <ColorRow label="Text colour" value={d.text} swatches={["#15202a", "#1c1917", "#334155", "#f8fafc"]} onChange={(v, typing) => setDesign({ text: v }, typing)} />
        <p className="text-[11px] text-muted-foreground">These apply to every page of your site.</p>
      </div>
    </div>
  );
}
