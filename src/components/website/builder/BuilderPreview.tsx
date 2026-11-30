import { Loader2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { withPreviewScript } from "@/lib/site-builder";

export type PreviewDevice = "desktop" | "tablet" | "phone";
const WIDTH: Record<PreviewDevice, string> = { desktop: "100%", tablet: "820px", phone: "390px" };

/**
 * The page as visitors will see it, drawn from the unsaved blocks. It's a srcdoc iframe with
 * `sandbox="allow-scripts"` only (no same-origin), so the page (and any embed code in it) can't
 * reach the app; it talks to us with postMessage, which we accept only from this frame.
 */
export function BuilderPreview({
  html,
  loading,
  device,
  selectedId,
  onSelect,
  onText,
  onLayout,
  onTextStart,
  onTextDone,
  onKey,
  fill = false,
  playId = null,
  playTick = 0,
}: {
  /** Play this block's scroll-in animation once (bump playTick to replay; also after a redraw). */
  playId?: string | null;
  playTick?: number;
  /** A block's handles were dragged on the page (height or width). */
  onLayout?: (id: string, patch: { minHeight?: number; width?: string }) => void;
  /** Typing on the page: a spot was opened, text changed (target, new text), the spot was left. */
  onText?: (target: string, value: string) => void;
  onTextStart?: () => void;
  onTextDone?: () => void;
  /** A builder shortcut pressed while the page has focus (not while typing on it). */
  onKey?: (key: { key: string; meta: boolean; shift: boolean; alt: boolean }) => void;
  /** Phone layout: the page fills the space, no frame around it. */
  fill?: boolean;
  html: string | null;
  loading: boolean;
  device: PreviewDevice;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const scrollY = useRef(0);
  const selectedRef = useRef(selectedId);
  const playRef = useRef<{ id: string | null; pending: boolean }>({ id: null, pending: false });
  const [ready, setReady] = useState(false);
  selectedRef.current = selectedId;

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const d = e.data as { evd?: number; type?: string; id?: string | null; y?: number; target?: string; value?: string; patch?: Record<string, unknown>; key?: string; meta?: boolean; shift?: boolean; alt?: boolean };
      if (!d || d.evd !== 1) return;
      if (d.type === "ready") {
        setReady(true);
        // Same place as before the redraw, and the selection still marked.
        frame.current.contentWindow?.postMessage({ evd: 1, type: "scroll", y: scrollY.current }, "*");
        frame.current.contentWindow?.postMessage({ evd: 1, type: "select", id: selectedRef.current, scroll: false }, "*");
        if (playRef.current.id && playRef.current.pending) {
          playRef.current.pending = false;
          frame.current.contentWindow?.postMessage({ evd: 1, type: "play", id: playRef.current.id }, "*");
        }
      } else if (d.type === "scroll" && typeof d.y === "number") {
        scrollY.current = d.y;
      } else if (d.type === "select") {
        onSelect(typeof d.id === "string" ? d.id : null);
      } else if (d.type === "text" && typeof d.target === "string" && typeof d.value === "string" && d.target.length <= 120 && d.value.length <= 20_000) {
        onText?.(d.target, d.value);
      } else if (d.type === "layout" && typeof d.id === "string" && d.patch && typeof d.patch === "object") {
        const patch: { minHeight?: number; width?: string } = {};
        if (typeof d.patch.minHeight === "number" && Number.isFinite(d.patch.minHeight)) patch.minHeight = Math.max(0, Math.min(1200, Math.round(d.patch.minHeight)));
        if (typeof d.patch.width === "string" && ["narrow", "normal", "wide", "full"].includes(d.patch.width)) patch.width = d.patch.width;
        if (Object.keys(patch).length) onLayout?.(d.id, patch);
      } else if (d.type === "textstart") {
        onTextStart?.();
      } else if (d.type === "textdone") {
        onTextDone?.();
      } else if (d.type === "key" && typeof d.key === "string" && d.key.length <= 20) {
        onKey?.({ key: d.key, meta: d.meta === true, shift: d.shift === true, alt: d.alt === true });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onSelect, onText, onLayout, onTextStart, onTextDone, onKey]);

  useEffect(() => {
    if (!ready) return;
    frame.current?.contentWindow?.postMessage({ evd: 1, type: "select", id: selectedId, scroll: true }, "*");
  }, [selectedId, ready]);

  useEffect(() => setReady(false), [html]);

  // A play request: now if the page is ready, else as soon as the (redrawn) page says it is.
  useEffect(() => {
    if (!playTick || !playId) return;
    playRef.current = { id: playId, pending: true };
    if (ready && frame.current?.contentWindow) {
      const t = setTimeout(() => {
        if (!playRef.current.pending) return;
        playRef.current.pending = false;
        frame.current?.contentWindow?.postMessage({ evd: 1, type: "play", id: playId }, "*");
      }, 500);
      return () => clearTimeout(t);
    }
  }, [playTick, playId, ready]);

  return (
    <div className={fill ? "relative h-full overflow-hidden" : "relative flex h-full justify-center overflow-hidden bg-muted/40 p-3"}>
      {html ? (
        <iframe
          ref={frame}
          title="Page preview"
          sandbox="allow-scripts"
          srcDoc={withPreviewScript(html)}
          className={fill ? "block h-full w-full bg-white" : "h-full rounded-lg border border-border bg-white shadow-sm transition-[width] duration-200"}
          style={fill ? undefined : { width: WIDTH[device], maxWidth: "100%" }}
        />
      ) : null}
      {loading ? (
        <div className="absolute right-5 top-5 inline-flex items-center gap-1.5 rounded-full bg-background/90 px-2.5 py-1 text-xs text-muted-foreground shadow">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Updating…
        </div>
      ) : null}
    </div>
  );
}
