import { BLOCK_ANIMATIONS, DIVIDER_PATHS, revealClasses, type BlockDivider } from "@/lib/site-blocks";

import type { BlockImage, BlockLayout, BlockLink, CustomSiteBlock, SocialNetwork } from "./site-blocks";
import type { SiteFacts } from "./site-content";
import { editAttr, esc, safeHref } from "./site-render";

/**
 * Drawing the owner's own blocks (site-blocks.ts) as HTML. Same rules as site-render.ts:
 * every piece of text goes through esc(); links through blockHref() (http(s), tel, mailto, #anchor
 * only); images https only. Embed code is only ever placed in a sandboxed iframe's srcdoc,
 * escaped, with no allow-same-origin, so it runs in an opaque origin: it can't read the page,
 * its cookies, or the app on the same host. Video and map are iframes from their own providers.
 *
 * Each block is a `<section class="section flow blk blk--<type> tone-<tone>">` with the usual
 * `.wrap` and `.section-head`, so the three looks style it like their own sections.
 */

export interface BlockRenderContext {
  facts: SiteFacts;
  tel: string | null;
  /** True when "#quote" leads somewhere (a form or the call-only box). */
  hasQuote: boolean;
  /** Marks blocks for the builder's live preview (data-block="<id>"). */
  editor?: boolean;
  /** On another page: where "#quote" goes when this page has no form of its own (the home page's). */
  homeHref?: string;
  /** The site's default scroll-in animation (design.animate). */
  animate?: string | null;
  icons: { phone: string; pin: string; clock: string };
}

export const SOCIAL_LABELS: Record<SocialNetwork, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  linkedin: "LinkedIn",
  x: "X",
  google: "Google",
  nextdoor: "Nextdoor",
};

/** An href already cleaned by site-blocks, re-checked and escaped for an attribute. */
export function blockHref(href: string, hasQuote: boolean): string | null {
  if (/^#[a-z][a-z0-9-]{0,40}$/i.test(href)) return href === "#quote" && !hasQuote ? null : href;
  if (/^tel:\+?\d{7,15}$/.test(href)) return href;
  if (/^mailto:[^\s@<>"'?&]+@[^\s@<>"'?&]+$/i.test(href)) return esc(href);
  return safeHref(href);
}

function external(href: string): string {
  return /^https?:/i.test(href) ? ' rel="noopener" target="_blank"' : "";
}

function linkButton(link: BlockLink | null, cls: string, ctx: BlockRenderContext, target = ""): string {
  if (!link) return "";
  const label = `<span${target ? editAttr(ctx, target) : ""}>${esc(link.label)}</span>`;
  const homeQuote = link.href === "#quote" && !ctx.hasQuote && ctx.homeHref ? safeHref(ctx.homeHref) : null;
  if (homeQuote) return `<a class="${cls}" href="${homeQuote}#quote">${ctx.editor ? label : esc(link.label)}</a>`;
  const href = blockHref(link.href, ctx.hasQuote);
  return href ? `<a class="${cls}" href="${href}"${external(href)}>${ctx.editor ? label : esc(link.label)}</a>` : "";
}

/** Plain text → paragraphs (blank lines) with line breaks. */
export function paragraphs(text: string): string {
  if (!text) return "";
  return text
    .split(/\n{2,}/)
    .map((p) => `<p>${p.split("\n").map(esc).join("<br>")}</p>`)
    .join("");
}

function img(image: BlockImage | null, loading: "lazy" | "eager" = "lazy"): string {
  const src = image ? safeHref(image.url) : null;
  return src ? `<img src="${src}" alt="${esc(image?.alt ?? "")}" loading="${loading}" decoding="async">` : "";
}

function head(id: string, heading: string, ctx: BlockRenderContext, target: string, extra = ""): string {
  return heading ? `<div class="section-head"><h2 id="${id}-title"${editAttr(ctx, target)}>${esc(heading)}</h2>${extra}</div>` : "";
}

function wrap(block: CustomSiteBlock, inner: string, ctx: BlockRenderContext): string {
  if (!inner.trim()) return "";
  const id = `b-${block.id}`;
  const labelled = "heading" in block && block.heading ? ` aria-labelledby="${id}-title"` : "";
  const data = ctx.editor ? ` data-block="${esc(block.id)}"` : "";
  return `<section class="section flow blk blk--${block.type} tone-${block.tone}" id="${id}"${labelled}${data}>
  <div class="wrap">
${inner}
  </div>
</section>`;
}

/** The map for a place or address (Google Maps' keyless embed). */
export function mapEmbedUrl(query: string): string {
  return `https://www.google.com/maps?q=${encodeURIComponent(query)}&output=embed`;
}

export function videoEmbedUrl(provider: "youtube" | "vimeo", videoId: string): string {
  return provider === "youtube" ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}` : `https://player.vimeo.com/video/${encodeURIComponent(videoId)}?dnt=1`;
}

/** Sandbox for embed code: scripts and forms, popups that open un-sandboxed; never same-origin or top navigation. */
export const EMBED_SANDBOX = "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox";

export function renderCustomBlock(block: CustomSiteBlock, ctx: BlockRenderContext): string {
  if (block.hidden) return "";
  const html = renderBlockBody(block, ctx);
  return html ? applyLayout(html, block.layout, ctx.animate) : "";
}

function renderBlockBody(block: CustomSiteBlock, ctx: BlockRenderContext): string {
  const id = `b-${block.id}`;
  const t = (field: string) => `block.${block.id}.${field}`;
  const h2 = (heading: string) => (heading ? `<h2 id="${id}-title"${editAttr(ctx, t("heading"))}>${esc(heading)}</h2>` : "");
  switch (block.type) {
    case "text":
      return wrap(block, `${head(id, block.heading, ctx, t("heading"))}<div class="blk-body"${editAttr(ctx, t("body"), true)}>${paragraphs(block.body)}</div>`, ctx);
    case "image_text": {
      const picture = img(block.image);
      const text = `<div class="blk-copy">${h2(block.heading)}<div class="blk-body"${editAttr(ctx, t("body"), true)}>${paragraphs(block.body)}</div>${linkButton(block.button, "btn btn-accent", ctx, t("button.label"))}</div>`;
      return wrap(block, `<div class="blk-split${picture ? "" : " no-image"} img-${block.imageSide}">${picture ? `<figure class="blk-figure">${picture}</figure>` : ""}${text}</div>`, ctx);
    }
    case "gallery": {
      const items = block.images.map((im) => img(im)).filter(Boolean);
      return items.length ? wrap(block, `${head(id, block.heading, ctx, t("heading"))}<ul class="gallery blk-gallery">${items.map((i) => `<li>${i}</li>`).join("")}</ul>`, ctx) : "";
    }
    case "video": {
      const title = block.heading || block.caption || "Video";
      return wrap(
        block,
        `${head(id, block.heading, ctx, t("heading"))}<div class="blk-video"><iframe src="${esc(videoEmbedUrl(block.provider, block.videoId))}" title="${esc(title)}" loading="lazy" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>${block.caption ? `<p class="blk-caption"${editAttr(ctx, t("caption"))}>${esc(block.caption)}</p>` : ""}`,
        ctx,
      );
    }
    case "cta":
      return wrap(
        block,
        `<div class="blk-cta">${h2(block.heading)}${block.text || ctx.editor ? `<div class="blk-body"${editAttr(ctx, t("text"), true)}>${paragraphs(block.text)}</div>` : ""}${linkButton(block.button, "btn btn-accent btn-big", ctx, t("button.label"))}</div>`,
        ctx,
      );
    case "testimonials":
      return wrap(
        block,
        `${head(id, block.heading, ctx, t("heading"))}<ul class="blk-quotes">${block.items
          .map(
            (q, i) =>
              `<li><blockquote${editAttr(ctx, t(`items.${i}.quote`), true)}>${paragraphs(q.quote)}</blockquote><p class="blk-who"><strong${editAttr(ctx, t(`items.${i}.name`))}>${esc(q.name)}</strong>${q.detail || ctx.editor ? `<span${editAttr(ctx, t(`items.${i}.detail`))}>${esc(q.detail)}</span>` : ""}</p></li>`,
          )
          .join("")}</ul>`,
        ctx,
      );
    case "buttons": {
      const items = block.items.map((b, i) => linkButton(b, `btn ${b.style === "primary" ? "btn-accent" : "btn-ghost"}`, ctx, t(`items.${i}.label`))).filter(Boolean);
      return items.length ? wrap(block, `${head(id, block.heading, ctx, t("heading"))}<div class="blk-buttons">${items.join("")}</div>`, ctx) : "";
    }
    case "contact": {
      const f = ctx.facts;
      const rows = [
        block.showPhone && ctx.tel ? `<li>${ctx.icons.phone}<a href="${esc(ctx.tel)}" class="phone-num">${esc(f.phoneDisplay)}</a></li>` : "",
        block.showArea && (f.serviceArea || f.address) ? `<li>${ctx.icons.pin}<span>${esc(f.address ?? f.serviceArea)}</span></li>` : "",
        block.showHours && f.hoursLines.length ? `<li>${ctx.icons.clock}<span>${f.hoursLines.map(esc).join("<br>")}</span></li>` : "",
      ].join("");
      const socials = block.socials
        .map((s) => {
          const href = safeHref(s.url);
          return href ? `<li><a href="${href}" rel="noopener me" target="_blank">${esc(SOCIAL_LABELS[s.network])}</a></li>` : "";
        })
        .join("");
      const info = `<div class="blk-copy">${h2(block.heading)}${block.text || ctx.editor ? `<div class="blk-body"${editAttr(ctx, t("text"), true)}>${paragraphs(block.text)}</div>` : ""}${rows ? `<ul class="blk-contact">${rows}</ul>` : ""}${socials ? `<ul class="blk-social" aria-label="Find us online">${socials}</ul>` : ""}</div>`;
      const map = block.mapQuery
        ? `<div class="blk-map"><iframe src="${esc(mapEmbedUrl(block.mapQuery))}" title="Map: ${esc(block.mapQuery)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade"></iframe></div>`
        : "";
      return wrap(block, `<div class="blk-split${map ? "" : " no-image"}">${info}${map}</div>`, ctx);
    }
    case "embed":
      return wrap(
        block,
        `${head(id, block.heading, ctx, t("heading"))}<iframe class="blk-embed" sandbox="${EMBED_SANDBOX}" srcdoc="${esc(block.html)}" title="${esc(block.heading || "Embedded content")}" loading="lazy" referrerpolicy="no-referrer" style="height:${block.height}px"></iframe>`,
        ctx,
      );
  }
}

// ── Sizing and layout ───────────────────────────────────────────────────────

const ANIMATIONS = new Set<string>(BLOCK_ANIMATIONS);
const REVEAL_SELECTOR = revealClasses()
  .map((c) => `.${c}`)
  .join(",");

/**
 * Scroll-in animations: blocks start hidden only once this runs (html.fx-on), so without
 * JavaScript, or with reduced motion asked for, everything simply shows.
 */
export const REVEAL_SCRIPT = `(function(){if(!("IntersectionObserver" in window)||window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches)return;var els=document.querySelectorAll("${REVEAL_SELECTOR}");if(!els.length)return;document.documentElement.classList.add("fx-on");var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){e.target.classList.add("fx-in");io.unobserve(e.target)}})},{threshold:0.12,rootMargin:"0px 0px -40px 0px"});for(var i=0;i<els.length;i++){var r=els[i].getBoundingClientRect();if(r.top<innerHeight&&r.bottom>0)els[i].classList.add("fx-in");else io.observe(els[i])}})();`;

const REVEAL_RE = new RegExp(`\\b(${revealClasses().join("|")})\\b`);
export function usesReveal(html: string): boolean {
  return REVEAL_RE.test(html);
}

// ── Dividers ────────────────────────────────────────────────────────────────

/** A divider shape as a CSS mask image (an SVG data URL built only from our own paths). */
export function dividerMask(div: BlockDivider, top: boolean): string {
  const paths = (DIVIDER_PATHS[div.shape] ?? DIVIDER_PATHS.wave).map((p) => `<path d="${p.d}"${p.opacity ? ` fill-opacity="${p.opacity}"` : ""}/>`).join("");
  const t = [div.flip ? "translate(1200 0) scale(-1 1)" : "", top ? "translate(0 100) scale(1 -1)" : ""].filter(Boolean).join(" ");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 100" preserveAspectRatio="none"><g${t ? ` transform="${t}"` : ""}>${paths}</g></svg>`;
  return `url('data:image/svg+xml,${encodeURIComponent(svg)}')`;
}

/**
 * The style for a block's own dividers: a transparent border makes room for each shape (the
 * block's background still paints under it), and a mask cuts the background into the shape.
 * stitchDividers() then pulls the block over its neighbour so the shape is seen against it.
 */
function dividerStyle(topDiv: BlockDivider | undefined, bottomDiv: BlockDivider | undefined): string[] {
  const ht = topDiv ? clampDiv(topDiv.height) : 0;
  const hb = bottomDiv ? clampDiv(bottomDiv.height) : 0;
  if (!ht && !hb) return [];
  const images = ["linear-gradient(#000,#000)"];
  const sizes = [`100% calc(100% - ${ht + hb}px + 2px)`];
  const positions = [`0 ${Math.max(0, ht - 1)}px`];
  if (topDiv) {
    images.push(dividerMask(topDiv, true));
    sizes.push(`100% ${ht}px`);
    positions.push("0 0");
  }
  if (bottomDiv) {
    images.push(dividerMask(bottomDiv, false));
    sizes.push(`100% ${hb}px`);
    positions.push("0 100%");
  }
  const mask = [`mask-image:${images.join(",")}`, `mask-size:${sizes.join(",")}`, `mask-position:${positions.join(",")}`, "mask-repeat:no-repeat"];
  const out: string[] = [];
  if (ht) out.push(`--divt:${ht}px`, `border-top:${ht}px solid transparent`, `--bt:${ht}px`);
  if (hb) out.push(`--divb:${hb}px`, `border-bottom:${hb}px solid transparent`, `--bb:${hb}px`);
  return [...out, ...mask.map((m) => `-webkit-${m}`), ...mask];
}

function clampDiv(h: number): number {
  return Math.min(200, Math.max(16, Math.round(h) || 60));
}

const OPEN_TAG = /^(\s*<(?:section|div|footer|header|aside)\b)([^>]*)>/i;

/**
 * Joins a page's parts so each divider overlaps the part next to it: the divided block moves
 * over its neighbour by the shape's height (a negative margin), and the neighbour gets that much
 * extra room (a transparent border) so none of its own content goes under the shape.
 */
export function stitchDividers(parts: string[]): string[] {
  const read = (p: string) => {
    const tag = OPEN_TAG.exec(p)?.[2] ?? "";
    const n = (re: RegExp) => Number(re.exec(tag)?.[1] ?? 0) || 0;
    return { t: n(/--divt:(\d+)px/), b: n(/--divb:(\d+)px/) };
  };
  const info = parts.map(read);
  if (!info.some((i) => i.t || i.b)) return parts;
  // A shaped edge has to paint over the part it overlaps (whose background fills the room under
  // it): above it in stacking order. Where both sides of an edge have a shape, the later one wins.
  const z: number[] = info.map((i) => (i.t || i.b ? 2 : 0));
  for (let pass = 0; pass < parts.length; pass++) {
    let changed = false;
    for (let i = 0; i < parts.length - 1; i++) {
      if (info[i].b && !info[i + 1].t && z[i] <= z[i + 1]) {
        z[i] = z[i + 1] + 1;
        changed = true;
      }
      if (info[i + 1].t && !info[i].b && z[i + 1] <= z[i]) {
        z[i + 1] = z[i] + 1;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return parts.map((part, i) => {
    const own = info[i];
    const above = i > 0 ? info[i - 1].b : 0;
    const below = i < parts.length - 1 ? info[i + 1].t : 0;
    const add: string[] = [];
    if (above) add.push(`border-top:${own.t + above}px solid transparent`, `--bt:${own.t + above}px`);
    if (own.t && i > 0) add.push(`margin-top:-${own.t}px`);
    if (below) add.push(`border-bottom:${own.b + below}px solid transparent`, `--bb:${own.b + below}px`);
    if (own.b && i < parts.length - 1) add.push(`margin-bottom:-${own.b}px`);
    if (z[i] > 2) add.push(`z-index:${z[i]}`);
    if (!add.length) return part;
    return part.replace(OPEN_TAG, (_m, start: string, attrs: string) => {
      const styled = / style="([^"]*)"/.exec(attrs);
      if (styled) return `${start}${attrs.replace(styled[0], ` style="${styled[1]};${add.join(";")}"`)}>`;
      return `${start}${attrs} style="${add.join(";")}">`;
    });
  });
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
}

/** An https URL safe inside CSS url('…') within an HTML attribute: quotes, brackets and spaces percent-encoded. */
export function cssUrl(url: string): string | null {
  if (!safeHref(url)) return null;
  const encoded = new URL(url).toString().replace(/['"()\\\s<>]/g, (c) => `%${c.charCodeAt(0).toString(16).padStart(2, "0")}`);
  return esc(encoded);
}

/**
 * A block's layout (width, alignment, spacing, height, background colour or photo, text colour,
 * columns, image share) put on its <section>: classes, an inline style built only from numbers,
 * a checked hex colour and a percent-encoded https URL, and the photo layer first inside.
 */
export function applyLayout(html: string, layout: BlockLayout | undefined, siteAnimate: string | null = null): string {
  const animate = layout?.animate ?? siteAnimate;
  if (!layout) {
    // No layout of its own: only the site's animation, if any.
    return animate && animate !== "none" && ANIMATIONS.has(animate) ? html.replace(/^<section([^>]*?) class="([^"]*)"/, `<section$1 class="$2 fx-${animate}"`) : html;
  }
  const cls: string[] = ["lay"];
  if (animate && animate !== "none" && ANIMATIONS.has(animate)) cls.push(`fx-${animate}`);
  if (layout.parallax && layout.bgImage) cls.push("fx-parallax");
  if (layout.hoverZoom) cls.push("fx-hoverzoom");
  if (layout.shadow === "soft" || layout.shadow === "strong") cls.push(`fx-shadow-${layout.shadow}`);
  if (layout.stagger) cls.push("fx-stagger");
  const style: string[] = [];
  if (layout.width && layout.width !== "normal") cls.push(`w-${layout.width}`);
  if (layout.align === "center") cls.push("al-center");
  if (typeof layout.space === "number") style.push(`padding-top:${layout.space}px`, `padding-bottom:${layout.space}px`);
  if (layout.minHeight) {
    cls.push("has-minh");
    style.push(`min-height:${layout.minHeight}px`);
  }
  const color = layout.bgColor && /^#[0-9a-f]{6}$/i.test(layout.bgColor) ? layout.bgColor : null;
  const photo = layout.bgImage ? cssUrl(layout.bgImage) : null;
  if (color) style.push(`background-color:${color}`);
  if (color || photo) cls.push("has-bg");
  const ink = layout.ink && layout.ink !== "auto" ? layout.ink : photo ? "light" : color ? (luminance(color) < 0.4 ? "light" : "dark") : null;
  if (ink) cls.push(`ink-${ink}`);
  if (layout.columns) cls.push(`cols-${Math.round(layout.columns)}`);
  if (typeof layout.split === "number") {
    cls.push("has-split");
    style.push(`--split:${Math.round(layout.split)}%`);
  }
  const divider = dividerStyle(layout.dividerTop, layout.dividerBottom);
  if (divider.length) {
    cls.push("has-div");
    style.push(...divider);
  }
  const dim = Math.min(85, Math.max(0, Math.round(layout.bgDim ?? 40))) / 100;
  const bg = photo ? `<div class="blk-bg" aria-hidden="true" style="background-image:url('${photo}')"><span style="opacity:${dim}"></span></div>` : "";
  return html.replace(/^<section([^>]*?) class="([^"]*)"([^>]*)>/, (_m, before: string, classes: string, after: string) => {
    const styleAttr = style.length ? ` style="${style.join(";")}"` : "";
    return `<section${before} class="${classes} ${cls.join(" ")}"${after.replace(/ style="[^"]*"/, "")}${styleAttr}>${bg}`;
  });
}

/** The lists whose items come in one by one with "stagger". */
const STAGGER_LISTS = ".gallery,.blk-quotes,.steps,.sheet,.facts,.blk-buttons,.highlights,.blk-contact,.blk-social";

/** Block styles, shared by every look (looks restyle `.section`, `.btn` and headings around them). */
export const BLOCK_CSS = `
.blk.tone-tinted{background:var(--p-soft)}
.blk.tone-brand{background:var(--p);color:var(--on-p)}
.blk.tone-brand a:not(.btn){color:inherit}
.blk.tone-brand .btn-accent{background:var(--on-p);color:var(--p)}
.blk.tone-brand .btn-ghost{color:inherit;border-color:currentColor}
.blk.tone-tinted,.blk.tone-brand,.blk.tone-tinted+.flow,.blk.tone-brand+.flow{padding-top:56px}
.blk-body{max-width:68ch}.blk-body p{margin:0 0 .9em}.blk-body p:last-child{margin-bottom:0}
.blk-split{display:grid;gap:28px;align-items:center}
.blk-split .blk-copy .blk-body{justify-self:stretch}
.blk-split .blk-copy{display:grid;gap:14px;align-content:start;justify-items:start}
.blk-figure{margin:0;border-radius:12px;overflow:hidden;background:var(--rule)}
.blk-figure img{width:100%;height:auto}
.blk-cta{text-align:center;display:grid;justify-items:center;gap:16px}
.blk-cta .blk-body{margin:0 auto}
.blk-video{position:relative;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#000}
.blk-video iframe,.blk-map iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
.blk-caption{color:var(--ink-2);font-size:15px;margin:10px 0 0}
.blk.tone-brand .blk-caption{color:inherit;opacity:.85}
.blk-quotes{list-style:none;margin:0;padding:0;display:grid;gap:16px;grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}
.blk-quotes li{background:var(--card);color:var(--ink);border:1px solid var(--rule);border-radius:12px;padding:20px;display:grid;gap:12px;align-content:space-between}
.blk-quotes blockquote{margin:0}.blk-quotes blockquote p{margin:0 0 .6em}
.blk-who{margin:0;display:grid}.blk-who span{color:var(--ink-2);font-size:15px}
.blk-buttons{display:flex;flex-wrap:wrap;gap:12px}
.blk-contact,.blk-social{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.blk-contact li{display:flex;gap:10px;align-items:flex-start}
.blk-contact svg{flex:none;margin-top:2px}
.blk-social{display:flex;flex-wrap:wrap;gap:8px}
.blk-social a{display:inline-block;padding:6px 14px;border:1px solid currentColor;border-radius:999px;text-decoration:none;font-size:15px}
.blk-map{position:relative;min-height:300px;border-radius:12px;overflow:hidden;background:var(--rule)}
.blk-embed{display:block;width:100%;border:0;background:transparent}
.lay{position:relative}
.blk-bg{position:absolute;inset:0;background-size:cover;background-position:center;z-index:0}
.blk-bg span{position:absolute;inset:0;background:#000}
.lay>.wrap{position:relative;z-index:1}
.has-minh{display:flex;flex-direction:column;justify-content:center}
.has-minh>.wrap{width:100%}
.w-narrow>.wrap{max-width:760px}
.w-wide>.wrap{max-width:1360px}
.w-full>.wrap{max-width:none}
.al-center{text-align:center}
.al-center .section-head{justify-content:center}
.al-center .blk-body,.al-center .about-copy p{margin-inline:auto}
.al-center .blk-buttons,.al-center .blk-social{justify-content:center}
.al-center .blk-split .blk-copy{justify-items:center}
.al-center .blk-contact li{justify-content:center}
.has-bg+.flow{padding-top:56px}
.fx-on :is(.fx-fade,.fx-rise,.fx-slide,.fx-zoom,.fx-clip,.fx-blur,.fx-flip,.fx-drop)>.wrap{opacity:0;transition:opacity var(--fx-dur,.7s) ease,transform var(--fx-dur,.7s) cubic-bezier(.2,.7,.2,1),filter var(--fx-dur,.7s) ease,clip-path var(--fx-dur,.7s) cubic-bezier(.65,0,.25,1)}
.fx-on .fx-rise>.wrap{transform:translateY(36px)}
.fx-on .fx-slide>.wrap{transform:translateX(-48px)}
.fx-on .fx-zoom>.wrap{transform:scale(.94)}
.fx-on .fx-clip>.wrap{opacity:1;clip-path:inset(0 100% 0 0)}
.fx-on .fx-blur>.wrap{filter:blur(16px);transform:scale(1.03)}
.fx-on .fx-flip>.wrap{transform:perspective(1200px) rotateX(22deg) translateY(28px);transform-origin:50% 100%}
.fx-on .fx-drop>.wrap{transform:translateY(-40px)}
.fx-on .fx-in>.wrap{opacity:1;transform:none;filter:none;clip-path:inset(0 0 0 0)}
.fx-on .fx-stagger :is(${STAGGER_LISTS})>*{opacity:0;transform:translateY(20px);transition:opacity calc(var(--fx-dur,.7s) * .8) ease,transform calc(var(--fx-dur,.7s) * .8) cubic-bezier(.2,.7,.2,1)}
.fx-on .fx-stagger.fx-in :is(${STAGGER_LISTS})>*{opacity:1;transform:none}
${Array.from({ length: 11 }, (_, i) => `.fx-stagger :is(${STAGGER_LISTS})>:nth-child(${i + 2}){transition-delay:calc(var(--fx-dur,.7s) * ${((i + 1) * 0.12).toFixed(2)})}`).join("\n")}
.fx-stagger :is(${STAGGER_LISTS})>:nth-child(n+13){transition-delay:calc(var(--fx-dur,.7s) * 1.4)}
.has-div{position:relative;z-index:2}
:where(.has-div){background-color:var(--paper)}
.blk-bg{top:calc(-1 * var(--bt,0px));bottom:calc(-1 * var(--bb,0px))}
.fx-hoverzoom :is(.blk-figure,.gallery li){overflow:hidden}
.fx-hoverzoom :is(.blk-figure img,.gallery img){transition:transform .5s ease}
.fx-shadow-soft :is(.blk-figure,.gallery li,.blk-quotes li,.blk-video,.blk-map,.rate,.steps li,.fact,.door,.sheet){box-shadow:0 8px 24px rgba(15,23,42,.10)}
.fx-shadow-strong :is(.blk-figure,.gallery li,.blk-quotes li,.blk-video,.blk-map,.rate,.steps li,.fact,.door,.sheet){box-shadow:0 18px 48px rgba(15,23,42,.24)}
@media (hover:hover){.fx-hoverzoom :is(.blk-figure,.gallery li):hover img{transform:scale(1.06)}}
@media (hover:hover) and (min-width:760px){.fx-parallax .blk-bg{background-attachment:fixed}}
.ink-light{color:#fff}
.ink-light h2,.ink-light h3,.ink-light a:not(.btn){color:inherit}
.ink-light .section-head p,.ink-light .blk-caption,.ink-light .rate p{color:rgba(255,255,255,.82)}
.ink-dark{color:var(--ink)}
.ink-dark h2,.ink-dark h3{color:var(--ink)}
.cols-1 .blk-quotes{grid-template-columns:1fr;max-width:760px;margin-inline:auto}
.cols-2 .blk-gallery,.cols-3 .blk-gallery,.cols-4 .blk-gallery,.cols-5 .blk-gallery,.cols-6 .blk-gallery{grid-template-columns:repeat(2,1fr)}
.menu ul{list-style:none;margin:0;padding:0;display:flex;gap:4px 20px;flex-wrap:wrap}
.menu a{color:var(--ink);text-decoration:none;font-weight:600;font-size:15px;padding:6px 0;display:inline-block;border-bottom:2px solid transparent}
.menu a:hover,.menu a[aria-current="page"]{border-bottom-color:var(--a)}
.page-hero{padding-top:40px;padding-bottom:40px}
.page-hero .hero-text{max-width:760px}
@media (max-width:759px){
  .top .wrap{flex-wrap:wrap}
  .menu{order:3;width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch;margin:0 -20px;padding:0 20px 6px}
  .menu ul{flex-wrap:nowrap;white-space:nowrap}
}
@media (min-width:760px){
  .blk-split{grid-template-columns:1fr 1fr;gap:48px}
  .blk-split.no-image{grid-template-columns:1fr}
  .blk-split.img-right .blk-figure{order:2}
  .blk.tone-tinted,.blk.tone-brand,.blk.tone-tinted+.flow,.blk.tone-brand+.flow{padding-top:80px}
  .has-bg+.flow{padding-top:80px}
  .cols-3 .blk-gallery{grid-template-columns:repeat(3,1fr)}
  .cols-4 .blk-gallery{grid-template-columns:repeat(4,1fr)}
  .cols-5 .blk-gallery{grid-template-columns:repeat(5,1fr)}
  .cols-6 .blk-gallery{grid-template-columns:repeat(6,1fr)}
  .cols-2 .blk-quotes{grid-template-columns:repeat(2,1fr)}
  .cols-3 .blk-quotes{grid-template-columns:repeat(3,1fr)}
  .has-split .blk-split.img-left{grid-template-columns:var(--split) 1fr}
  .has-split .blk-split.img-right,.has-split.blk--contact .blk-split{grid-template-columns:1fr var(--split)}
  .has-split .blk-split.no-image{grid-template-columns:1fr}
}
`;
