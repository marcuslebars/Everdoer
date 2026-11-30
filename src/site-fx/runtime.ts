/**
 * Shared plumbing for the site effects bundle (docs/site-builder.md → "3D and WebGL effects"):
 * one WebGL renderer per effect, sized to its layer, paused when its block is paused, off screen
 * or in a hidden tab, and removed (leaving the still fallback) if anything goes wrong.
 */
import { Color, SRGBColorSpace, Vector3, WebGLRenderer } from "three";

export interface FxContext {
  /** The layer the canvas fills (.blk-art or .blk-bg). */
  layer: HTMLElement;
  /** The block (<section>) it belongs to. */
  section: HTMLElement;
  renderer: WebGLRenderer;
  width: number;
  height: number;
  /** Narrow screens draw fewer things. */
  small: boolean;
  /** Pointer over the block, -1..1 from the centre (eased); 0,0 when it's elsewhere. */
  pointer: { x: number; y: number };
  /** Speed multiplier from the block's art settings (slow > 1, fast < 1). */
  slowness: number;
  colors: [Color, Color, Color];
}

export interface FxInstance {
  /** Draw one frame at time t (seconds since start). */
  frame(t: number, dt: number): void;
  resize(width: number, height: number): void;
}

export type FxFactory = (ctx: FxContext) => FxInstance | Promise<FxInstance | null> | null;

let probe: HTMLElement | null = null;

/** Any CSS colour (hex, rgb(), color-mix(…) after var substitution) as a three.js Color. */
export function cssColor(value: string, fallback: string): Color {
  const v = value.trim();
  if (!v) return new Color(fallback);
  if (/^#[0-9a-f]{3,8}$/i.test(v)) return new Color(v.slice(0, 7));
  if (!probe) {
    probe = document.createElement("i");
    probe.style.display = "none";
    document.body.appendChild(probe);
  }
  probe.style.color = "";
  probe.style.color = v;
  if (!probe.style.color) return new Color(fallback);
  const resolved = getComputedStyle(probe).color;
  const rgb = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(resolved);
  if (rgb) return new Color().setRGB(Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255, SRGBColorSpace);
  const cs2 = /color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/.exec(resolved);
  if (cs2) return new Color().setRGB(Number(cs2[1]), Number(cs2[2]), Number(cs2[3]), SRGBColorSpace);
  return new Color(fallback);
}

/** A colour's sRGB components, for our own shaders (which write colours out as they are). */
export function srgb(c: Color): Vector3 {
  const out = c.clone().convertLinearToSRGB();
  return new Vector3(out.r, out.g, out.b);
}

interface Section extends HTMLElement {
  _artRun?: () => void;
}

export function mountEffect(layer: HTMLElement, factory: FxFactory): void {
  // A block (<section>) or the hero (<header>).
  const section = layer.closest("section,header") as Section | null;
  if (!section || layer.dataset.fxMounted) return;
  layer.dataset.fxMounted = "1";
  const canvas = document.createElement("canvas");
  canvas.className = "fx-canvas";
  canvas.setAttribute("aria-hidden", "true");
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  } catch {
    return;
  }
  const small = window.innerWidth < 760;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2));
  renderer.setClearColor(0x000000, 0);
  const cs = getComputedStyle(layer);
  const ctx: FxContext = {
    layer,
    section,
    renderer,
    width: 1,
    height: 1,
    small,
    pointer: { x: 0, y: 0 },
    slowness: parseFloat(cs.getPropertyValue("--art-k")) || 1,
    colors: [cssColor(cs.getPropertyValue("--c1"), "#0f172a"), cssColor(cs.getPropertyValue("--c2"), "#38bdf8"), cssColor(cs.getPropertyValue("--c3"), "#a78bfa")],
  };
  const size = () => {
    const r = layer.getBoundingClientRect();
    ctx.width = Math.max(1, Math.round(r.width));
    ctx.height = Math.max(1, Math.round(r.height));
    renderer.setSize(ctx.width, ctx.height, false);
  };
  size();

  let instance: FxInstance | null = null;
  let running = false;
  let dead = false;
  let last = 0;
  let clock = 0;
  const target = { x: 0, y: 0 };

  const live = () => !dead && instance && !document.hidden && !section.classList.contains("art-paused") && !section.classList.contains("art-idle");
  const tick = (now: number) => {
    if (!live()) {
      running = false;
      return;
    }
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
    last = now;
    clock += dt / ctx.slowness;
    ctx.pointer.x += (target.x - ctx.pointer.x) * 0.06;
    ctx.pointer.y += (target.y - ctx.pointer.y) * 0.06;
    try {
      instance!.frame(clock, dt / ctx.slowness);
    } catch {
      fail();
      return;
    }
    requestAnimationFrame(tick);
  };
  const run = () => {
    if (!running && live()) {
      running = true;
      last = 0;
      requestAnimationFrame(tick);
    }
  };
  const fail = () => {
    dead = true;
    canvas.remove();
    try {
      renderer.dispose();
    } catch {
      /* already gone */
    }
  };
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    fail();
  });

  const onMove = (e: PointerEvent) => {
    const r = section.getBoundingClientRect();
    target.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    target.y = -(((e.clientY - r.top) / r.height) * 2 - 1);
  };
  section.addEventListener("pointermove", onMove, { passive: true });
  section.addEventListener("pointerleave", () => {
    target.x = 0;
    target.y = 0;
  });
  if ("ResizeObserver" in window) {
    new ResizeObserver(() => {
      size();
      instance?.resize(ctx.width, ctx.height);
      if (!running && instance) instance.frame(clock, 0);
    }).observe(layer);
  }

  Promise.resolve()
    .then(() => factory(ctx))
    .then((made) => {
      if (!made || dead) return fail();
      instance = made;
      instance.resize(ctx.width, ctx.height);
      instance.frame(0, 0);
      // The still layer stays until the first frame is drawn, then the canvas fades in over it.
      layer.insertBefore(canvas, layer.firstChild);
      requestAnimationFrame(() => canvas.classList.add("fx-ready"));
      const previous = section._artRun;
      section._artRun = () => {
        previous?.();
        run();
      };
      run();
    })
    .catch(fail);
}
