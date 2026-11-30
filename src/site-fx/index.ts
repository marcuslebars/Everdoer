/**
 * The site effects bundle, loaded on demand by the page's FX_LOADER (site-render-blocks.ts) when a
 * block with a 3D scene or a WebGL photo effect comes near the screen, on devices that can run
 * it. Built into public/site-fx/ by scripts/build-site-fx.mjs (npm run build:site-fx).
 */
import { photoEffect } from "./photo";
import { mountEffect } from "./runtime";
import { SCENES } from "./scenes";

function mount(el: HTMLElement): void {
  const kind = el.dataset.fx ?? "";
  if (SCENES[kind]) mountEffect(el, SCENES[kind]);
  else if (el.dataset.src) mountEffect(el, photoEffect(kind, el.dataset.src));
}

function start(): void {
  const els = Array.from(document.querySelectorAll<HTMLElement>("[data-fx]"));
  if (!("IntersectionObserver" in window)) return els.forEach(mount);
  // Each effect starts the first time its block comes near the screen.
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries)
        if (e.isIntersecting) {
          io.unobserve(e.target);
          mount(e.target as HTMLElement);
        }
    },
    { rootMargin: "300px" },
  );
  els.forEach((el) => io.observe(el));
}

(window as unknown as { EvdFx?: { mount: typeof mount } }).EvdFx = { mount };
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
else start();
