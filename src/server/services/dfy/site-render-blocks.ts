import type { BlockImage, BlockLink, CustomSiteBlock, SocialNetwork } from "./site-blocks";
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
}
`;
