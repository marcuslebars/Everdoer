import { ART_3D, ART_KINDS, ART_LABELS, type ArtKind, type BlockArt, type BlockLayout } from "@/lib/site-blocks";
import { cn } from "@/lib/utils";

const labelCls = "block text-xs font-medium text-foreground mb-1";
const smallBtn = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";
const on = "bg-primary text-primary-foreground border-primary";

/** Colours to start from when the owner picks their own (base, then the shapes). */
const PRESETS: Array<{ label: string; colors: string[] }> = [
  { label: "Night", colors: ["#0f172a", "#38bdf8", "#a78bfa"] },
  { label: "Sunset", colors: ["#7c2d12", "#fb923c", "#f472b6"] },
  { label: "Forest", colors: ["#14532d", "#4ade80", "#a3e635"] },
  { label: "Ocean", colors: ["#0c4a6e", "#22d3ee", "#e0f2fe"] },
  { label: "Cream", colors: ["#fef3c7", "#f97316", "#fde68a"] },
  { label: "Mono", colors: ["#111827", "#9ca3af", "#f9fafb"] },
];

/** A still picture of each kind of art, for the picker (the real thing moves on the page). */
function swatch(kind: ArtKind, c: string[]): React.CSSProperties {
  const [a, b, d] = [c[0] ?? "hsl(var(--primary))", c[1] ?? "#f59e0b", c[2] ?? "#93c5fd"];
  switch (kind) {
    case "gradient":
      return { background: `linear-gradient(120deg, ${a}, ${d}, ${b})` };
    case "blobs":
      return { background: `radial-gradient(circle at 25% 30%, ${b} 0 28%, transparent 46%), radial-gradient(circle at 78% 70%, ${d} 0 26%, transparent 44%), ${a}` };
    case "aurora":
      return { background: `conic-gradient(from 30deg at 45% 55%, ${a}, ${b}, ${a} 35%, ${d}, ${a} 70%)` };
    case "waves":
      return { background: `radial-gradient(120% 60% at 30% 120%, ${b} 0 55%, transparent 56%), radial-gradient(120% 60% at 80% 130%, ${d} 0 55%, transparent 56%), ${a}` };
    case "particles":
      return { background: `radial-gradient(${b} 1.5px, transparent 2px) 0 0/14px 11px, ${a}` };
    case "bubbles":
      return { background: `radial-gradient(circle at 30% 60%, transparent 5px, ${b} 6px, transparent 7px), radial-gradient(circle at 70% 35%, transparent 3px, ${b} 4px, transparent 5px), ${a}` };
    case "dots":
      return { background: `radial-gradient(${b} 1.2px, transparent 1.6px) 0 0/8px 8px, ${a}` };
    case "lines":
      return { background: `repeating-linear-gradient(45deg, ${b} 0 1px, transparent 1px 7px), ${a}` };
    case "grain":
      return { background: `radial-gradient(120% 120% at 20% 10%, ${d}, ${a} 65%)` };
    case "shapes3d":
      return { background: `conic-gradient(from 200deg at 30% 40%, ${b} 0 12%, transparent 12% 100%), radial-gradient(circle at 70% 60%, ${d} 0 16%, transparent 17%), linear-gradient(135deg, transparent 40%, ${b} 40% 48%, transparent 48%), ${a}` };
    case "wavegrid3d":
      return { background: `radial-gradient(${b} 1px, transparent 1.4px) 0 0/6px 5px, linear-gradient(180deg, ${a} 35%, transparent 36%), ${a}` };
    case "galaxy3d":
      return { background: `radial-gradient(ellipse 50% 22% at 50% 55%, ${b}, transparent 70%), radial-gradient(${d} .8px, transparent 1.2px) 0 0/7px 9px, ${a}` };
    case "globe3d":
      return { background: `radial-gradient(circle at 50% 50%, transparent 0 34%, ${b} 35% 37%, transparent 38%), radial-gradient(${b} .9px, transparent 1.3px) 0 0/5px 5px, ${a}` };
    case "blob3d":
      return { background: `radial-gradient(circle at 45% 40%, ${d}, ${b} 30%, transparent 46%), ${a}` };
  }
}

const KINDS_2D = ART_KINDS.filter((k) => !ART_3D.has(k));
const KINDS_3D = ART_KINDS.filter((k) => ART_3D.has(k));

function KindButton({ kind, selected, colors, onPick }: { kind: ArtKind; selected: boolean; colors: string[]; onPick: () => void }) {
  return (
    <button
      type="button"
      title={ART_LABELS[kind]}
      aria-label={ART_LABELS[kind]}
      aria-pressed={selected}
      className={cn("h-12 rounded-md border border-border", selected && "border-primary ring-2 ring-primary/40")}
      style={swatch(kind, colors)}
      onClick={onPick}
    />
  );
}

/**
 * Animated background art for a block (docs/site-builder.md → "Background art"): the kind, its
 * colours (the site's, a preset, or picked) and speed. It takes the place of a background photo;
 * visitors get a pause button, and those who ask for less motion see it still.
 */
export function ArtEditor({ layout, onChange }: { layout: BlockLayout | undefined; onChange: (patch: Partial<BlockLayout>, typing?: boolean) => void }) {
  const art = layout?.art;
  const colors = art?.colors ?? [];
  const set = (patch: Partial<BlockArt> | null, typing?: boolean) => {
    if (patch === null) return onChange({ art: undefined });
    const next: BlockArt = { kind: art?.kind ?? "gradient", ...art, ...patch };
    if (!next.colors?.length) delete next.colors;
    if (!next.speed) delete next.speed;
    onChange({ art: next }, typing);
  };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="Background art">
        <button type="button" className={cn("flex h-12 items-center justify-center rounded-md border border-border text-[11px] font-medium hover:bg-secondary", !art && "border-primary ring-2 ring-primary/30")} aria-pressed={!art} onClick={() => set(null)}>
          None
        </button>
        {KINDS_2D.map((kind) => (
          <KindButton key={kind} kind={kind} selected={art?.kind === kind} colors={colors} onPick={() => set({ kind })} />
        ))}
      </div>
      <div>
        <span className={labelCls}>3D</span>
        <div className="grid grid-cols-5 gap-1.5" role="group" aria-label="3D background art">
          {KINDS_3D.map((kind) => (
            <KindButton key={kind} kind={kind} selected={art?.kind === kind} colors={colors} onPick={() => set({ kind })} />
          ))}
        </div>
      </div>
      {art ? (
        <>
          <p className="text-xs font-medium text-foreground">{ART_LABELS[art.kind]}</p>
          <div>
            <span className={labelCls}>Colours</span>
            <div className="flex flex-wrap gap-1">
              <button type="button" className={cn(smallBtn, !colors.length && on)} aria-pressed={!colors.length} onClick={() => set({ colors: undefined })}>
                Site colours
              </button>
              {PRESETS.map((p) => (
                <button key={p.label} type="button" className={cn(smallBtn, colors.join() === p.colors.join() && on)} aria-pressed={colors.join() === p.colors.join()} onClick={() => set({ colors: p.colors })}>
                  <span className="flex">
                    {p.colors.map((c) => (
                      <span key={c} className="h-3 w-2 first:rounded-l last:rounded-r" style={{ background: c }} />
                    ))}
                  </span>
                  {p.label}
                </button>
              ))}
            </div>
            {colors.length ? (
              <div className="mt-2 flex items-center gap-2">
                {["Base", "Shapes", "Accent"].map((label, i) => (
                  <label key={label} className="flex items-center gap-1 text-xs text-muted-foreground">
                    <input
                      type="color"
                      aria-label={`${label} colour`}
                      className="h-7 w-9 cursor-pointer rounded border border-border bg-transparent p-0.5"
                      value={colors[i] ?? colors[1] ?? colors[0]}
                      onChange={(e) => {
                        const next = [...colors];
                        while (next.length < i) next.push(next[next.length - 1]);
                        next[i] = e.target.value;
                        set({ colors: next }, true);
                      }}
                    />
                    {label}
                  </label>
                ))}
              </div>
            ) : null}
          </div>
          <div>
            <span className={labelCls}>Speed</span>
            <div className="flex gap-1">
              {(
                [
                  ["slow", "Slow"],
                  [undefined, "Normal"],
                  ["fast", "Fast"],
                ] as const
              ).map(([v, label]) => (
                <button key={label} type="button" className={cn(smallBtn, art.speed === v && on)} aria-pressed={art.speed === v} onClick={() => set({ speed: v })}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          {layout?.bgImage ? <p className="text-[11px] text-amber-700 dark:text-amber-300">The art shows in place of this block's background photo.</p> : null}
          {ART_3D.has(art.kind) ? (
            <p className="text-[11px] text-muted-foreground">3D moves on computers and phones that can handle it, and follows the pointer. Older or low-power devices, data savers and people who ask for less motion see a still version.</p>
          ) : (
            <p className="text-[11px] text-muted-foreground">Visitors get a small pause button, and people who ask for less motion see it still.</p>
          )}
        </>
      ) : null}
    </div>
  );
}
