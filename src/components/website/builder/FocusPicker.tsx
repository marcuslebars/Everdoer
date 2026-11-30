import type { ImageFocus } from "@/lib/site-blocks";
import { cn } from "@/lib/utils";

/**
 * Pick a photo's focal point (docs/site-builder.md → "Galleries and photos"): the whole photo is
 * shown and a click (or the arrow keys) puts the dot on the part to keep in view when the page
 * crops it. The middle is the default; "Middle" goes back to it.
 */
export function FocusPicker({ url, focus, onChange, className }: { url: string; focus: ImageFocus | undefined; onChange: (next: ImageFocus | undefined, typing?: boolean) => void; className?: string }) {
  const x = focus?.x ?? 50;
  const y = focus?.y ?? 50;
  const set = (nx: number, ny: number, typing = false) => {
    const fx = Math.min(100, Math.max(0, Math.round(nx)));
    const fy = Math.min(100, Math.max(0, Math.round(ny)));
    onChange(fx === 50 && fy === 50 ? undefined : { x: fx, y: fy }, typing);
  };
  return (
    <div className={cn("space-y-1", className)}>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Part of the photo to keep in view"
        aria-valuetext={`${x}% across, ${y}% down`}
        aria-valuenow={x}
        aria-valuemin={0}
        aria-valuemax={100}
        className="relative inline-block max-w-full cursor-crosshair overflow-hidden rounded-md align-top border border-border bg-secondary focus:outline-none focus:ring-2 focus:ring-primary/60"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          if (r.width && r.height) set(((e.clientX - r.left) / r.width) * 100, ((e.clientY - r.top) / r.height) * 100);
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 10 : 5;
          const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
          const m = moves[e.key];
          if (!m) return;
          e.preventDefault();
          set(x + m[0], y + m[1], true);
        }}
      >
        <img src={url} alt="" draggable={false} className="block h-auto max-h-48 w-auto max-w-full select-none" />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-primary/80 shadow-[0_0_0_1px_rgba(0,0,0,.4)]"
          style={{ left: `${x}%`, top: `${y}%` }}
        />
      </div>
      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span>Click the part to keep in view when it's cropped.</span>
        {focus ? (
          <button type="button" className="underline hover:text-foreground" onClick={() => onChange(undefined)}>
            Middle
          </button>
        ) : null}
      </div>
    </div>
  );
}
