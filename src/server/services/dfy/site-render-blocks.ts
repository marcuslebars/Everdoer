import { ART_3D, BLOCK_ANIMATIONS, DIVIDER_PATHS, GL_PHOTO_FX, MARQUEE_SEPARATORS, revealClasses, type ArtKind, type BlockArt, type BlockDivider } from "@/lib/site-blocks";

import type { BlockImage, BlockLayout, BlockLink, CustomSiteBlock, SocialNetwork } from "./site-blocks";
import type { SiteFacts } from "./site-content";
import { editAttr, esc, rich, safeHref } from "./site-render";
import { featureIconSvg } from "@/lib/site-feature-icons";
import { calcEstimate, formatEstimate, priceTag } from "@/lib/site-calc";
import type { CalcItem } from "@/lib/site-blocks";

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
  /** Where the owner's own forms send (the "form" block). Without it a form only shows in the builder. */
  form?: BlockFormContext;
  /** The owner's posts, newest first, for the "Latest posts" block. */
  posts?: { items: BlockPostCard[]; allHref: string; allLabel: string };
}

/** A post as a card (the list page, "More posts" and the "Latest posts" block). */
export interface BlockPostCard {
  title: string;
  date: string;
  dateLabel: string;
  excerpt: string;
  cover: BlockImage | null;
  href: string;
  /** Not on the site yet (a draft or scheduled post, in the builder's preview). */
  draft: boolean;
  /** Published with a date still to come. */
  scheduled?: boolean;
}

/** Posts as a grid of cards (photo, date, title, a line, "Read more"). */
export function postCardsHtml(cards: BlockPostCard[], heading: "h2" | "h3", showDates = true): string {
  if (!cards.length) return "";
  return `<ul class="post-cards">${cards
    .map((c) => {
      const pic = c.cover ? img(c.cover) : "";
      return `<li class="post-card"><a href="${esc(c.href)}">${pic ? `<span class="post-card-img">${pic}</span>` : ""}<span class="post-card-body">${showDates ? `<span class="post-date"><time datetime="${esc(c.date)}">${esc(c.dateLabel)}</time>${c.draft ? ` · <span class="post-draft">${c.scheduled ? "Scheduled" : "Draft"}</span>` : ""}</span>` : ""}<${heading} class="post-card-title">${rich(c.title)}</${heading}>${c.excerpt ? `<span class="post-excerpt">${esc(c.excerpt)}</span>` : ""}<span class="post-read">Read more <span aria-hidden="true">&rarr;</span></span></span></a></li>`;
    })
    .join("")}</ul>`;
}

export interface BlockFormContext {
  /** The public lead endpoint (/api/public/forms/<key>), or null when the company has no active form key. */
  endpoint: string | null;
  /** On the business's own domain: forms load in a frame from here (<app>/s/<slug>/form-frame) so the bot check works. */
  frameBase: string | null;
  turnstileSiteKey: string | null;
  preview: boolean;
  /** The text message consent line (shown when the form asks for a phone number). */
  consentText: string;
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
    .map((p) => `<p>${p.split("\n").map(rich).join("<br>")}</p>`)
    .join("");
}

function img(image: BlockImage | null, loading: "lazy" | "eager" = "lazy"): string {
  const src = image ? safeHref(image.url) : null;
  return src ? `<img src="${src}" alt="${esc(image?.alt ?? "")}" loading="${loading}" decoding="async"${focusStyle(image?.focus)}>` : "";
}

/** object-position for a cropped photo's focal point (nothing for the middle). */
export function focusStyle(focus: { x: number; y: number } | undefined): string {
  if (!focus) return "";
  const x = Math.min(100, Math.max(0, Math.round(focus.x)));
  const y = Math.min(100, Math.max(0, Math.round(focus.y)));
  return ` style="object-position:${x}% ${y}%"`;
}

type GalleryBlock = Extract<CustomSiteBlock, { type: "gallery" }>;

/**
 * A gallery's photos: a grid of same-shape crops (captions over the bottom), masonry (whole
 * photos in columns, captions under them) or a slideshow (one at a time, arrows, dots, swipe).
 * With the viewer on, each photo is a link to itself (works without script) that GALLERY_SCRIPT
 * opens big instead. Never in the builder, where a click selects the block.
 */
function galleryHtml(block: GalleryBlock, ctx: BlockRenderContext): string {
  const photos = block.images.flatMap((im) => {
    const src = safeHref(im.url);
    return src ? [{ im, src }] : [];
  });
  if (!photos.length) return "";
  const viewer = block.lightbox && !ctx.editor;
  const photo = (im: BlockImage, src: string, i: number) => {
    const picture = img(im);
    return viewer ? `<a class="g-open" href="${src}" data-i="${i}"${im.caption ? ` data-cap="${esc(im.caption)}"` : ""} aria-label="${esc(im.alt ? `Open photo: ${im.alt}` : `Open photo ${i + 1}`)}">${picture}</a>` : picture;
  };
  const lb = viewer ? " data-lightbox" : "";
  if (block.style === "slideshow") {
    const n = photos.length;
    const slides = photos
      .map(({ im, src }, i) => `<figure class="g-slide" role="group" aria-roledescription="slide" aria-label="${i + 1} of ${n}">${photo(im, src, i)}${im.caption ? `<figcaption>${esc(im.caption)}</figcaption>` : ""}</figure>`)
      .join("");
    const controls =
      n > 1
        ? `<button type="button" class="g-prev" aria-label="Previous photo"><span aria-hidden="true">&#8249;</span></button><button type="button" class="g-next" aria-label="Next photo"><span aria-hidden="true">&#8250;</span></button><div class="g-dots">${photos.map((_, i) => `<button type="button" aria-label="Photo ${i + 1}"${i === 0 ? ' aria-current="true"' : ""}></button>`).join("")}</div>`
        : "";
    return `<div class="g-show" data-gallery${lb}${block.autoplay && !ctx.editor ? " data-autoplay" : ""} role="region" aria-roledescription="carousel" aria-label="${esc(block.heading || "Photos")}"><div class="g-track" tabindex="0">${slides}</div>${controls}</div>`;
  }
  if (block.style === "masonry") {
    return `<ul class="g-masonry" data-gallery${lb}>${photos.map(({ im, src }, i) => `<li><figure>${photo(im, src, i)}${im.caption ? `<figcaption>${esc(im.caption)}</figcaption>` : ""}</figure></li>`).join("")}</ul>`;
  }
  return `<ul class="gallery blk-gallery" data-gallery${lb}>${photos.map(({ im, src }, i) => `<li>${photo(im, src, i)}${im.caption ? `<span class="g-cap">${esc(im.caption)}</span>` : ""}</li>`).join("")}</ul>`;
}

function head(id: string, heading: string, ctx: BlockRenderContext, target: string, extra = ""): string {
  return heading ? `<div class="section-head"><h2 id="${id}-title"${editAttr(ctx, target)}>${rich(heading)}</h2>${extra}</div>` : "";
}

function wrap(block: CustomSiteBlock, inner: string, ctx: BlockRenderContext, extra = ""): string {
  if (!inner.trim()) return "";
  const id = `b-${block.id}`;
  const labelled = "heading" in block && block.heading ? ` aria-labelledby="${id}-title"` : "";
  const data = ctx.editor ? ` data-block="${esc(block.id)}"` : "";
  return `<section class="section flow blk blk--${block.type} tone-${block.tone}${extra}" id="${id}"${labelled}${data}>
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

type FormBlock = Extract<CustomSiteBlock, { type: "form" }>;

/** One question of a form block: a wrapper the page script reads (data-type, data-label, data-req). */
function formFieldHtml(block: FormBlock, field: FormBlock["fields"][number], i: number, ctx: BlockRenderContext): string {
  const fid = `bf-${block.id}-${field.id}`;
  const name = `f_${field.id}`;
  const req = field.required ? ' data-req="1"' : "";
  const star = field.required ? ' <span class="req" aria-hidden="true">*</span>' : "";
  const label = `<span${editAttr(ctx, `block.${block.id}.fields.${i}.label`)}>${esc(field.label)}</span>${star}`;
  const attrs = `data-type="${field.type}" data-label="${esc(field.label)}"${req}`;
  const ph = field.placeholder ? ` placeholder="${esc(field.placeholder)}"` : "";
  const aria = field.required ? ' aria-required="true"' : "";
  if (field.type === "radio" || field.type === "checkboxes") {
    const kind = field.type === "radio" ? "radio" : "checkbox";
    const opts = (field.options ?? [])
      .map((o, j) => `<label class="bf-opt"><input type="${kind}" name="${name}" id="${fid}-${j}" value="${esc(o)}"><span>${esc(o)}</span></label>`)
      .join("");
    return `<fieldset class="field bf bf-choices" ${attrs}><legend>${label}</legend>${opts}</fieldset>`;
  }
  let input: string;
  switch (field.type) {
    case "name":
      input = `<input id="${fid}" name="${name}" autocomplete="name" maxlength="200"${ph}${aria}>`;
      break;
    case "email":
      input = `<input id="${fid}" name="${name}" type="email" autocomplete="email" maxlength="320"${ph}${aria}>`;
      break;
    case "phone":
      input = `<input id="${fid}" name="${name}" type="tel" autocomplete="tel" inputmode="tel" maxlength="40"${ph}${aria}>`;
      break;
    case "textarea":
      input = `<textarea id="${fid}" name="${name}" rows="4" maxlength="2000"${ph}${aria}></textarea>`;
      break;
    case "number":
      input = `<input id="${fid}" name="${name}" type="number" inputmode="decimal" step="any"${ph}${aria}>`;
      break;
    case "date":
      input = `<input id="${fid}" name="${name}" type="date"${aria}>`;
      break;
    case "select":
      input = `<select id="${fid}" name="${name}"${aria}><option value="">${esc(field.placeholder || "Choose one")}</option>${(field.options ?? []).map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join("")}</select>`;
      break;
    default:
      input = `<input id="${fid}" name="${name}" maxlength="300"${ph}${aria}>`;
  }
  return `<div class="field bf" ${attrs}><label for="${fid}">${label}</label>${input}</div>`;
}

/**
 * A form block's form and its thank-you box (also the whole body of the form frame). Sent by
 * BLOCK_FORM_SCRIPT to the same public lead endpoint as the quote form, with the same bot checks.
 * Null when there's nowhere to send it and this isn't the builder.
 */
export function blockFormHtml(block: FormBlock, ctx: BlockRenderContext): string | null {
  const fc = ctx.form;
  const live = Boolean(fc?.endpoint) && !ctx.editor && !fc?.preview;
  if (!fc?.endpoint && !ctx.editor && !fc?.preview) return null;
  const hasPhone = block.fields.some((f) => f.type === "phone");
  return `<div class="bform-box"><form class="form bform" ${bformAttrs(block.heading || "Form", block.leadLabel, live, ctx)} novalidate>
${block.fields.map((f, i) => formFieldHtml(block, f, i, ctx)).join("\n")}
${bformTail(block.id, block.submitLabel, hasPhone, live, ctx)}
</form>${bformDone(block.successMessage)}</div>`;
}

/** The attributes BLOCK_FORM_SCRIPT reads off a form: where it sends, its name, its lead label, preview. */
function bformAttrs(title: string, leadLabel: string, live: boolean, ctx: BlockRenderContext): string {
  return `data-endpoint="${esc(ctx.form?.endpoint ?? "")}" data-title="${esc(title)}"${leadLabel ? ` data-lead="${esc(leadLabel)}"` : ""}${live ? "" : ' data-preview="1"'}`;
}

/** The end of a sending form: the bot trap, text consent (when it asks for a phone), Turnstile, the error line and the button. */
function bformTail(blockId: string, submitLabel: string, hasPhone: boolean, live: boolean, ctx: BlockRenderContext): string {
  const fc = ctx.form;
  const turnstile = live && fc?.turnstileSiteKey ? `<div class="cf-turnstile" data-sitekey="${esc(fc.turnstileSiteKey)}"></div>` : "";
  return `<div class="hp" aria-hidden="true"><label for="bf-${blockId}-website">Leave this empty</label><input id="bf-${blockId}-website" name="website" tabindex="-1" autocomplete="off"></div>
${hasPhone ? `<label class="consent"><input type="checkbox" name="smsConsent" value="1"><span>${esc(fc?.consentText ?? "")}</span></label>` : ""}${turnstile}
<p class="form-error" role="alert" hidden></p>
<button class="btn btn-accent btn-big" type="submit"${editAttr(ctx, `block.${blockId}.submitLabel`)}>${esc(submitLabel)}</button>`;
}

function bformDone(message: string): string {
  return `<div class="form-done" hidden role="status" tabindex="-1"><p>${esc(message)}</p></div>`;
}

type CalcBlock = Extract<CustomSiteBlock, { type: "calculator" }>;

/**
 * One calculator question. CALC_SCRIPT reads data-kind and the data-price values for the price;
 * the same wrappers carry data-type/data-label so BLOCK_FORM_SCRIPT sends the answers as lines.
 */
function calcItemHtml(block: CalcBlock, it: CalcItem, i: number, ctx: BlockRenderContext): string {
  const fid = `bc-${block.id}-${it.id}`;
  const name = `c_${it.id}`;
  const label = `<span${editAttr(ctx, `block.${block.id}.items.${i}.label`)}>${esc(it.label)}</span>`;
  const tag = (price: number, times = false) => {
    const t = block.showPrices ? priceTag(price, times) : "";
    return t ? `<span class="calc-tag">${esc(t)}</span>` : "";
  };
  if (it.kind === "number") {
    const unit = it.unit ? ` <span class="calc-unit">(${esc(it.unit)})</span>` : "";
    const dataLabel = it.unit ? `${it.label} (${it.unit})` : it.label;
    return `<div class="field bf ci" data-kind="number" data-type="number" data-label="${esc(dataLabel)}" data-price="${it.price}"><label for="${fid}">${label}${unit}</label><input id="${fid}" name="${name}" type="number" inputmode="numeric" min="${it.min}" max="${it.max}" step="1" value="${it.value}"></div>`;
  }
  if (it.kind === "choice") {
    const times = it.times ? ' data-times="1"' : "";
    if (it.options.length <= 4) {
      const opts = it.options
        .map((o, j) => `<label class="bf-opt"><input type="radio" name="${name}" id="${fid}-${j}" value="${esc(o.label)}" data-price="${o.price}"${j === 0 ? " checked" : ""}><span>${esc(o.label)}</span>${tag(o.price, it.times)}</label>`)
        .join("");
      return `<fieldset class="field bf bf-choices ci" data-kind="choice" data-type="radio" data-label="${esc(it.label)}"${times}><legend>${label}</legend>${opts}</fieldset>`;
    }
    const opts = it.options
      .map((o) => {
        const t = block.showPrices ? priceTag(o.price, it.times) : "";
        return `<option value="${esc(o.label)}" data-price="${o.price}">${esc(o.label)}${t ? ` (${esc(t)})` : ""}</option>`;
      })
      .join("");
    return `<div class="field bf ci" data-kind="choice" data-type="select" data-label="${esc(it.label)}"${times}><label for="${fid}">${label}</label><select id="${fid}" name="${name}">${opts}</select></div>`;
  }
  return `<div class="field bf ci" data-kind="extra" data-type="checkboxes" data-label="${esc(it.label)}"><label class="bf-opt" for="${fid}"><input type="checkbox" id="${fid}" name="${name}" value="Yes" data-price="${it.price}"><span>${label}</span>${tag(it.price)}</label></div>`;
}

/**
 * A price calculator: the questions, and the price (worked out here for the first paint and by
 * CALC_SCRIPT as answers change). When it sends, the whole thing is one BLOCK_FORM_SCRIPT form
 * with name, phone and email under the price, and the estimate rides along as its own line.
 * It only sends where a form could (a form key, the builder or a preview); otherwise it's just
 * the calculator.
 */
export function calcHtml(block: CalcBlock, ctx: BlockRenderContext): string {
  const fc = ctx.form;
  const live = Boolean(fc?.endpoint) && !ctx.editor && !fc?.preview;
  const send = block.send && (Boolean(fc?.endpoint) || Boolean(ctx.editor) || Boolean(fc?.preview));
  const est = formatEstimate(calcEstimate(block));
  const t = (field: string) => `block.${block.id}.${field}`;
  const note = block.note || ctx.editor ? `<p class="calc-note"${editAttr(ctx, t("note"))}>${esc(block.note)}</p>` : "";
  const out = `<div class="calc-out"><span class="calc-lbl">${block.range ? "Estimated price range" : "Estimated price"}</span><strong class="calc-total" aria-live="polite" aria-atomic="true">${esc(est)}</strong>${note}</div>`;
  const questions = `<div class="calc-qs">${block.items.map((it, i) => calcItemHtml(block, it, i, ctx)).join("")}</div>`;
  const attrs = `data-calc="1" data-base="${block.base}" data-min="${block.minimum}" data-range="${block.range}"`;
  if (!send) return `<div class="calc-box" ${attrs}><div class="calc-grid">${questions}<div class="calc-side">${out}</div></div></div>`;
  const id = (f: string) => `bc-${block.id}-${f}`;
  const contact = `<div class="calc-send"><p class="calc-send-h">Want this price? We'll get back to you.</p>
<div class="bf" data-type="text" data-label="Estimate" hidden><input type="hidden" class="calc-est" name="c_estimate" value="${esc(est)}"></div>
<div class="field bf" data-type="name" data-label="Name"><label for="${id("name")}">Your name</label><input id="${id("name")}" name="c_name" autocomplete="name" maxlength="200"></div>
<div class="field bf" data-type="phone" data-label="Phone"><label for="${id("phone")}">Phone</label><input id="${id("phone")}" name="c_phone" type="tel" autocomplete="tel" inputmode="tel" maxlength="40"></div>
<div class="field bf" data-type="email" data-label="Email"><label for="${id("email")}">Email</label><input id="${id("email")}" name="c_email" type="email" autocomplete="email" maxlength="320"></div>
${bformTail(block.id, block.submitLabel, true, live, ctx)}</div>`;
  return `<div class="calc-box" ${attrs}><form class="form bform calc-form" ${bformAttrs(block.heading || "Price estimate", block.leadLabel, live, ctx)} novalidate><div class="calc-grid">${questions}<div class="calc-side">${out}${contact}</div></div></form>${bformDone(block.successMessage)}</div>`;
}

type CountdownBlock = Extract<CustomSiteBlock, { type: "countdown" }>;

/** "Friday, December 12 at 5:00 p.m." in the owner's time zone. */
export function countdownWhen(ends: string, zone: string): string {
  const d = new Date(ends);
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: zone, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
  } catch {
    return d.toUTCString();
  }
}

/**
 * A countdown: the heading and text, the clock (days, hours, minutes and maybe seconds, filled in
 * and ticked by COUNTDOWN_SCRIPT; hidden until it runs, so no script means no "--:--"), "Ends …"
 * in words, and the button. Past its end when the page is drawn, it's gone ("hide") or shows the
 * owner's message; COUNTDOWN_SCRIPT does the same when it reaches zero on an open page. The
 * builder always shows it, marked.
 */
function countdownHtml(block: CountdownBlock, ctx: BlockRenderContext): string {
  const ended = Date.parse(block.ends) <= Date.now();
  if (ended && block.after === "hide" && !ctx.editor) return "";
  const id = `b-${block.id}`;
  const t = (field: string) => `block.${block.id}.${field}`;
  const h2 = block.heading ? `<h2 id="${id}-title"${editAttr(ctx, t("heading"))}>${rich(block.heading)}</h2>` : "";
  const text = block.text || ctx.editor ? `<div class="blk-body"${editAttr(ctx, t("text"), true)}>${paragraphs(block.text)}</div>` : "";
  // Short labels on small phones (Hrs, Min, Sec) so four boxes fit.
  const unit = (u: string, label: string, short: string) => `<div class="cd-u"><span class="cd-n" data-u="${u}">--</span><span class="cd-l"><span class="cd-lf">${label}</span><span class="cd-ls">${short}</span></span></div>`;
  const clock = `<div class="cd" data-cd="${esc(block.ends)}" data-after="${block.after}"${ctx.editor ? " data-editor" : ""} aria-hidden="true" hidden>${unit("d", "Days", "Days")}${unit("h", "Hours", "Hrs")}${unit("m", "Minutes", "Min")}${block.seconds ? unit("s", "Seconds", "Sec") : ""}</div>`;
  const when = `<p class="cd-when"${ended ? " hidden" : ""}>Ends ${esc(countdownWhen(block.ends, block.zone))}</p>`;
  const afterMsg = block.after === "message" ? `<p class="cd-after"${ended ? "" : " hidden"}>${esc(block.afterText || "This offer has ended.")}</p>` : "";
  const note = ctx.editor && ended ? `<p class="cd-note">${block.after === "hide" ? "This countdown has ended, so it's off your site. Pick a new end time to bring it back." : "This countdown has ended. Visitors see the message."}</p>` : "";
  return wrap(block, `<div class="cd-wrap">${h2}${text}${ended ? "" : clock}${when}${afterMsg}${note}${linkButton(block.button, "btn btn-accent btn-big", ctx, t("button.label"))}</div>`, ctx);
}

/** True when a page has a countdown (COUNTDOWN_SCRIPT). */
export function usesCountdown(html: string): boolean {
  return html.includes("data-cd=");
}

/**
 * Ticks every countdown once a second from the visitor's clock. At zero: "hide" takes the whole
 * block off the page (not in the builder), "message" swaps the clock and "Ends …" for the message.
 */
export const COUNTDOWN_SCRIPT = `(function(){var els=document.querySelectorAll("[data-cd]");if(!els.length)return;function pad(n){return n<10?"0"+n:""+n}
function put(c,u,v){var e=c.querySelector('[data-u="'+u+'"]');if(e&&e.textContent!==v)e.textContent=v}
function tick(){var now=Date.now();els.forEach(function(c){if(c.getAttribute("data-done"))return;var left=Math.floor((Date.parse(c.getAttribute("data-cd"))-now)/1000),box=c.parentNode;
if(!(left>0)){c.setAttribute("data-done","1");c.hidden=true;if(c.getAttribute("data-after")==="hide"&&!c.hasAttribute("data-editor")){var s=c.closest("section");if(s)s.style.display="none";return}var a=box.querySelector(".cd-after"),w=box.querySelector(".cd-when");if(a)a.hidden=false;if(w)w.hidden=true;return}
c.hidden=false;put(c,"d",String(Math.floor(left/86400)));put(c,"h",pad(Math.floor(left%86400/3600)));put(c,"m",pad(Math.floor(left%3600/60)));put(c,"s",pad(left%60))})}
tick();setInterval(tick,1000)})();`;

/** True when a page has a price calculator (CALC_SCRIPT). */
export function usesCalc(html: string): boolean {
  return html.includes('data-calc="1"');
}

/** Works out each calculator's price as answers change. The same sums as calcEstimate (src/lib/site-calc.ts). */
export const CALC_SCRIPT = `(function(){function money(n){return "$"+Math.round(n).toLocaleString("en-CA")}function r5(n){return Math.round(n/5)*5}
document.querySelectorAll("[data-calc]").forEach(function(c){var base=+c.getAttribute("data-base")||0,min=+c.getAttribute("data-min")||0,rg=+c.getAttribute("data-range")||0,out=c.querySelector(".calc-total"),est=c.querySelector(".calc-est");
function run(){var sum=base,f=1;c.querySelectorAll(".ci").forEach(function(w){var k=w.getAttribute("data-kind");
if(k==="number"){var i=w.querySelector("input"),lo=+i.min||0,hi=+i.max||0,v=parseFloat(i.value);if(!isFinite(v))v=parseFloat(i.defaultValue)||lo;v=Math.min(hi,Math.max(lo,v));sum+=v*(+w.getAttribute("data-price")||0)}
else if(k==="choice"){var s=w.querySelector("select"),o=s?s.options[s.selectedIndex]:w.querySelector("input:checked");if(!o)return;var p=+o.getAttribute("data-price")||0;if(w.hasAttribute("data-times"))f*=p;else sum+=p}
else if(k==="extra"){var x=w.querySelector("input");if(x&&x.checked)sum+=+x.getAttribute("data-price")||0}});
var t=Math.max(min,Math.round(sum*f)),lo2=t,hi2=t;if(rg){lo2=Math.max(0,r5(t*(1-rg/100)));hi2=r5(t*(1+rg/100))}
var txt=lo2===hi2?money(t):money(lo2)+" \u2013 "+money(hi2);if(out&&out.textContent!==txt)out.textContent=txt;if(est)est.value=txt}
c.addEventListener("input",run);c.addEventListener("change",run);run()})})();`;

/** True when a page has a form block that sends from the page itself (not in a frame). */
export function usesBlockForm(html: string): boolean {
  return /class="form bform[" ]/.test(html);
}

/** True when a page has form blocks in frames (the business's own domain). */
export function usesFormFrame(html: string): boolean {
  return html.includes("data-bform=");
}

/**
 * Sends form blocks. Reads each question's wrapper, checks required answers and that there's a
 * phone or an email, then posts the same body as the quote form: the first name, email and phone
 * answers in their own fields, every other answer as "Question: answer" lines in the message,
 * and the form's name (or its lead label) as the service. Inside the form frame it also says it
 * is framed and where it's embedded, and takes the page address from ?ref=.
 */
export const BLOCK_FORM_SCRIPT = `(function(){var pg=location.href,framed=false,anc="";try{framed=window.top!==window}catch(e){framed=true}
try{var rp=new URLSearchParams(location.search).get("ref");if(framed&&rp&&/^https?:/.test(rp))pg=rp}catch(e){}
try{anc=location.ancestorOrigins&&location.ancestorOrigins.length?location.ancestorOrigins[0]:""}catch(e){}if(!anc&&framed&&document.referrer){try{anc=new URL(document.referrer).origin}catch(e){}}
var utm={};try{var q=new URL(pg).searchParams;["utm_source","utm_medium","utm_campaign","utm_term","utm_content","gclid","fbclid"].forEach(function(k){var x=q.get(k);if(x)utm[k]=x.slice(0,200)})}catch(e){}
document.querySelectorAll("form.bform").forEach(function(f){var t0=Date.now(),err=f.querySelector(".form-error"),b=f.querySelector("button[type=submit]"),bl=b?b.textContent:"";
function fail(m,el){err.textContent=m;err.hidden=false;if(el&&el.focus)el.focus()}
f.addEventListener("submit",function(e){e.preventDefault();err.hidden=true;
if(f.getAttribute("data-preview")){fail("This is a preview. The form sends once the page is published.");return}
var out={},lines=[],ws=f.querySelectorAll(".bf");
for(var i=0;i<ws.length;i++){var w=ws[i],ty=w.getAttribute("data-type"),lb=w.getAttribute("data-label")||"",val="",el=w.querySelector("input,select,textarea");
if(ty==="checkboxes"){var c=[];w.querySelectorAll("input:checked").forEach(function(x){c.push(x.value)});val=c.join(", ")}else if(ty==="radio"){var r=w.querySelector("input:checked");val=r?r.value:""}else{val=el&&el.value?el.value.trim():""}
if(!val&&w.getAttribute("data-req")){fail("Please fill in: "+lb,el);return}
if(val&&ty==="email"&&!/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(val)){fail("Please check the email address.",el);return}
if((ty==="name"||ty==="email"||ty==="phone")&&!(ty in out)){out[ty]=val;continue}
if(val)lines.push(lb+": "+val)}
if(!out.phone&&!out.email){fail("Please enter a phone number or an email so we can reach you.");return}
var ts=f.querySelector("[name=cf-turnstile-response]"),cs=f.querySelector("[name=smsConsent]"),hp=f.querySelector("[name=website]"),ti=f.getAttribute("data-title")||"Form";
var body={name:out.name||undefined,phone:out.phone||undefined,email:out.email||undefined,service:(f.getAttribute("data-lead")||ti).slice(0,120),message:("Form: "+ti+(lines.length?"\\n"+lines.join("\\n"):"")).slice(0,4000),smsConsent:out.phone&&cs?cs.checked:undefined,page:pg.slice(0,2000),utm:Object.keys(utm).length?utm:undefined,website:hp&&hp.value?hp.value:undefined,formStartedAt:t0,turnstileToken:ts&&ts.value?ts.value:undefined,framed:framed||undefined,embedOrigin:anc||undefined};
b.disabled=true;b.textContent="Sending\u2026";
fetch(f.getAttribute("data-endpoint"),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}).then(function(r){return r.json().catch(function(){return {}}).then(function(j){if(!r.ok)throw new Error(j&&j.error||"Couldn't send. Please try again.")})})
.then(function(){f.hidden=true;var d=f.parentNode.querySelector(".form-done");d.hidden=false;d.focus();if(framed){try{parent.postMessage({evdForm:1,lead:ti},"*")}catch(e){}}else if(window.evdLead)window.evdLead(ti)})
.catch(function(x){fail(x.message||"Couldn't send. Please try again.");b.disabled=false;b.textContent=bl;if(window.turnstile&&ts)try{window.turnstile.reset()}catch(e){}})})})})();`;

/** On the business's own domain: loads each form frame (with this page's address) and sizes it to its form. */
export const FORM_FRAME_PARENT_SCRIPT = `(function(){var fs=document.querySelectorAll("iframe[data-bform]");fs.forEach(function(i){i.src=i.getAttribute("data-bform")+"?ref="+encodeURIComponent(location.href.slice(0,1500))});
window.addEventListener("message",function(e){var d=e.data;if(!d||d.evdForm!==1)return;fs.forEach(function(i){if(i.contentWindow===e.source){var h=+d.h;if(h>60&&h<6000)i.style.height=Math.ceil(h)+"px"}})})})();`;

/** Inside the form frame: tells the page around it how tall the form is. */
export const FORM_FRAME_CHILD_SCRIPT = `(function(){if(window.parent===window)return;var last=0;function s(){var h=document.documentElement.scrollHeight;if(h!==last){last=h;parent.postMessage({evdForm:1,h:h},"*")}}s();if(window.ResizeObserver)new ResizeObserver(s).observe(document.body);else setInterval(s,500)})();`;

/** True when a page has a gallery that needs GALLERY_SCRIPT (a viewer or a slideshow). */
export function usesGallery(html: string): boolean {
  return /data-gallery data-lightbox|class="g-show"/.test(html);
}

/**
 * Galleries: the photo viewer and slideshows.
 * Viewer: a click on a gallery's photo link opens a full-screen dialog with that photo, its
 * caption, "n / total", previous/next buttons, arrow keys, swiping and Escape; focus stays in it
 * and goes back to the photo on close; the page doesn't scroll behind it.
 * Slideshow: a scroll-snapping strip (swipe works without script), arrows, dots, arrow keys on the
 * strip, and autoplay every 5 s when asked (paused under the pointer, while focused, on hidden
 * tabs, and never for reduced motion).
 */
export const GALLERY_SCRIPT = `(function(){var rm=window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches;
document.querySelectorAll(".g-show").forEach(function(s){var tr=s.querySelector(".g-track"),n=tr.children.length,dots=s.querySelectorAll(".g-dots button"),cur=0,t=null,hold=false;
function at(){return Math.round(tr.scrollLeft/Math.max(1,tr.clientWidth))}
function go(i){cur=(i%n+n)%n;tr.scrollTo({left:cur*tr.clientWidth,behavior:rm?"auto":"smooth"})}
function mark(){cur=at();dots.forEach(function(d,j){if(j===cur)d.setAttribute("aria-current","true");else d.removeAttribute("aria-current")})}
var tm;tr.addEventListener("scroll",function(){clearTimeout(tm);tm=setTimeout(mark,60)},{passive:true});
var p=s.querySelector(".g-prev"),x=s.querySelector(".g-next");if(p)p.addEventListener("click",function(){go(at()-1)});if(x)x.addEventListener("click",function(){go(at()+1)});
dots.forEach(function(d,j){d.addEventListener("click",function(){go(j)})});
tr.addEventListener("keydown",function(e){if(e.key==="ArrowRight"){e.preventDefault();go(at()+1)}else if(e.key==="ArrowLeft"){e.preventDefault();go(at()-1)}});
if(s.hasAttribute("data-autoplay")&&!rm&&n>1){var on=function(v){return function(){hold=v}};s.addEventListener("mouseenter",on(true));s.addEventListener("mouseleave",on(false));s.addEventListener("focusin",on(true));s.addEventListener("focusout",on(false));
t=setInterval(function(){if(!hold&&!document.hidden&&!document.querySelector(".g-lb:not([hidden])"))go(at()+1)},5000)}});
var box=null,im,cap,cnt,list=[],idx=0,opener=null,x0=null;
function show(i){idx=(i%list.length+list.length)%list.length;var a=list[idx],pic=a.querySelector("img");im.src=a.getAttribute("href");im.alt=pic?pic.alt:"";cap.textContent=a.getAttribute("data-cap")||"";cap.hidden=!cap.textContent;cnt.textContent=list.length>1?(idx+1)+" / "+list.length:"";box.querySelector(".g-lb-p").hidden=box.querySelector(".g-lb-n").hidden=list.length<2}
function close(){box.hidden=true;document.documentElement.style.overflow="";if(opener)opener.focus()}
function build(){box=document.createElement("div");box.className="g-lb";box.hidden=true;box.setAttribute("role","dialog");box.setAttribute("aria-modal","true");box.setAttribute("aria-label","Photo viewer");
box.innerHTML='<button type="button" class="g-lb-x" aria-label="Close">&times;</button><button type="button" class="g-lb-p" aria-label="Previous photo">&#8249;</button><figure><img alt=""><figcaption></figcaption></figure><button type="button" class="g-lb-n" aria-label="Next photo">&#8250;</button><p class="g-lb-c" aria-live="polite"></p>';
document.body.appendChild(box);im=box.querySelector("img");cap=box.querySelector("figcaption");cnt=box.querySelector(".g-lb-c");
box.querySelector(".g-lb-x").addEventListener("click",close);box.querySelector(".g-lb-p").addEventListener("click",function(){show(idx-1)});box.querySelector(".g-lb-n").addEventListener("click",function(){show(idx+1)});
box.addEventListener("click",function(e){if(e.target===box)close()});
box.addEventListener("keydown",function(e){if(e.key==="Escape"){e.preventDefault();close()}else if(e.key==="ArrowRight")show(idx+1);else if(e.key==="ArrowLeft")show(idx-1);else if(e.key==="Tab"){var b=[].slice.call(box.querySelectorAll("button")).filter(function(x){return !x.hidden});var k=b.indexOf(document.activeElement);e.preventDefault();b[(k+(e.shiftKey?-1:1)+b.length)%b.length].focus()}});
box.addEventListener("pointerdown",function(e){x0=e.clientX});box.addEventListener("pointerup",function(e){if(x0===null)return;var dx=e.clientX-x0;x0=null;if(Math.abs(dx)>50)show(idx+(dx<0?1:-1))})}
document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("[data-lightbox] a.g-open"):null;if(!a||e.ctrlKey||e.metaKey||e.shiftKey)return;e.preventDefault();if(!box)build();
list=[].slice.call(a.closest("[data-lightbox]").querySelectorAll("a.g-open"));opener=a;show(list.indexOf(a));box.hidden=false;document.documentElement.style.overflow="hidden";box.querySelector(".g-lb-x").focus()})})();`;

// ── Pop-up and floating button ──────────────────────────────────────────────

/** Styles for the pop-up and the floating button (added only to pages that have one). */
export const POPUP_CSS = `.pop{position:fixed;inset:0;z-index:900;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(10,14,20,0);transition:background .25s}
.pop[hidden]{display:none}.pop.pop-in{background:rgba(10,14,20,.55)}
.pop-card{position:relative;width:100%;max-width:460px;max-height:calc(100vh - 40px);overflow:auto;background:var(--card);color:var(--ink);border-radius:16px;box-shadow:0 24px 64px rgba(0,0,0,.35);transform:translateY(16px) scale(.98);opacity:0;transition:transform .3s ease,opacity .3s ease}
.pop-in .pop-card{transform:none;opacity:1}
.pop-img{display:block;width:100%;aspect-ratio:16/9;object-fit:cover}
.pop-body{padding:26px 26px 24px}.pop-body h2{margin:0 0 8px;font-size:1.5rem;line-height:1.2}.pop-body p{margin:0 0 18px;color:var(--ink-2)}
.pop-body .btn{width:100%;justify-content:center}
.pop-x{position:absolute;top:10px;right:10px;z-index:1;width:36px;height:36px;border:0;border-radius:50%;background:rgba(255,255,255,.92);color:#111;font-size:22px;line-height:1;cursor:pointer;display:grid;place-items:center;padding:0 0 2px;box-shadow:0 1px 6px rgba(0,0,0,.2)}
.look-classic .pop-card{border-radius:2px}
.float{position:fixed;bottom:20px;z-index:80;display:inline-flex;align-items:center;gap:8px;padding:13px 20px;border-radius:999px;background:var(--a);color:var(--on-a);font-weight:700;font-size:16px;text-decoration:none;box-shadow:0 8px 24px rgba(0,0,0,.28);transition:transform .15s}
.float:hover{transform:translateY(-2px)}.float svg{width:20px;height:20px;flex:none}
.float-right{right:20px}.float-left{left:20px}
@media (max-width:899px){.float.over-bar{bottom:calc(84px + env(safe-area-inset-bottom))}}
@media (max-width:720px){.float-computer{display:none}.float{right:auto;left:auto}.float-right{right:14px}.float-left{left:14px}}
@media (min-width:721px){.float-phone{display:none}}
@media (prefers-reduced-motion:reduce){.pop,.pop-card,.float{transition:none}}
`;

/**
 * The pop-up: opens once its trigger fires (after some seconds, part way down the page, or when
 * the pointer heads for the browser's top edge; on touch screens "when they go to leave" waits
 * 30 s instead), unless this visitor has already seen it (localStorage, or sessionStorage for
 * "once per visit"; "once a week" keeps the time). A real dialog: focus moves in and stays,
 * Escape, the close button, a click outside or its button close it, and focus goes back.
 * In the builder it never opens by itself; the builder opens it with window.__evdPop(true).
 */
export const POPUP_SCRIPT = `(function(){var p=document.getElementById("site-pop");if(!p)return;var card=p.querySelector(".pop-card"),key=p.getAttribute("data-key"),rep=p.getAttribute("data-repeat"),last=null,shown=false;
function seen(){try{var v=rep==="visit"?sessionStorage.getItem(key):localStorage.getItem(key);if(!v)return false;return rep==="week"?Date.now()-(+v)<6048e5:true}catch(e){return false}}
function mark(){try{if(rep==="visit")sessionStorage.setItem(key,"1");else localStorage.setItem(key,String(Date.now()))}catch(e){}}
function open(force){if(!force&&(shown||seen()||document.querySelector(".g-lb:not([hidden])")))return;shown=true;if(!force)mark();last=document.activeElement;p.hidden=false;requestAnimationFrame(function(){requestAnimationFrame(function(){p.classList.add("pop-in")})});p.querySelector(".pop-x").focus()}
function close(){p.classList.remove("pop-in");p.hidden=true;if(last&&last.focus)try{last.focus()}catch(e){}}
window.__evdPop=open;
p.addEventListener("click",function(e){var t=e.target;if(t===p||(t.closest&&t.closest(".pop-x"))||(t.closest&&t.closest(".pop-body a")))close()});
p.addEventListener("keydown",function(e){if(e.key==="Escape"){e.preventDefault();close()}else if(e.key==="Tab"){var f=[].slice.call(card.querySelectorAll("a[href],button"));var i=f.indexOf(document.activeElement);e.preventDefault();f[(i+(e.shiftKey?-1:1)+f.length)%f.length].focus()}});
if(p.hasAttribute("data-editor")||seen())return;
var t=p.getAttribute("data-trigger"),touch=window.matchMedia&&matchMedia("(hover: none)").matches;
if(t==="exit"&&!touch){document.addEventListener("mouseout",function(e){if(!e.relatedTarget&&e.clientY<=0)open()})}
else if(t==="scroll"){var pct=+p.getAttribute("data-scroll")||50;var on=function(){var h=document.documentElement.scrollHeight-innerHeight;if(h>0&&scrollY/h*100>=pct){removeEventListener("scroll",on);open()}};addEventListener("scroll",on,{passive:true});on()}
else{setTimeout(open,(t==="exit"?30:(+p.getAttribute("data-delay")||8))*1000)}})();`;

/** A short stable key for a pop-up's wording: changing the pop-up shows it again to people who saw the old one. */
export function popupKey(parts: string[]): string {
  let h = 5381;
  for (const ch of parts.join("\u0001")) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return `evd-pop-${h.toString(36)}`;
}

/**
 * The owner's tracking (docs/site-builder.md → "Tracking"), configured by window.__evdTags:
 * loads Google Analytics 4 (gtag.js), Google Tag Manager and the Meta Pixel with their standard
 * code (PageView included). With consent on, a small notice asks first and the answer is kept in
 * localStorage ("evd-consent"); nothing loads until OK. Then:
 * - window.evdLead(form): a sent form → Meta "Lead", GA4 "generate_lead", GTM event "evd_lead";
 * - tel:/sms: clicks → Meta "Contact", GA4 "click_to_call" / "click_to_text", GTM "evd_contact";
 * - lead messages from our form frames (the quote form "evform:submitted", form blocks
 *   {evdForm:1, lead}) count as leads when they come from our app's origin.
 */
export const TRACKING_SCRIPT = `(function(){var c=window.__evdTags||{},K="evd-consent",on=false;
function add(src){var s=document.createElement("script");s.async=true;s.src=src;document.head.appendChild(s)}
function load(){if(on)return;on=true;
if(c.ga4||c.gtm)window.dataLayer=window.dataLayer||[];
if(c.ga4){window.gtag=window.gtag||function(){dataLayer.push(arguments)};gtag("js",new Date());gtag("config",c.ga4);add("https://www.googletagmanager.com/gtag/js?id="+encodeURIComponent(c.ga4))}
if(c.gtm){dataLayer.push({"gtm.start":Date.now(),event:"gtm.js"});add("https://www.googletagmanager.com/gtm.js?id="+encodeURIComponent(c.gtm))}
if(c.pixel){!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version="2.0";n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,"script","https://connect.facebook.net/en_US/fbevents.js");fbq("init",c.pixel);fbq("track","PageView")}}
window.evdLead=function(form){if(!on)return;form=String(form||"Form").slice(0,100);if(c.pixel&&window.fbq)fbq("track","Lead",{content_name:form});if(c.ga4&&window.gtag)gtag("event","generate_lead",{form_name:form});if(c.gtm&&window.dataLayer)dataLayer.push({event:"evd_lead",form_name:form})};
function contact(how){if(!on)return;if(c.pixel&&window.fbq)fbq("track","Contact");if(c.ga4&&window.gtag)gtag("event",how==="text"?"click_to_text":"click_to_call");if(c.gtm&&window.dataLayer)dataLayer.push({event:"evd_contact",method:how})}
document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[href]"):null;if(!a)return;var h=a.getAttribute("href")||"";if(/^tel:/i.test(h))contact("call");else if(/^sms:/i.test(h))contact("text")},true);
window.addEventListener("message",function(e){var d=e.data;if(!d||typeof d!=="object"||!c.app||e.origin!==c.app)return;if(d.type==="evform:submitted")window.evdLead("Quote form");else if(d.evdForm===1&&d.lead)window.evdLead(d.lead)});
function ask(){var n=document.createElement("div");n.className="cnote";n.setAttribute("role","region");n.setAttribute("aria-label","Cookies");
n.innerHTML='<p>We use cookies to see how people find this site and to measure our ads.</p><div><button type="button" class="btn btn-accent" data-ok>OK</button><button type="button" class="btn cnote-no">No thanks</button></div>';
document.body.appendChild(n);n.addEventListener("click",function(e){var b=e.target.closest?e.target.closest("button"):null;if(!b)return;var yes=b.hasAttribute("data-ok");try{localStorage.setItem(K,yes?"yes":"no")}catch(x){}n.remove();if(yes)load()})}
if(!c.consent){load();return}var v=null;try{v=localStorage.getItem(K)}catch(x){}if(v==="yes")load();else if(v!=="no"){if(document.body)ask();else document.addEventListener("DOMContentLoaded",ask)}})();`;

export function renderCustomBlock(block: CustomSiteBlock, ctx: BlockRenderContext): string {
  if (block.hidden) return "";
  const html = renderBlockBody(block, ctx);
  return html ? applyLayout(html, block.layout, ctx.animate) : "";
}

function renderBlockBody(block: CustomSiteBlock, ctx: BlockRenderContext): string {
  const id = `b-${block.id}`;
  const t = (field: string) => `block.${block.id}.${field}`;
  const h2 = (heading: string) => (heading ? `<h2 id="${id}-title"${editAttr(ctx, t("heading"))}>${rich(heading)}</h2>` : "");
  switch (block.type) {
    case "text":
      return wrap(block, `${head(id, block.heading, ctx, t("heading"))}<div class="blk-body"${editAttr(ctx, t("body"), true)}>${paragraphs(block.body)}</div>`, ctx);
    case "image_text": {
      const picture = img(block.image);
      const text = `<div class="blk-copy">${h2(block.heading)}<div class="blk-body"${editAttr(ctx, t("body"), true)}>${paragraphs(block.body)}</div>${linkButton(block.button, "btn btn-accent", ctx, t("button.label"))}</div>`;
      return wrap(block, `<div class="blk-split${picture ? "" : " no-image"} img-${block.imageSide}">${picture ? `<figure class="blk-figure">${picture}</figure>` : ""}${text}</div>`, ctx);
    }
    case "gallery": {
      const body = galleryHtml(block, ctx);
      return body ? wrap(block, `${head(id, block.heading, ctx, t("heading"))}${body}`, ctx, block.style === "grid" ? "" : ` blk--g-${block.style}`) : "";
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
    case "marquee": {
      // Two identical halves move by half their width, so the loop is seamless; each half repeats
      // the words until it's long enough to fill a wide screen. Only the first run is read out.
      const sep = MARQUEE_SEPARATORS[block.separator] ?? "";
      const run = (editable: boolean) =>
        block.items.map((it, i) => `<span class="mq-item"${editable ? editAttr(ctx, t(`items.${i}.text`)) : ""}>${rich(it.text)}</span>${sep ? `<span class="mq-sep" aria-hidden="true">${esc(sep)}</span>` : ""}`).join("");
      const chars = block.items.reduce((n, it) => n + it.text.length + 4, 0);
      const repeats = Math.max(1, Math.min(8, Math.ceil(160 / Math.max(1, chars))));
      const half = (first: boolean) =>
        `<div class="mq-half"${first ? "" : ' aria-hidden="true"'}>${first ? run(true) : run(false)}${Array.from({ length: repeats - 1 }, () => `<span class="mq-rep" aria-hidden="true">${run(false)}</span>`).join("")}</div>`;
      const seconds = Math.max(10, Math.round(chars * repeats * (block.speed === "slow" ? 0.5 : block.speed === "fast" ? 0.2 : 0.32)));
      return wrap(
        block,
        `${head(id, block.heading, ctx, t("heading"))}<div class="mq mq-${block.size}${block.reverse ? " mq-rev" : ""}" style="--mq-dur:${seconds}s"><div class="mq-track">${half(true)}${half(false)}</div></div>${PAUSE_BUTTON}`,
        ctx,
        " has-art",
      );
    }
    case "beforeafter": {
      const before = img(block.before);
      const after = img(block.after);
      if (!before || !after) {
        // Only one photo so far: show it (the builder flags the block until both are in).
        const one = before || after;
        return one ? wrap(block, `${head(id, block.heading, ctx, t("heading"))}<figure class="blk-figure ba-one">${one}</figure>`, ctx) : "";
      }
      // The "before" photo is on top, cut at --ba; the range input (keyboard and touch friendly) moves the cut.
      return wrap(
        block,
        `${head(id, block.heading, ctx, t("heading"))}<figure class="ba-wrap"><div class="ba" style="--ba:50%">${after}<div class="ba-before">${before}</div><span class="ba-tag ba-tag-b" aria-hidden="true">Before</span><span class="ba-tag ba-tag-a" aria-hidden="true">After</span><span class="ba-handle" aria-hidden="true"></span><input class="ba-range" type="range" min="0" max="100" value="50" aria-label="Slide to compare before and after"></div>${block.caption || ctx.editor ? `<figcaption${editAttr(ctx, t("caption"))}>${esc(block.caption)}</figcaption>` : ""}</figure>`,
        ctx,
      );
    }
    case "stats":
      return wrap(
        block,
        `${head(id, block.heading, ctx, t("heading"))}<ul class="stats">${block.items
          .map((it, i) => `<li><strong class="stat-num"${block.count ? " data-count" : ""}${editAttr(ctx, t(`items.${i}.value`))}>${esc(it.value)}</strong>${it.label || ctx.editor ? `<span${editAttr(ctx, t(`items.${i}.label`))}>${esc(it.label)}</span>` : ""}</li>`)
          .join("")}</ul>`,
        ctx,
      );
    case "pricing":
      return wrap(
        block,
        `${head(id, block.heading, ctx, t("heading"), block.text || ctx.editor ? `<p${editAttr(ctx, t("text"))}>${esc(block.text)}</p>` : "")}<ul class="plans">${block.items
          .map(
            (it, i) =>
              `<li class="plan${it.featured ? " plan-featured" : ""}">${it.featured ? '<span class="plan-badge">Most popular</span>' : ""}<h3${editAttr(ctx, t(`items.${i}.name`))}>${esc(it.name)}</h3><p class="plan-price"><strong${editAttr(ctx, t(`items.${i}.price`))}>${esc(it.price)}</strong>${it.period || ctx.editor ? ` <span${editAttr(ctx, t(`items.${i}.period`))}>${esc(it.period)}</span>` : ""}</p>${it.features.length ? `<ul class="plan-list">${it.features.map((f) => `<li>${featureIconSvg("check")}<span>${esc(f)}</span></li>`).join("")}</ul>` : ""}${linkButton(it.button, it.featured ? "btn btn-accent" : "btn btn-ghost", ctx)}</li>`,
          )
          .join("")}</ul>`,
        ctx,
      );
    case "team":
      return wrap(
        block,
        `${head(id, block.heading, ctx, t("heading"))}<ul class="team">${block.items
          .map((it, i) => {
            const photo = img(it.photo);
            const initials = it.name.split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase();
            return `<li><div class="team-photo">${photo || `<span aria-hidden="true">${esc(initials)}</span>`}</div><h3${editAttr(ctx, t(`items.${i}.name`))}>${esc(it.name)}</h3>${it.role || ctx.editor ? `<p class="team-role"${editAttr(ctx, t(`items.${i}.role`))}>${esc(it.role)}</p>` : ""}${it.bio || ctx.editor ? `<p class="team-bio"${editAttr(ctx, t(`items.${i}.bio`), true)}>${esc(it.bio)}</p>` : ""}</li>`;
          })
          .join("")}</ul>`,
        ctx,
      );
    case "features":
      return wrap(
        block,
        `${head(id, block.heading, ctx, t("heading"))}<ul class="feats">${block.items
          .map((it, i) => `<li><span class="feat-icon">${featureIconSvg(it.icon)}</span><h3${editAttr(ctx, t(`items.${i}.title`))}>${esc(it.title)}</h3>${it.text || ctx.editor ? `<p${editAttr(ctx, t(`items.${i}.text`))}>${esc(it.text)}</p>` : ""}</li>`)
          .join("")}</ul>`,
        ctx,
      );
    case "logos": {
      const items = block.images.map((im) => img(im)).filter(Boolean);
      return items.length ? wrap(block, `${head(id, block.heading, ctx, t("heading"))}<ul class="logos${block.grayscale ? " logos-grey" : ""}">${items.map((i) => `<li>${i}</li>`).join("")}</ul>`, ctx) : "";
    }
    case "map":
      return wrap(
        block,
        `${head(id, block.heading, ctx, t("heading"))}<iframe class="blk-map-full" src="${esc(mapEmbedUrl(block.address))}" title="Map: ${esc(block.address)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" style="height:${block.height}px"></iframe>`,
        ctx,
      );
    case "spacer":
      return wrap(block, `<div class="spacer${block.line ? " spacer-line" : ""}" style="height:${block.height}px" aria-hidden="true"></div>`, ctx);
    case "posts": {
      const cards = (ctx.posts?.items ?? []).slice(0, block.count);
      if (!cards.length) {
        // Nothing published yet: a note in the builder, nothing on the site.
        return ctx.editor ? wrap(block, `${head(id, block.heading, ctx, t("heading"))}<p class="blk-note">Your latest posts will show here once you publish one (Posts, under Tracking).</p>`, ctx) : "";
      }
      const all = ctx.posts && block.showAll ? `<p class="post-all"><a class="btn btn-ghost" href="${esc(ctx.posts.allHref)}">All ${esc(ctx.posts.allLabel.replace(/==/g, "").toLowerCase())} <span aria-hidden="true">&rarr;</span></a></p>` : "";
      return wrap(block, `${head(id, block.heading, ctx, t("heading"))}${postCardsHtml(cards, "h3", block.showDates)}${all}`, ctx);
    }
    case "form": {
      const textP = block.text || ctx.editor ? `<p${editAttr(ctx, t("text"))}>${esc(block.text)}</p>` : "";
      const intro = block.heading || textP ? `<div class="section-head bform-head">${h2(block.heading)}${textP}</div>` : "";
      const fc = ctx.form;
      // The business's own domain: the form lives in a frame on the app (Turnstile only verifies there).
      if (fc?.frameBase && !ctx.editor && !fc.preview && fc.endpoint) {
        return wrap(
          block,
          `${intro}<div class="bform-frame"><iframe data-bform="${esc(`${fc.frameBase}/${block.id}`)}" title="${esc(block.heading || "Form")}" loading="lazy"></iframe></div>`,
          ctx,
        );
      }
      const form = blockFormHtml(block, ctx);
      return form ? wrap(block, `${intro}${form}`, ctx) : "";
    }
    case "countdown":
      return countdownHtml(block, ctx);
    case "calculator": {
      const textP = block.text || ctx.editor ? `<p${editAttr(ctx, t("text"))}>${esc(block.text)}</p>` : "";
      const intro = block.heading || textP ? `<div class="section-head bform-head">${h2(block.heading)}${textP}</div>` : "";
      const fc = ctx.form;
      // Sending from the business's own domain: in a frame on the app, like a form block.
      if (block.send && fc?.frameBase && !ctx.editor && !fc.preview && fc.endpoint) {
        return wrap(
          block,
          `${intro}<div class="bform-frame calc-frame"><iframe data-bform="${esc(`${fc.frameBase}/${block.id}`)}" title="${esc(block.heading || "Price calculator")}" loading="lazy"></iframe></div>`,
          ctx,
        );
      }
      return wrap(block, `${intro}${calcHtml(block, ctx)}`, ctx);
    }
    case "accordion":
      return wrap(
        block,
        `${head(id, block.heading, ctx, t("heading"))}<div class="acc">${block.items
          .map(
            (it, i) =>
              `<details class="acc-item"${ctx.editor || (block.openFirst && i === 0) ? " open" : ""}><summary><span${editAttr(ctx, t(`items.${i}.title`))}>${rich(it.title)}</span></summary>${it.body || ctx.editor ? `<div class="acc-body"${editAttr(ctx, t(`items.${i}.body`), true)}>${paragraphs(it.body)}</div>` : ""}</details>`,
          )
          .join("")}</div>`,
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
  // A divided block with no background of its own is tinted, unless the block its shape lies
  // over is tinted too; then it keeps the page colour. Either way the shape stands out.
  const tag = (p: string) => OPEN_TAG.exec(p)?.[2] ?? "";
  const tinted = parts.map((p) => /\btone-tinted\b/.test(tag(p)));
  const auto = parts.map((p) => /\bdiv-auto\b/.test(tag(p)));
  const alt = parts.map(() => false);
  const decide = (i: number, j: number) => {
    if (j < 0 || j >= parts.length) return;
    const neighbourTinted = tinted[j] || (auto[j] && !alt[j]);
    if (neighbourTinted && !tinted[i]) alt[i] = true;
  };
  for (let i = parts.length - 1; i >= 0; i--) if (auto[i] && info[i].b) decide(i, i + 1);
  for (let i = 0; i < parts.length; i++) if (auto[i] && info[i].t && !info[i].b) decide(i, i - 1);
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
    if (alt[i]) part = part.replace(OPEN_TAG, (m) => m.replace(/\bdiv-auto\b/, "div-auto div-alt"));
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
    return animate && animate !== "none" && ANIMATIONS.has(animate) ? html.replace(/^<(section|header)\b([^>]*?) class="([^"]*)"/, `<$1$2 class="$3 fx-${animate}"`) : html;
  }
  const cls: string[] = ["lay"];
  if (animate && animate !== "none" && ANIMATIONS.has(animate)) cls.push(`fx-${animate}`);
  if (layout.parallax && layout.bgImage) cls.push("fx-parallax");
  if (layout.hoverZoom) cls.push("fx-hoverzoom");
  if (layout.shadow === "soft" || layout.shadow === "strong") cls.push(`fx-shadow-${layout.shadow}`);
  if (layout.stagger) cls.push("fx-stagger");
  if (layout.tilt) cls.push("fx-tilt");
  if (layout.hideOn === "phone" || layout.hideOn === "computer") cls.push(`hide-${layout.hideOn}`);
  const style: string[] = [];
  if (layout.width && layout.width !== "normal") cls.push(`w-${layout.width}`);
  if (layout.align === "center") cls.push("al-center");
  if (typeof layout.space === "number") style.push(`padding-top:${layout.space}px`, `padding-bottom:${layout.space}px`);
  if (layout.minHeight) {
    cls.push("has-minh");
    style.push(`min-height:${layout.minHeight}px`);
  }
  const color = layout.bgColor && /^#[0-9a-f]{6}$/i.test(layout.bgColor) ? layout.bgColor : null;
  const art = layout.art ?? null;
  // Background art takes the place of a background photo.
  const photo = layout.bgImage && !art ? cssUrl(layout.bgImage) : null;
  const pfx = photo && layout.photoFx ? layout.photoFx : null;
  if (pfx) cls.push(`pfx-${pfx}`);
  // Effects that keep moving get the pause button and off-screen pausing (like art); tilt only follows the pointer.
  if (pfx && pfx !== "tilt") cls.push("has-art");
  if (color) style.push(`background-color:${color}`);
  if (color || photo || art) cls.push("has-bg");
  if (art) cls.push("has-art");
  const ink = layout.ink && layout.ink !== "auto" ? layout.ink : art ? artInk(art) : photo ? "light" : color ? (luminance(color) < 0.4 ? "light" : "dark") : null;
  if (ink) cls.push(`ink-${ink}`);
  if (layout.columns) cls.push(`cols-${Math.round(layout.columns)}`);
  if (typeof layout.split === "number") {
    cls.push("has-split");
    style.push(`--split:${Math.round(layout.split)}%`);
  }
  const divider = dividerStyle(layout.dividerTop, layout.dividerBottom);
  if (divider.length) {
    cls.push("has-div");
    // No background of its own: it gets one (stitchDividers picks tint or page colour) so the shape shows.
    if (!color && !photo && !art && /^\s*<section\b/.test(html) && !/^\s*<section[^>]*\btone-(tinted|brand)\b/.test(html)) cls.push("div-auto");
    style.push(...divider);
  }
  const dim = Math.min(85, Math.max(0, Math.round(layout.bgDim ?? 40))) / 100;
  const gl = pfx && GL_PHOTO_FX.has(pfx) && layout.bgImage ? ` data-fx="${pfx}" data-src="${esc(layout.bgImage)}"` : "";
  // The owner's focal point keeps that part of the photo in view however the block is cropped.
  const pos = layout.bgFocus ? `;background-position:${Math.min(100, Math.max(0, Math.round(layout.bgFocus.x)))}% ${Math.min(100, Math.max(0, Math.round(layout.bgFocus.y)))}%` : "";
  const bg = art
    ? renderArt(art)
    : photo && pfx
      ? `<div class="blk-bg"${gl} aria-hidden="true"><i class="blk-photo" style="background-image:url('${photo}')${pos}"></i><span style="opacity:${dim}"></span></div>${pfx === "tilt" ? "" : PAUSE_BUTTON}`
      : photo
        ? `<div class="blk-bg" aria-hidden="true" style="background-image:url('${photo}')${pos}"><span style="opacity:${dim}"></span></div>`
        : "";
  // Blocks are <section>s; the hero (site parts) is a <header>.
  return html.replace(/^<(section|header)\b([^>]*?) class="([^"]*)"([^>]*)>/, (_m, tagName: string, before: string, classes: string, after: string) => {
    const styleAttr = style.length ? ` style="${style.join(";")}"` : "";
    return `<${tagName}${before} class="${classes} ${cls.join(" ")}"${after.replace(/ style="[^"]*"/, "")}${styleAttr}>${bg}`;
  });
}

// ── Background art ──────────────────────────────────────────────────────────

const HEX6 = /^#[0-9a-f]{6}$/i;

/** The elements each kind of art animates (styled in ART_CSS; the particles are drawn by ART_SCRIPT). */
const ART_LAYERS: Record<ArtKind, string> = {
  gradient: "",
  blobs: "<i></i><i></i><i></i>",
  aurora: "<i></i><i></i>",
  waves: "<i></i><i></i><i></i>",
  particles: "<canvas></canvas>",
  bubbles: "<i></i>".repeat(10),
  dots: "<i></i>",
  lines: "<i></i>",
  grain: "<i></i>",
  shapes3d: "",
  wavegrid3d: "",
  galaxy3d: "",
  globe3d: "",
  blob3d: "",
};

const PAUSE_BUTTON = '<button type="button" class="art-pause" aria-pressed="false" aria-label="Pause the background animation"></button>';

/** Text colour over art: the site's "on main colour" with the site's colours, else from the base colour. */
function artInk(art: BlockArt): "light" | "dark" | "brand" {
  const base = art.colors?.[0];
  return base && HEX6.test(base) ? (luminance(base) < 0.4 ? "light" : "dark") : "brand";
}

/**
 * The art layer (behind the content, under any divider) and its pause button. Colours are
 * checked hex values or the site's own colour variables; everything else is fixed markup.
 */
export function renderArt(art: BlockArt): string {
  const c = (art.colors ?? []).filter((x) => HEX6.test(x));
  const vars = [`--c1:${c[0] ?? "var(--p)"}`, `--c2:${c[1] ?? "var(--a)"}`, `--c3:${c[2] ?? "color-mix(in srgb,var(--c1) 55%,#ffffff)"}`];
  if (art.speed) vars.push(`--art-k:${art.speed === "slow" ? 1.7 : 0.55}`);
  const layers = ART_LAYERS[art.kind] ?? "";
  // A 3D scene is drawn by the effects bundle over a still version of itself (data-fx).
  const scene = ART_3D.has(art.kind) ? ` data-fx="${art.kind}"` : "";
  return `<div class="blk-art${scene ? " art-3d" : ""} art-${art.kind}"${scene} aria-hidden="true" style="${vars.join(";")}">${layers}</div>${PAUSE_BUTTON}`;
}

/** True when the page needs ART_CSS / ART_SCRIPT (art, a moving photo effect or tilt). */
export function usesArt(html: string): boolean {
  return /\b(has-art|pfx-tilt)\b/.test(html);
}

/** True when the page needs BLOCKS_SCRIPT (a before/after slider or counting numbers). */
export function usesBlocksScript(html: string): boolean {
  return /class="ba-range"|\sdata-count[\s>]/.test(html);
}

/**
 * Small page script for blocks that need one: the before/after slider follows its range input,
 * and numbers count up once as they scroll into view (not for visitors who ask for less motion).
 */
export const BLOCKS_SCRIPT = `(function(){Array.prototype.forEach.call(document.querySelectorAll(".ba"),function(b){var r=b.querySelector(".ba-range");if(!r)return;var set=function(){b.style.setProperty("--ba",r.value+"%")};r.addEventListener("input",set);set()});
var ns=document.querySelectorAll(".stat-num[data-count]");if(!ns.length||!("IntersectionObserver" in window)||(window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches))return;
function run(el){var m=/^([^\\d]*)([\\d,]*\\.?\\d+)(.*)$/.exec(el.textContent||"");if(!m)return;var raw=m[2].replace(/,/g,""),end=parseFloat(raw),dec=(raw.split(".")[1]||"").length,comma=m[2].indexOf(",")>=0,t0=null,dur=1400;
function fmt(v){var s=v.toFixed(dec);if(comma){var p=s.split(".");p[0]=p[0].replace(/\\B(?=(\\d{3})+(?!\\d))/g,",");s=p.join(".")}return m[1]+s+m[3]}
function step(ts){if(t0===null)t0=ts;var k=Math.min(1,(ts-t0)/dur),e=1-Math.pow(1-k,3);el.textContent=fmt(end*e);if(k<1)requestAnimationFrame(step)}el.textContent=fmt(0);requestAnimationFrame(step)}
var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){io.unobserve(e.target);run(e.target)}})},{threshold:.4});Array.prototype.forEach.call(ns,function(n){io.observe(n)})})();`;

/** The cards and photos that tilt toward the pointer in a block with "tilt". */
const TILT_TARGETS = ".gallery li,.blk-quotes li,.steps li,.blk-figure,.fact,.door,.rate,.acc-item,.blk-video,.sheet>li,.plan,.team>li,.feats>li,.stats>li";

export function usesTilt(html: string): boolean {
  return /\bfx-tilt\b/.test(html);
}

/** 3D tilt under the pointer, for hover devices that don't ask for less motion. */
export const TILT_SCRIPT = `(function(){if(!window.matchMedia||!matchMedia("(hover: hover)").matches||matchMedia("(prefers-reduced-motion: reduce)").matches)return;
Array.prototype.forEach.call(document.querySelectorAll(".fx-tilt"),function(s){Array.prototype.forEach.call(s.querySelectorAll("${TILT_TARGETS}"),function(el){el.classList.add("tilt-card");
el.addEventListener("pointermove",function(e){var r=el.getBoundingClientRect(),x=(e.clientX-r.left)/r.width-.5,y=(e.clientY-r.top)/r.height-.5;el.style.transform="perspective(900px) rotateX("+(-y*10).toFixed(2)+"deg) rotateY("+(x*12).toFixed(2)+"deg) translateZ(0) scale(1.02)";el.style.setProperty("--gx",((x+.5)*100).toFixed(1)+"%");el.style.setProperty("--gy",((y+.5)*100).toFixed(1)+"%")});
el.addEventListener("pointerleave",function(){el.style.transform=""})})})})();`;

/** True when the page needs FX_LOADER (a 3D scene, a WebGL photo effect, or tilt). */
export function usesFx(html: string): boolean {
  return /\sdata-fx="|\bpfx-tilt\b/.test(html);
}

/**
 * The effects loader, inline on pages that need it: tilt follows the pointer; the effects bundle
 * (three.js and our shaders, served by the app) is fetched only when such a block comes near the
 * screen, and only on devices that can run it: WebGL, no reduced motion or data saver, 4+ cores
 * and 4+ GB where the browser says. Everywhere else the still version simply stays.
 */
export function fxLoaderScript(src: string | null): string {
  const cfg = JSON.stringify({ src: src && /^https:\/\/[^\s"'<>]+$/.test(src) ? src : null }).replace(/</g, "\\u003c");
  return `(function(c){var rm=!!(window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches);
if(!rm&&window.matchMedia&&matchMedia("(hover: hover)").matches)Array.prototype.forEach.call(document.querySelectorAll(".pfx-tilt"),function(s){var b=s.querySelector(".blk-photo");if(!b)return;s.addEventListener("pointermove",function(e){var r=s.getBoundingClientRect();b.style.setProperty("--rx",(((e.clientY-r.top)/r.height-.5)*-7).toFixed(2)+"deg");b.style.setProperty("--ry",(((e.clientX-r.left)/r.width-.5)*9).toFixed(2)+"deg")});s.addEventListener("pointerleave",function(){b.style.setProperty("--rx","0deg");b.style.setProperty("--ry","0deg")})});
var els=document.querySelectorAll("[data-fx]");if(!els.length||rm||!c.src)return;var n=navigator;if(n.connection&&n.connection.saveData)return;if(n.deviceMemory&&n.deviceMemory<4)return;if(n.hardwareConcurrency&&n.hardwareConcurrency<4)return;
try{var t=document.createElement("canvas");if(!(t.getContext("webgl2")||t.getContext("webgl")))return}catch(e){return}
var done=false;function load(){if(done)return;done=true;var s=document.createElement("script");s.src=c.src;s.async=true;document.head.appendChild(s)}
if(!("IntersectionObserver" in window))return load();var io=new IntersectionObserver(function(es){for(var i=0;i<es.length;i++)if(es[i].isIntersecting){io.disconnect();load();return}},{rootMargin:"500px"});for(var i=0;i<els.length;i++)io.observe(els[i])})(${cfg});`;
}

const WAVE_TILE = encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 100" preserveAspectRatio="none"><path d="M0 50C150 0 150 0 300 50S450 100 600 50V100H0Z"/></svg>');
const NOISE_TILE = encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="220" height="220"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="3" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>',
);

/** Styles for background art; only on pages that use it. Moves only transforms and opacity where it can. */
export const ART_CSS = `
.blk-art{position:absolute;left:0;right:0;top:calc(-1 * var(--bt,0px));bottom:calc(-1 * var(--bb,0px));overflow:hidden;z-index:0;background:var(--c1);pointer-events:none;--d:calc(var(--art-k,1) * 1s)}
.blk-art>*{position:absolute;display:block}
.art-pause{position:absolute;right:14px;bottom:calc(14px + var(--bb,0px));z-index:3;width:32px;height:32px;padding:0;border-radius:50%;border:0;background:rgba(0,0,0,.38);cursor:pointer;opacity:.6;transition:opacity .2s}
.art-pause:hover,.art-pause:focus-visible{opacity:1}
.art-pause::before,.art-pause::after{content:"";position:absolute;top:10px;width:4px;height:12px;background:#fff;border-radius:1px}
.art-pause::before{left:10px}.art-pause::after{right:10px}
.art-paused .art-pause::before{left:12px;width:0;height:0;background:none;border-style:solid;border-width:6px 0 6px 10px;border-color:transparent transparent transparent #fff;border-radius:0}
.art-paused .art-pause::after{display:none}
:is(.art-paused,.art-idle) :is(.blk-art,.blk-art *,.blk-art::before){animation-play-state:paused!important}
.ink-brand{color:var(--on-p)}
.ink-brand h2,.ink-brand h3,.ink-brand a:not(.btn){color:inherit}
.ink-brand .section-head p,.ink-brand .blk-caption{color:inherit;opacity:.85}
.art-gradient{background:linear-gradient(120deg,var(--c1),var(--c3),var(--c2),var(--c1));background-size:300% 300%;animation:art-pan calc(var(--d) * 16) ease-in-out infinite alternate}
@keyframes art-pan{to{background-position:100% 50%}}
.art-blobs>i{width:46vmax;height:46vmax;border-radius:50%;filter:blur(64px);opacity:.85;will-change:transform}
.art-blobs>i:nth-child(1){background:var(--c2);left:-12%;top:-35%;animation:art-f1 calc(var(--d) * 22) ease-in-out infinite alternate}
.art-blobs>i:nth-child(2){background:var(--c3);right:-14%;top:5%;animation:art-f2 calc(var(--d) * 27) ease-in-out infinite alternate}
.art-blobs>i:nth-child(3){background:var(--c2);left:32%;bottom:-45%;opacity:.55;animation:art-f3 calc(var(--d) * 31) ease-in-out infinite alternate}
@keyframes art-f1{to{transform:translate(32%,28%) scale(1.15)}}
@keyframes art-f2{to{transform:translate(-36%,22%) scale(.85)}}
@keyframes art-f3{to{transform:translate(-22%,-32%) scale(1.2)}}
.art-aurora>i{inset:-60%;filter:blur(48px);opacity:.75;will-change:transform}
.art-aurora>i:nth-child(1){background:conic-gradient(from 0deg at 42% 50%,transparent,var(--c2),transparent 28%,var(--c3),transparent 58%);animation:art-spin calc(var(--d) * 40) linear infinite}
.art-aurora>i:nth-child(2){background:conic-gradient(from 180deg at 58% 50%,transparent,var(--c3),transparent 34%,var(--c2),transparent 68%);animation:art-spin calc(var(--d) * 56) linear infinite reverse}
@keyframes art-spin{to{transform:rotate(1turn)}}
.art-waves{background:linear-gradient(180deg,var(--c1),color-mix(in srgb,var(--c1) 78%,var(--c2)))}
.art-waves>i{left:0;bottom:0;width:calc(100% + 600px);background:var(--c2);-webkit-mask:url('data:image/svg+xml,${WAVE_TILE}') repeat-x 0 100%/600px 100%;mask:url('data:image/svg+xml,${WAVE_TILE}') repeat-x 0 100%/600px 100%;animation:art-wave calc(var(--d) * 14) linear infinite;will-change:transform}
.art-waves>i:nth-child(1){height:62%;opacity:.22;animation-duration:calc(var(--d) * 23)}
.art-waves>i:nth-child(2){height:46%;opacity:.38;background:var(--c3);animation-direction:reverse;animation-duration:calc(var(--d) * 17)}
.art-waves>i:nth-child(3){height:30%;opacity:.55}
@keyframes art-wave{from{transform:translateX(-600px)}to{transform:translateX(0)}}
.art-particles{background:radial-gradient(130% 120% at 50% 0%,color-mix(in srgb,var(--c1) 82%,#fff),var(--c1) 55%,color-mix(in srgb,var(--c1) 75%,#000))}
.art-particles>canvas{inset:0;width:100%;height:100%}
.art-bubbles{background:linear-gradient(180deg,var(--c1),color-mix(in srgb,var(--c1) 70%,var(--c3)))}
.art-bubbles>i{bottom:-15%;border-radius:50%;background:color-mix(in srgb,var(--c2) 30%,transparent);border:1px solid color-mix(in srgb,var(--c2) 65%,transparent);animation:art-rise calc(var(--d) * 16) linear infinite}
${[
  [6, 40, 0, 1],
  [14, 18, -6, 0.8],
  [24, 64, -11, 1.25],
  [35, 26, -3, 0.9],
  [46, 48, -9, 1.1],
  [57, 14, -1, 0.7],
  [66, 36, -13, 1],
  [75, 56, -5, 1.3],
  [85, 22, -8, 0.85],
  [93, 42, -2, 1.05],
]
  .map(([left, size, delay, k], i) => `.art-bubbles>i:nth-child(${i + 1}){left:${left}%;width:${size}px;height:${size}px;animation-delay:calc(var(--d) * ${delay});animation-duration:calc(var(--d) * ${(16 * k).toFixed(1)})}`)
  .join("\n")}
@keyframes art-rise{from{bottom:-15%;transform:translateX(0)}50%{transform:translateX(18px)}to{bottom:112%;transform:translateX(-6px)}}
.art-dots>i,.art-lines>i{inset:-80px}
.art-dots>i{background-image:radial-gradient(color-mix(in srgb,var(--c2) 75%,transparent) 1.7px,transparent 2.2px);background-size:28px 28px;animation:art-drift calc(var(--d) * 6) linear infinite;will-change:transform}
@keyframes art-drift{to{transform:translate(28px,28px)}}
.art-lines>i{background:repeating-linear-gradient(45deg,color-mix(in srgb,var(--c2) 40%,transparent) 0 2px,transparent 2px 24px);animation:art-lines calc(var(--d) * 3) linear infinite;will-change:transform}
@keyframes art-lines{to{transform:translateX(33.94px)}}
.art-grain{background:radial-gradient(120% 120% at 20% 10%,var(--c3),var(--c1) 60%,color-mix(in srgb,var(--c1) 72%,#000))}
.art-grain>i{inset:-100%;background-image:url('data:image/svg+xml,${NOISE_TILE}');opacity:.42;mix-blend-mode:overlay;animation:art-grain calc(var(--d) * .9) steps(6) infinite}
@keyframes art-grain{0%{transform:translate(0,0)}17%{transform:translate(-7%,4%)}33%{transform:translate(5%,-6%)}50%{transform:translate(-3%,8%)}67%{transform:translate(8%,2%)}83%{transform:translate(-6%,-4%)}}
.fx-canvas{position:absolute;inset:0;width:100%;height:100%;display:block;opacity:0;transition:opacity .9s ease}
.fx-canvas.fx-ready{opacity:1}
.blk-bg>.fx-canvas{z-index:1}.blk-bg>span{z-index:2}
.art-3d{background:radial-gradient(55% 75% at 72% 38%,color-mix(in srgb,var(--c2) 42%,transparent),transparent 70%),radial-gradient(45% 60% at 18% 78%,color-mix(in srgb,var(--c3) 38%,transparent),transparent 70%),var(--c1)}
.art-galaxy3d,.art-globe3d{background:radial-gradient(40% 55% at 66% 45%,color-mix(in srgb,var(--c2) 35%,transparent),transparent 70%),radial-gradient(120% 120% at 50% 50%,var(--c1),color-mix(in srgb,var(--c1) 70%,#000))}
.blk-photo{position:absolute;inset:0;background-size:cover;background-position:center}
:is(.pfx-pan,.pfx-zoom,.pfx-tilt) .blk-bg{overflow:hidden}
.pfx-pan .blk-photo{animation:pfx-pan calc(var(--fx-dur,.7s) * 50) ease-in-out infinite alternate;will-change:transform}
.pfx-zoom .blk-photo{animation:pfx-zoom calc(var(--fx-dur,.7s) * 34) ease-in-out infinite alternate;will-change:transform}
.pfx-tilt .blk-photo{transform:perspective(1100px) rotateX(var(--rx,0deg)) rotateY(var(--ry,0deg)) scale(1.1);transition:transform .35s ease-out}
:is(.art-paused,.art-idle) .blk-photo{animation-play-state:paused!important}
@keyframes pfx-pan{from{transform:scale(1.16) translateX(-5%)}to{transform:scale(1.16) translateX(5%)}}
@keyframes pfx-zoom{from{transform:scale(1)}to{transform:scale(1.18)}}
@media (prefers-reduced-motion:reduce){.blk-art,.blk-art *,.blk-photo{animation:none!important}.art-pause{display:none}}
`;

/**
 * Background art's page script: the pause buttons, pausing art that's off screen or in a hidden
 * tab, and drawing the particles (a still frame for visitors who ask for less motion).
 */
export const ART_SCRIPT = `(function(){var rm=!!(window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches);var secs=document.querySelectorAll(".has-art");if(!secs.length)return;
var io="IntersectionObserver" in window?new IntersectionObserver(function(es){es.forEach(function(e){e.target.classList.toggle("art-idle",!e.isIntersecting);if(e.isIntersecting&&e.target._artRun)e.target._artRun()})},{rootMargin:"80px"}):null;
Array.prototype.forEach.call(secs,function(sec){var b=sec.querySelector(".art-pause");if(b)b.addEventListener("click",function(ev){ev.stopPropagation();var p=sec.classList.toggle("art-paused");b.setAttribute("aria-pressed",p?"true":"false");b.setAttribute("aria-label",p?"Play the background animation":"Pause the background animation");if(!p&&sec._artRun)sec._artRun()});
if(io)io.observe(sec);var cv=sec.querySelector(".art-particles>canvas");if(cv)particles(cv,sec)});
document.addEventListener("visibilitychange",function(){if(!document.hidden)Array.prototype.forEach.call(secs,function(s){if(s._artRun)s._artRun()})});
function particles(cv,sec){var ctx=cv.getContext("2d");if(!ctx)return;var art=cv.parentNode,cs=getComputedStyle(art),col=(cs.getPropertyValue("--c2")||"").trim()||"#ffffff",k=parseFloat(cs.getPropertyValue("--art-k"))||1,dpr=Math.min(2,window.devicePixelRatio||1),W=0,H=0,pts=[],running=false;
function size(){var r=art.getBoundingClientRect();W=r.width;H=r.height;cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);var n=Math.max(12,Math.min(90,Math.round(W*H/11000)));pts=[];for(var i=0;i<n;i++)pts.push({x:Math.random()*W,y:Math.random()*H,vx:(Math.random()-.5)*.4/k,vy:(Math.random()-.5)*.4/k,r:1+Math.random()*1.8})}
function draw(move){ctx.clearRect(0,0,W,H);ctx.fillStyle=col;ctx.strokeStyle=col;ctx.lineWidth=1;for(var i=0;i<pts.length;i++){var p=pts[i];if(move){p.x+=p.vx;p.y+=p.vy;if(p.x<0)p.x+=W;if(p.x>W)p.x-=W;if(p.y<0)p.y+=H;if(p.y>H)p.y-=H}ctx.globalAlpha=.85;ctx.beginPath();ctx.arc(p.x,p.y,p.r,0,6.283);ctx.fill()}
for(i=0;i<pts.length;i++)for(var j=i+1;j<pts.length;j++){var dx=pts[i].x-pts[j].x,dy=pts[i].y-pts[j].y,d=dx*dx+dy*dy;if(d<12100){ctx.globalAlpha=(1-Math.sqrt(d)/110)*.45;ctx.beginPath();ctx.moveTo(pts[i].x,pts[i].y);ctx.lineTo(pts[j].x,pts[j].y);ctx.stroke()}}ctx.globalAlpha=1}
function live(){return !rm&&!document.hidden&&!sec.classList.contains("art-paused")&&!sec.classList.contains("art-idle")}
function tick(){if(!live()){running=false;return}draw(true);requestAnimationFrame(tick)}
sec._artRun=function(){if(!running&&live()){running=true;requestAnimationFrame(tick)}};
size();draw(false);sec._artRun();var t;window.addEventListener("resize",function(){clearTimeout(t);t=setTimeout(function(){size();draw(false)},150)})}})();`;

/** The lists whose items come in one by one with "stagger". */
const STAGGER_LISTS = ".gallery,.blk-quotes,.steps,.sheet,.facts,.blk-buttons,.highlights,.blk-contact,.blk-social,.acc,.stats,.plans,.team,.feats,.logos";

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
:where(.div-auto){background-color:var(--p-soft)}
:where(.div-auto.div-alt){background-color:var(--paper)}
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
.hl{background:none;color:inherit;padding:0 .06em;background-image:linear-gradient(transparent 56%,color-mix(in srgb,var(--a) 50%,transparent) 56%);background-repeat:no-repeat;background-size:100% 100%;transition:background-size calc(var(--fx-dur,.7s) * 1.4) cubic-bezier(.65,0,.25,1) calc(var(--fx-dur,.7s) * .5);-webkit-box-decoration-break:clone;box-decoration-break:clone}
.fx-on :is(${REVEAL_SELECTOR}):not(.fx-in) .hl{background-size:0% 100%}
.blk--marquee{overflow:hidden}
.blk--marquee.tone-brand,.blk--marquee.tone-tinted,.blk--marquee.tone-brand+.flow,.blk--marquee.tone-tinted+.flow{padding-top:28px}
.blk--marquee:not([style*="padding"]){padding-bottom:28px}
.mq{width:100vw;margin-left:calc(50% - 50vw);overflow:hidden;-webkit-mask-image:linear-gradient(90deg,transparent,#000 6%,#000 94%,transparent);mask-image:linear-gradient(90deg,transparent,#000 6%,#000 94%,transparent)}
.mq-track{display:flex;width:max-content;animation:mq var(--mq-dur,30s) linear infinite}
.mq-rev .mq-track{animation-direction:reverse}
.mq-half,.mq-rep{display:flex;flex:none;align-items:center}
.mq-item,.mq-sep{flex:none;white-space:nowrap;padding:0 .6em}
.mq-large{font-weight:800;font-size:clamp(1.6rem,4.4vw,3rem);line-height:1.2;text-transform:uppercase;letter-spacing:.01em}
.mq-small{font-weight:600;font-size:1.05rem;letter-spacing:.04em;text-transform:uppercase}
.mq-sep{opacity:.55}
@keyframes mq{to{transform:translateX(-50%)}}
@media (hover:hover){.mq:hover .mq-track{animation-play-state:paused}}
:is(.art-paused,.art-idle) .mq-track{animation-play-state:paused}
.blk--marquee>.art-pause{bottom:6px;right:6px;width:24px;height:24px;transform:scale(.8);transform-origin:100% 100%}
@media (prefers-reduced-motion:reduce){.mq-track{animation:none;width:auto;flex-wrap:wrap;justify-content:center}.mq-half[aria-hidden],.mq-rep{display:none}.mq-half{flex-wrap:wrap;justify-content:center;flex:1}.mq-item{white-space:normal}.mq{width:auto;margin-left:0;-webkit-mask-image:none;mask-image:none}}
.acc{display:grid;gap:10px;max-width:860px}
.al-center .acc{margin-inline:auto;text-align:left}
.acc-item{background:var(--card);color:var(--ink);border:1px solid var(--rule);border-radius:12px;overflow:hidden}
.acc-item summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:18px 20px;font-weight:700;font-size:1.06rem}
.acc-item summary::-webkit-details-marker{display:none}
.acc-item summary::after{content:"";flex:none;width:10px;height:10px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(45deg) translateY(-3px);transition:transform .25s ease}
.acc-item[open] summary::after{transform:rotate(-135deg) translateY(-2px)}
.acc-item summary:focus-visible{outline:3px solid var(--a);outline-offset:-3px}
.acc-body{padding:0 20px 18px;color:var(--ink-2)}
.acc-body p{margin:0 0 .8em}.acc-body p:last-child{margin-bottom:0}
.tilt-card{transition:transform .25s ease-out;transform-style:preserve-3d;will-change:transform;position:relative}
.tilt-card::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;background:radial-gradient(circle at var(--gx,50%) var(--gy,50%),rgba(255,255,255,.22),transparent 55%);opacity:0;transition:opacity .25s}
.tilt-card:hover::after{opacity:1}
.hx{position:relative}
.hx>.wrap{position:relative;z-index:1}
.hx-solo .hero-grid,.hx-behind .hero-grid{grid-template-columns:minmax(0,1fr)}
.hx-solo .hero-text,.hx-behind .hero-text{max-width:760px}
.hx.al-center .hero-text{margin-inline:auto;text-align:center}
.hx.al-center .ctas{justify-content:center}
.hx.al-center .rating{justify-content:center}
.hx-behind{background:var(--p-deep)}
.hx.has-minh,.hx-screen{display:flex;flex-direction:column;justify-content:center}
.hx-screen{min-height:100vh;min-height:100svh}
.hx.has-minh>.wrap,.hx-screen>.wrap{width:100%}
header.hx.hx:is(.ink-light,.ink-dark,.ink-brand) :is(h1,.sub,.kicker){color:inherit}
header.hx.hx.ink-light .rating{background:rgba(255,255,255,.14);border-color:rgba(255,255,255,.35);color:#fff}
header.hx.hx.has-div{overflow:visible}
.blk--marquee.has-div{overflow:clip;overflow-clip-margin:border-box}
.hx.ink-light .btn-ghost{color:#fff;border-color:rgba(255,255,255,.75);background:rgba(255,255,255,.06)}
.hx.ink-dark .btn-ghost{color:inherit;border-color:currentColor;background:transparent}
.top-sticky{position:sticky;top:0;z-index:40}
div.top.top.ink-light,div.top.top.ink-light :is(.brand,.wordmark,.menu a,.top-links a:not(.btn)){color:#fff}
div.top.top.ink-dark,div.top.top.ink-dark :is(.brand,.wordmark,.menu a,.top-links a:not(.btn)){color:#15202a}
.top-btn{padding:8px 16px;font-size:15px;min-height:0}
.announce{background:var(--p-deep);text-align:center;font-weight:600;font-size:14px;padding:9px 16px;line-height:1.35}
.announce.ink-light,.announce.ink-light a{color:#fff}.announce.ink-dark,.announce.ink-dark a{color:#15202a}
.announce a{text-decoration:underline;text-underline-offset:3px}
footer.foot.foot.ink-light,footer.foot.foot.ink-light :is(a,.foot-name,p){color:#fff}
footer.foot.foot.ink-dark,footer.foot.foot.ink-dark :is(a,.foot-name,p){color:#15202a}
.foot-text p{margin:0 0 .6em;opacity:.9;max-width:52ch}
.foot-links ul,.foot-social{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px 18px}
.foot-social{margin-top:6px;gap:8px}
.foot-social a{display:inline-block;padding:4px 12px;border:1px solid currentColor;border-radius:999px;text-decoration:none;font-size:14px}
.foot-copy{grid-column:1/-1;opacity:.75}
.ba-wrap{margin:0}
.ba{position:relative;overflow:hidden;border-radius:var(--radius,10px);aspect-ratio:16/10;background:var(--card);user-select:none;touch-action:pan-y}
.ba img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.ba-before{position:absolute;inset:0;clip-path:inset(0 calc(100% - var(--ba,50%)) 0 0)}
.ba-handle{position:absolute;top:0;bottom:0;left:var(--ba,50%);width:3px;margin-left:-1.5px;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.15);pointer-events:none}
.ba-handle::after{content:"\\2194";position:absolute;top:50%;left:50%;width:42px;height:42px;margin:-21px 0 0 -21px;border-radius:50%;background:#fff;color:#15202a;display:grid;place-items:center;font-size:20px;font-weight:700;box-shadow:0 2px 10px rgba(0,0,0,.3)}
.ba-tag{position:absolute;top:12px;padding:4px 10px;border-radius:999px;background:rgba(0,0,0,.55);color:#fff;font-size:13px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;pointer-events:none}
.ba-tag-b{left:12px}.ba-tag-a{right:12px}
.ba-range{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:ew-resize;-webkit-appearance:none;appearance:none}
.ba-range:focus-visible+*,.ba:focus-within .ba-handle::after{outline:3px solid var(--a);outline-offset:2px}
.ba-wrap figcaption{margin-top:10px;color:var(--ink-2);font-size:15px}
.stats{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:24px;text-align:center}
.stat-num{display:block;font-size:clamp(2.2rem,6vw,3.4rem);font-weight:900;line-height:1.05;letter-spacing:-.02em;font-variant-numeric:tabular-nums;color:var(--p-deep)}
.tone-brand .stat-num,.ink-light .stat-num{color:inherit}
.stats span{display:block;margin-top:6px;font-weight:600;opacity:.85}
.plans{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:20px;align-items:stretch}
.plan{position:relative;display:flex;flex-direction:column;gap:12px;background:var(--card);color:var(--ink);border:1px solid var(--rule);border-radius:var(--radius,14px);padding:26px 24px}
.plan-featured{border:2px solid var(--a);box-shadow:0 18px 40px -18px rgba(15,23,42,.35)}
.plan-badge{position:absolute;top:-13px;left:24px;background:var(--a);color:var(--on-a);font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;padding:4px 10px;border-radius:999px}
.plan h3{margin:0;font-size:1.15rem}
.plan-price{margin:0;color:var(--ink-2)}.plan-price strong{font-size:2.2rem;font-weight:900;color:var(--ink);letter-spacing:-.02em}
.plan-list{list-style:none;margin:0;padding:0;display:grid;gap:8px;flex:1;align-content:start}
.plan-list li{display:flex;gap:8px;align-items:flex-start}.plan-list svg{width:18px;height:18px;flex:none;margin-top:3px;color:var(--a)}
.plan .btn{align-self:stretch;justify-content:center}
.team{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:28px;text-align:center}
.team-photo{width:132px;height:132px;margin:0 auto 14px;border-radius:50%;overflow:hidden;background:var(--p-soft);display:grid;place-items:center;font-size:2.2rem;font-weight:800;color:var(--p-deep)}
.team-photo img{width:100%;height:100%;object-fit:cover}
.team h3{margin:0;font-size:1.1rem}.team-role{margin:4px 0 0;font-weight:600;opacity:.75}.team-bio{margin:8px 0 0;font-size:15px;opacity:.85}
.feats{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:26px}
.feat-icon{width:52px;height:52px;border-radius:14px;display:grid;place-items:center;background:color-mix(in srgb,var(--a) 16%,transparent);color:var(--p-deep);margin-bottom:12px}
.tone-brand .feat-icon,.ink-light .feat-icon{color:inherit;background:rgba(255,255,255,.14)}
.feat-icon svg{width:26px;height:26px}
.feats h3{margin:0 0 6px;font-size:1.1rem}.feats p{margin:0;opacity:.85}
.al-center .feats li{text-align:center}.al-center .feat-icon{margin-inline:auto}
.logos{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:28px 44px}
.logos img{max-height:56px;max-width:160px;width:auto;object-fit:contain;transition:filter .25s,opacity .25s}
.logos-grey img{filter:grayscale(1);opacity:.7}.logos-grey li:hover img{filter:none;opacity:1}
.blk-map-full{display:block;width:100%;border:0;border-radius:var(--radius,10px)}
.blk--spacer{padding-top:0;padding-bottom:0}
.spacer{position:relative}.spacer-line::after{content:"";position:absolute;left:0;right:0;top:50%;border-top:1px solid var(--rule)}
:is(.cols-2) :is(.stats,.plans,.team,.feats){grid-template-columns:repeat(2,minmax(0,1fr))}
:is(.cols-3) :is(.stats,.plans,.team,.feats){grid-template-columns:repeat(3,minmax(0,1fr))}
:is(.cols-4) :is(.stats,.plans,.team,.feats){grid-template-columns:repeat(4,minmax(0,1fr))}
@media (max-width:720px){:is(.cols-3,.cols-4) :is(.stats,.team,.feats){grid-template-columns:repeat(2,minmax(0,1fr))}:is(.cols-2,.cols-3,.cols-4) .plans{grid-template-columns:1fr}}
@media (max-width:720px){.hide-phone{display:none!important}}
@media (min-width:721px){.hide-computer{display:none!important}}
/* gallery styles, captions and the viewer */
.gallery li{position:relative}.g-open{display:block;width:100%;height:100%;cursor:zoom-in}
.g-cap{position:absolute;left:0;right:0;bottom:0;padding:22px 12px 9px;font-size:13px;line-height:1.35;color:#fff;background:linear-gradient(transparent,rgba(0,0,0,.62));pointer-events:none}
.g-masonry{list-style:none;margin:0;padding:0;columns:3 220px;column-gap:14px}
.g-masonry li{break-inside:avoid;margin:0 0 14px}.g-masonry figure{margin:0}
.g-masonry img{display:block;width:100%;height:auto;border-radius:10px}
.g-masonry figcaption{font-size:14px;color:var(--ink-2);padding:7px 2px 0}
.cols-2 .g-masonry{column-count:2}.cols-3 .g-masonry{column-count:3}.cols-4 .g-masonry{column-count:4}.cols-5 .g-masonry{column-count:5}.cols-6 .g-masonry{column-count:6}
@media (max-width:720px){.g-masonry{columns:2!important;column-gap:10px}.g-masonry li{margin-bottom:10px}}
.g-show{position:relative}
.g-track{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;scrollbar-width:none;border-radius:12px;outline-offset:3px}
.g-track::-webkit-scrollbar{display:none}
.g-slide{flex:0 0 100%;scroll-snap-align:start;margin:0;position:relative;aspect-ratio:16/9;background:var(--rule)}
.g-slide img,.g-slide .g-open{display:block;width:100%;height:100%}.g-slide img{object-fit:cover}
.g-slide figcaption{position:absolute;left:0;right:0;bottom:0;padding:36px 20px 16px;color:#fff;font-size:15px;background:linear-gradient(transparent,rgba(0,0,0,.6));pointer-events:none}
.g-prev,.g-next{position:absolute;top:calc(50% - 14px);transform:translateY(-50%);width:44px;height:44px;border:0;border-radius:50%;background:rgba(255,255,255,.92);color:#111;font-size:28px;line-height:1;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.25);display:grid;place-items:center;padding:0 0 3px}
.g-prev{left:12px}.g-next{right:12px}
.g-dots{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:14px}
.g-dots button{width:10px;height:10px;border-radius:50%;border:0;padding:0;background:currentColor;opacity:.25;cursor:pointer}
.g-dots button[aria-current="true"]{opacity:1;background:var(--p)}
.ink-light .g-dots button[aria-current="true"],.tone-brand .g-dots button[aria-current="true"]{background:currentColor}
@media (max-width:720px){.g-slide{aspect-ratio:4/3}.g-prev,.g-next{width:38px;height:38px;font-size:24px}}
.look-classic .g-masonry img,.look-classic .g-track{border-radius:0}
.g-lb{position:fixed;inset:0;z-index:1000;background:rgba(8,10,14,.94);display:flex;align-items:center;justify-content:center;touch-action:pan-y;color:#fff}
.g-lb[hidden]{display:none}
.g-lb figure{margin:0;display:flex;flex-direction:column;align-items:center;max-width:92vw}
.g-lb img{max-width:92vw;max-height:80vh;object-fit:contain;border-radius:4px;user-select:none;-webkit-user-drag:none}
.g-lb figcaption{margin-top:12px;max-width:60em;text-align:center;font-size:15px;color:#e5e7eb}
.g-lb button{position:absolute;border:0;background:rgba(255,255,255,.12);color:#fff;width:48px;height:48px;border-radius:50%;font-size:30px;line-height:1;cursor:pointer;display:grid;place-items:center;padding:0 0 3px}
.g-lb button:hover,.g-lb button:focus-visible{background:rgba(255,255,255,.25)}
.g-lb-x{top:14px;right:14px}.g-lb-p{left:14px;top:50%;transform:translateY(-50%)}.g-lb-n{right:14px;top:50%;transform:translateY(-50%)}
.g-lb-c{position:absolute;bottom:12px;left:0;right:0;margin:0;text-align:center;font-size:13px;color:#9ca3af}
@media (max-width:720px){.g-lb-p,.g-lb-n{top:auto;bottom:40px;transform:none}}
/* tracking: the cookie notice */
.cnote{position:fixed;left:16px;bottom:16px;z-index:850;max-width:360px;background:var(--card);color:var(--ink);border:1px solid var(--rule);border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.18);padding:14px 16px;font-size:14px}
.cnote p{margin:0 0 10px}.cnote div{display:flex;gap:8px}.cnote .btn{min-height:38px;padding:0 16px;font-size:14px}
.cnote-no{background:transparent;color:var(--ink);border:1px solid var(--rule)}
@media (max-width:899px){.cnote{left:10px;right:10px;max-width:none;bottom:calc(80px + env(safe-area-inset-bottom))}}
/* posts: cards, the list page, one post */
.post-cards{list-style:none;margin:0;padding:0;display:grid;gap:22px;grid-template-columns:repeat(auto-fill,minmax(260px,1fr))}
.post-card a{display:flex;flex-direction:column;height:100%;background:var(--card);color:var(--ink);text-decoration:none;border:1px solid var(--rule);border-radius:14px;overflow:hidden;transition:transform .15s,box-shadow .15s}
.post-card a:hover{transform:translateY(-2px);box-shadow:0 10px 26px rgba(16,24,32,.1)}
.post-card-img{display:block;aspect-ratio:16/10;overflow:hidden;background:var(--rule)}.post-card-img img{width:100%;height:100%;object-fit:cover;display:block}
.post-card-body{display:flex;flex-direction:column;gap:8px;padding:18px 20px 20px;flex:1}
.post-date{font-size:13px;color:var(--ink-2)}.post-draft{display:inline-block;padding:1px 7px;border-radius:999px;background:#fef3c7;color:#92400e;font-size:12px;font-weight:600}
.post-card-title{margin:0;font-size:1.2rem;line-height:1.3}.post-excerpt{color:var(--ink-2);font-size:15px}
.post-read{margin-top:auto;font-weight:600;color:var(--p)}.ink-light .post-read{color:inherit}
.post-all{margin:22px 0 0}
.post{max-width:720px}.post-cover{margin:0 0 28px}.post-cover img{display:block;width:100%;max-height:460px;object-fit:cover;border-radius:14px}
.post-body{font-size:1.08rem;line-height:1.7}.post-body>*{margin:0 0 1.1em}.post-body h2{font-size:1.6rem;margin-top:1.6em;line-height:1.25}.post-body h3{font-size:1.25rem;margin-top:1.4em}
.post-body ul,.post-body ol{padding-left:1.3em}.post-body li{margin:.3em 0}
.post-body blockquote{margin-left:0;padding:4px 0 4px 18px;border-left:4px solid var(--a);color:var(--ink-2);font-style:italic}
.post-body a{color:var(--p);text-decoration:underline}
.post-img img{display:block;max-width:100%;max-height:560px;width:auto;height:auto;margin:0 auto;border-radius:10px}.post-img figcaption{text-align:center}.post-img figcaption{font-size:14px;color:var(--ink-2);margin-top:6px}
.post-back{margin:36px 0 0}.post-back a{font-weight:600;color:var(--p)}
.post-empty{color:var(--ink-2);font-style:italic}
.post-meta{font-size:15px}
.look-classic .post-card a,.look-classic .post-cover img,.look-classic .post-img img{border-radius:2px}
/* form block */
.bform-box{max-width:620px}.bform-box .form-done{background:var(--card);color:var(--ink);border:1px solid var(--rule);border-left:4px solid var(--p);font-weight:600}.bform-box .form-done p{margin:0}.blk--form .section-head{margin-bottom:22px}
.bform fieldset{border:0;margin:0;padding:0;min-width:0}
.bform legend{font-weight:600;font-size:15px;padding:0;margin-bottom:6px}
.bform .req{color:#b42318}
.bf-opt{display:flex;gap:10px;align-items:center;font-weight:400;padding:4px 0;cursor:pointer}
.bf-opt input{width:18px;height:18px;flex:none;margin:0}
.bform-frame iframe{display:block;width:100%;max-width:620px;height:560px;border:0;background:transparent}
html:has(>body.bform-body),body.bform-body{background:transparent!important}body.bform-body{margin:0;padding:2px}
.bform-head{display:block}.bform-head p{margin:10px 0 0;max-width:36em;color:var(--ink-2)}
body.bform-body .bform-box{max-width:none}
/* countdown */
.cd-wrap{text-align:center;display:grid;justify-items:center;gap:16px}.cd-wrap .blk-body{margin:0 auto}
.cd{display:flex;gap:12px;justify-content:center;flex-wrap:wrap}.cd[hidden]{display:none}
.cd-u{min-width:88px;padding:14px 10px 12px;border-radius:12px;background:var(--card);color:var(--ink);border:1px solid var(--rule);display:grid;gap:4px}
.cd-n{font-size:clamp(30px,6vw,50px);font-weight:800;line-height:1;font-variant-numeric:tabular-nums;color:var(--p)}
.cd-l{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-2)}
.cd-when{margin:0;font-weight:600;opacity:.9}.cd-after{margin:0;font-size:20px;font-weight:700}
.cd-note{margin:0;padding:8px 12px;border-radius:8px;background:#fff7e6;color:#7a4b00;font-size:14px}
.look-classic .cd-u{border-radius:2px}
.cd-ls{display:none}
@media (max-width:520px){.cd{gap:8px;flex-wrap:nowrap}.cd-u{min-width:0;flex:1;padding:12px 4px 10px}.cd-lf{display:none}.cd-ls{display:inline}}
/* price calculator */
.calc-box{max-width:1000px}.calc-box .form-done{max-width:620px;background:var(--card);color:var(--ink);border:1px solid var(--rule);border-left:4px solid var(--p);font-weight:600}.calc-box .form-done p{margin:0}
.calc-form.form{display:block;max-width:none}
.calc-grid{display:grid;gap:28px;align-items:start}
@media (min-width:821px){.calc-grid{grid-template-columns:minmax(0,1.2fr) minmax(0,1fr)}.calc-side{position:sticky;top:96px}}
.calc-qs,.calc-side,.calc-send{display:grid;gap:16px}
.calc-box fieldset{border:0;margin:0;padding:0;min-width:0}.calc-box legend{font-weight:600;font-size:15px;padding:0;margin-bottom:6px}
.calc-out{background:var(--card);color:var(--ink);border:1px solid var(--rule);border-radius:12px;padding:20px 22px;display:grid;gap:4px}
.calc-lbl{font-size:13px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--ink-2)}
.calc-total{font-size:clamp(28px,4.4vw,40px);line-height:1.15;color:var(--p);font-variant-numeric:tabular-nums}
.calc-note{margin:6px 0 0;font-size:14px;color:var(--ink-2)}
.calc-tag{margin-left:auto;padding-left:12px;font-weight:600;color:var(--ink-2);font-variant-numeric:tabular-nums;white-space:nowrap}
.calc-unit{font-weight:400;color:var(--ink-2)}
.calc-send-h{margin:4px 0 0;font-weight:700}
.calc-frame iframe{max-width:none;height:720px}
.look-classic .calc-out{border-radius:2px}
`;
