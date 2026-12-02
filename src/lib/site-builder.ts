/**
 * The site builder screen's PURE helpers (docs/site-builder.md): block ids, list moves, the
 * undo history, what a block still needs before it can show, and the script the live preview
 * runs. No React, no I/O.
 */
import { SITE_PART_LIMITS, type SiteParts } from "./site-parts";
import {
  BLOCK_TYPE_LABELS,
  blockTemplate,
  CUSTOM_BLOCK_TYPES,
  pageSlug,
  parseVideoUrl,
  revealClasses,
  SITE_BLOCK_LIMITS,
  type BlockLayout,
  type CustomBlockType,
  type SiteBlock,
  type SiteCustomPage,
  type SiteEditsDraft,
  type SiteMenuItem,
} from "@/lib/site-blocks";

export const SECTION_LABELS: Record<string, string> = {
  services: "Services and prices",
  steps: "How it works",
  photos: "Our work (photos)",
  about: "About, area and hours",
  reviews: "Google reviews",
  faqs: "Questions",
};

/** A fresh id that isn't in the list ("b-" + 6 base-36 chars). */
export function newBlockId(taken: Iterable<string>, random: () => number = Math.random): string {
  const used = new Set(taken);
  for (;;) {
    const id = `b-${Math.floor(random() * 36 ** 6).toString(36).padStart(6, "0")}`;
    if (!used.has(id)) return id;
  }
}

/** A new block of a type, ready to edit. */
export function createBlock(type: CustomBlockType, taken: Iterable<string>): SiteBlock {
  return blockTemplate(type, newBlockId(taken)) as unknown as SiteBlock;
}

/** Name in the block list: the heading if it has one, else what it is. */
export function blockTitle(block: SiteBlock): string {
  if (block.type === "section") return SECTION_LABELS[block.section] ?? "Section";
  const heading = "heading" in block ? block.heading?.trim() : "";
  return heading || BLOCK_TYPE_LABELS[block.type];
}

export function blockKind(block: SiteBlock): string {
  return block.type === "section" ? "Built-in" : BLOCK_TYPE_LABELS[block.type];
}

/**
 * What a block still needs before it can show (the server drops a block with nothing to show).
 * Null when it's ready.
 */
export function blockProblem(block: SiteBlock): string | null {
  switch (block.type) {
    case "section":
      return null;
    case "text":
      return block.heading?.trim() || block.body?.trim() ? null : "Add a heading or some text.";
    case "image_text":
      return block.heading?.trim() || block.body?.trim() || block.image ? null : "Add an image, a heading or some text.";
    case "gallery":
      return block.images?.length ? null : "Add at least one photo.";
    case "video": {
      const raw = block as unknown as { url?: string; provider?: string; videoId?: string };
      const ok = raw.videoId ? true : parseVideoUrl(raw.url);
      return ok ? null : "Paste a YouTube or Vimeo link.";
    }
    case "cta":
      return block.heading?.trim() || block.text?.trim() || block.button ? null : "Add a heading or a button.";
    case "testimonials":
      return block.items?.some((t) => t.quote?.trim() && t.name?.trim()) ? null : "Add a quote with a name.";
    case "buttons":
      return block.items?.some((b) => b.label?.trim() && b.href?.trim()) ? null : "Add a button with a label and a link.";
    case "contact":
      return null;
    case "embed":
      return block.html?.trim() ? null : "Paste the code to embed.";
    case "marquee":
      return block.items?.some((it) => it.text?.trim()) ? null : "Add some words to scroll.";
    case "accordion":
      return block.items?.some((it) => it.title?.trim()) ? null : "Add an item with a title.";
    case "beforeafter":
      return block.before && block.after ? null : "Add both photos.";
    case "stats":
      return block.items?.some((it) => it.value?.trim()) ? null : "Add a number.";
    case "pricing":
      return block.items?.some((it) => it.name?.trim()) ? null : "Add a plan with a name.";
    case "team":
      return block.items?.some((it) => it.name?.trim()) ? null : "Add a person.";
    case "features":
      return block.items?.some((it) => it.title?.trim()) ? null : "Add a point with a title.";
    case "logos":
      return block.images?.length ? null : "Add a logo.";
    case "map":
      return block.address?.trim() ? null : "Type an address or place.";
    case "spacer":
      return null;
    case "form": {
      const fields = (block.fields ?? []).filter((f) => f.label?.trim());
      if (!fields.some((f) => f.type === "email" || f.type === "phone")) return "Add an Email or a Phone question so you can get back to people.";
      return null;
    }
    case "countdown":
      return block.ends && Number.isFinite(Date.parse(block.ends)) ? null : "Pick when it ends.";
    case "calculator":
      return block.items?.some((it) => it.label?.trim() && (it.kind !== "choice" || it.options?.some((o) => o.label?.trim()))) ? null : "Add a question with a label.";
  }
}

export function moveBlock(blocks: SiteBlock[], from: number, to: number): SiteBlock[] {
  if (from === to || from < 0 || to < 0 || from >= blocks.length || to >= blocks.length) return blocks;
  const next = blocks.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** Insert after the block with `afterId` (or at the end). */
export function insertBlock(blocks: SiteBlock[], block: SiteBlock, afterId: string | null): SiteBlock[] {
  const i = afterId ? blocks.findIndex((b) => b.id === afterId) : -1;
  if (i === -1) return [...blocks, block];
  return [...blocks.slice(0, i + 1), block, ...blocks.slice(i + 1)];
}

/** Where a copied block waits (this browser), so it can be pasted on another page or site. */
export const BLOCK_CLIPBOARD_KEY = "evd:site-builder:clipboard";

/**
 * A copied block pasted below `afterId` with a new id. Null when what's there isn't one of our
 * blocks (built-in sections can't be pasted: each shows once). The server re-checks it on save.
 */
export function pasteBlock(blocks: SiteBlock[], raw: unknown, afterId: string | null): { blocks: SiteBlock[]; id: string } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const type = (raw as { type?: unknown }).type;
  if (typeof type !== "string" || !(CUSTOM_BLOCK_TYPES as readonly string[]).includes(type)) return null;
  const block = { ...structuredCloneSafe(raw as SiteBlock), id: newBlockId(blocks.map((b) => b.id)), hidden: false } as SiteBlock;
  return { blocks: insertBlock(blocks, block, afterId), id: block.id };
}

export function duplicateBlock(blocks: SiteBlock[], id: string): { blocks: SiteBlock[]; id: string | null } {
  const original = blocks.find((b) => b.id === id);
  if (!original || original.type === "section") return { blocks, id: null };
  const copy = { ...structuredCloneSafe(original), id: newBlockId(blocks.map((b) => b.id)) } as SiteBlock;
  return { blocks: insertBlock(blocks, copy, id), id: copy.id };
}

/** Built-in sections can't be deleted (hide them instead). */
export function removeBlock(blocks: SiteBlock[], id: string): SiteBlock[] {
  return blocks.filter((b) => b.id !== id || b.type === "section");
}

export function updateBlock(blocks: SiteBlock[], id: string, patch: Partial<SiteBlock>): SiteBlock[] {
  return blocks.map((b) => (b.id === id ? ({ ...b, ...patch } as SiteBlock) : b));
}

function structuredCloneSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** A layout with `patch` applied; undefined fields are dropped (back to the look's default). */
export function mergeLayout(layout: BlockLayout | undefined, patch: Partial<BlockLayout>): BlockLayout | undefined {
  const next: Record<string, unknown> = { ...(layout ?? {}), ...patch };
  for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
  return Object.keys(next).length ? (next as BlockLayout) : undefined;
}

// ── Undo / redo ──────────────────────────────────────────────────────────────

export const HISTORY_LIMIT = 60;

export interface History<T = SiteBlock[]> {
  past: T[];
  present: T;
  future: T[];
}

export function startHistory<T>(value: T): History<T> {
  return { past: [], present: value, future: [] };
}

/**
 * A change. Typing in one field keeps replacing the last step (`coalesce` with the same key) so
 * undo goes back a word-burst, not a letter.
 */
export function pushHistory<T>(h: History<T>, next: T, coalesce = false): History<T> {
  if (next === h.present) return h;
  if (coalesce && h.past.length) return { past: h.past, present: next, future: [] };
  return { past: [...h.past, h.present].slice(-HISTORY_LIMIT), present: next, future: [] };
}

export function undo<T>(h: History<T>): History<T> {
  if (!h.past.length) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] };
}

export function redo<T>(h: History<T>): History<T> {
  if (!h.future.length) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
}

// ── Pages and menu ───────────────────────────────────────────────────────────

function freshId(prefix: string, taken: Iterable<string>, random: () => number = Math.random): string {
  const used = new Set(taken);
  for (;;) {
    const id = `${prefix}-${Math.floor(random() * 36 ** 6).toString(36).padStart(6, "0")}`;
    if (!used.has(id)) return id;
  }
}

/** A new page, its address from the title (unique among the owner's pages). */
export function createPage(title: string, pages: SiteCustomPage[]): SiteCustomPage {
  const base = pageSlug(title) || "page";
  const paths = new Set(pages.map((p) => p.path));
  let path = base;
  for (let n = 2; paths.has(path); n += 1) path = `${base}-${n}`;
  return {
    id: freshId("p", pages.map((p) => p.id)),
    path,
    title,
    description: "",
    showQuote: true,
    hidden: false,
    blocks: [createBlock("text", []) as SiteCustomPage["blocks"][number]],
  };
}

export function createMenuItem(kind: SiteMenuItem["kind"], items: SiteMenuItem[], extra: { label: string; pageId?: string; href?: string }): SiteMenuItem {
  const id = freshId("m", items.map((i) => i.id));
  if (kind === "page") return { id, label: extra.label, kind, pageId: extra.pageId ?? "" };
  if (kind === "link") return { id, label: extra.label, kind, href: extra.href ?? "" };
  return { id, label: extra.label, kind: "home" };
}

/** A starting menu: Home plus each page. */
export function defaultMenu(pages: SiteCustomPage[]): SiteMenuItem[] {
  const items: SiteMenuItem[] = [];
  items.push(createMenuItem("home", items, { label: "Home" }));
  for (const p of pages.filter((pg) => !pg.hidden)) items.push(createMenuItem("page", items, { label: p.title.slice(0, 40), pageId: p.id }));
  return items;
}

/** Deleting a page also drops menu links to it. */
export function removePage(draft: { customPages: SiteCustomPage[]; menu: SiteMenuItem[] | null }, id: string) {
  return {
    customPages: draft.customPages.filter((p) => p.id !== id),
    menu: draft.menu ? draft.menu.filter((m) => !(m.kind === "page" && m.pageId === id)) : null,
  };
}

// ── Editing text on the page ─────────────────────────────────────────────────

/** Lengths for list-item fields of the newer blocks (what parseCustomBlock keeps). */
const ITEM_MAX: Record<string, number> = {
  "stats.value": 16,
  "stats.label": 60,
  "pricing.name": 40,
  "pricing.price": 20,
  "pricing.period": 30,
  "team.name": 60,
  "team.role": 60,
  "team.bio": 300,
  "features.title": 60,
  "features.text": 240,
};

interface TextDraft {
  blocks: SiteBlock[];
  customPages: SiteCustomPage[];
  edits: SiteEditsDraft;
  parts?: SiteParts | null;
}

/** Longest text each place takes (the server enforces the same). */
const MAX: Record<string, number> = {
  headline: 90,
  subhead: 220,
  about: 1200,
  title: 80,
  serviceBlurb: 200,
  "faq.question": 140,
  "faq.answer": 600,
  "step.title": 60,
  "step.text": 200,
  heading: 120,
  body: 4000,
  marqueeItem: 80,
  "accordion.title": 140,
  "accordion.body": 2000,
  text: 600,
  caption: 300,
  quote: 800,
  name: 80,
  detail: 80,
  label: 40,
  "page.title": 80,
  "page.description": 300,
};

function clip(value: string, max: number, multi: boolean): string {
  const v = multi ? value.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n") : value.replace(/\s+/g, " ");
  return v.trim().slice(0, max);
}

function setIn<T>(list: T[], i: number, patch: Partial<T>): T[] | null {
  if (!Number.isInteger(i) || i < 0 || i >= list.length) return null;
  return list.map((x, j) => (j === i ? { ...x, ...patch } : x));
}

/**
 * Text typed on the page (a `data-edit` target from the preview) → the new draft, or null when
 * the target isn't one we know or the change can't stand (a question or step can't be empty).
 * `current` is what the page shows for the lists the owner hasn't edited yet (ours).
 *
 * Targets: headline · subhead · about · titles.<section> · serviceBlurbs.<key> ·
 * faqs.<i>.question|answer · steps.<i>.title|text · page.title|description (the open page) ·
 * block.<id>.<field> · block.<id>.items.<i>.<field> · block.<id>.button.label
 */
export function applyTextEdit<D extends TextDraft>(
  draft: D,
  target: string,
  raw: string,
  where: { pageId: string | null; faqs: Array<{ question: string; answer: string }>; steps: Array<{ title: string; text: string }> },
): D | null {
  const parts = target.split(".");
  const e = draft.edits ?? {};
  const edits = (next: SiteEditsDraft): D => ({ ...draft, edits: next });

  if (target === "headline" || target === "subhead" || target === "about") {
    const v = clip(raw, MAX[target], false);
    return edits({ ...e, [target]: v || null });
  }
  if (target === "footer.text" || target === "header.announcement.text") {
    const footer = target === "footer.text";
    const v = clip(raw, footer ? SITE_PART_LIMITS.footerText : SITE_PART_LIMITS.announcement, footer);
    const p = draft.parts ?? {};
    if (footer) {
      const next = { ...(p.footer ?? {}) };
      if (v) next.text = v;
      else delete next.text;
      return { ...draft, parts: { ...p, footer: next } };
    }
    // An announcement can't be empty: clearing it on the page is refused (remove it in the panel).
    if (!v || !p.header?.announcement) return null;
    return { ...draft, parts: { ...p, header: { ...p.header, announcement: { ...p.header.announcement, text: v } } } };
  }
  if (target === "hero.kicker") {
    const v = clip(raw, SITE_PART_LIMITS.kicker, false);
    const hero = { ...(draft.parts?.hero ?? {}) };
    if (v) hero.kicker = v;
    else delete hero.kicker;
    return { ...draft, parts: { ...(draft.parts ?? {}), hero } };
  }
  if (parts[0] === "titles" && parts.length === 2) {
    const titles = { ...(e.titles ?? {}) } as Record<string, string>;
    const v = clip(raw, MAX.title, false);
    if (v) titles[parts[1]] = v;
    else delete titles[parts[1]];
    return edits({ ...e, titles });
  }
  if (parts[0] === "serviceBlurbs" && parts.length === 2) {
    const blurbs = { ...(e.serviceBlurbs ?? {}) };
    const v = clip(raw, MAX.serviceBlurb, false);
    if (v) blurbs[parts[1]] = v;
    else delete blurbs[parts[1]];
    return edits({ ...e, serviceBlurbs: blurbs });
  }
  if ((parts[0] === "faqs" || parts[0] === "steps") && parts.length === 3) {
    const field = parts[2];
    const isFaq = parts[0] === "faqs";
    if (isFaq ? field !== "question" && field !== "answer" : field !== "title" && field !== "text") return null;
    const v = clip(raw, MAX[`${isFaq ? "faq" : "step"}.${field}`], false);
    if (!v) return null;
    const list = (isFaq ? (e.faqs ?? where.faqs) : (e.steps ?? where.steps)) as Array<Record<string, string>>;
    const next = setIn(list, Number(parts[1]), { [field]: v });
    return next ? edits({ ...e, [parts[0]]: next }) : null;
  }
  if (parts[0] === "page" && parts.length === 2 && where.pageId && (parts[1] === "title" || parts[1] === "description")) {
    const v = clip(raw, MAX[`page.${parts[1]}`], false);
    if (parts[1] === "title" && !v) return null;
    return { ...draft, customPages: draft.customPages.map((p) => (p.id === where.pageId ? { ...p, [parts[1]]: v } : p)) };
  }
  if (parts[0] === "block" && parts.length >= 3) {
    const id = parts[1];
    const path = parts.slice(2);
    const list: SiteBlock[] = where.pageId ? (draft.customPages.find((p) => p.id === where.pageId)?.blocks ?? []) : draft.blocks;
    const block = list.find((b) => b.id === id) as unknown as Record<string, unknown> | undefined;
    if (!block || block.type === "section") return null;
    let patch: Record<string, unknown> | null = null;
    if (path.length === 1 && ["heading", "body", "text", "caption"].includes(path[0]) && path[0] in block) {
      const multi = path[0] === "body" || path[0] === "text";
      patch = { [path[0]]: clip(raw, MAX[path[0]], multi) };
    } else if (path.length === 2 && path[0] === "button" && path[1] === "label" && block.button) {
      const v = clip(raw, MAX.label, false);
      if (!v) return null;
      patch = { button: { ...(block.button as object), label: v } };
    } else if (block.type === "calculator" && path.length === 1 && path[0] === "note") {
      patch = { note: clip(raw, SITE_BLOCK_LIMITS.short, false) };
    } else if (block.type === "calculator" && path.length === 3 && path[0] === "items" && path[2] === "label" && Array.isArray(block.items)) {
      const v = clip(raw, SITE_BLOCK_LIMITS.calcLabel, false);
      if (!v) return null;
      const items = setIn(block.items as Array<Record<string, unknown>>, Number(path[1]), { label: v });
      if (!items) return null;
      patch = { items };
    } else if ((block.type === "form" || block.type === "calculator") && path.length === 1 && path[0] === "submitLabel") {
      const v = clip(raw, MAX.label, false);
      if (!v) return null;
      patch = { submitLabel: v };
    } else if (block.type === "form" && path.length === 3 && path[0] === "fields" && path[2] === "label" && Array.isArray(block.fields)) {
      const v = clip(raw, SITE_BLOCK_LIMITS.formLabel, false);
      if (!v) return null;
      const fields = setIn(block.fields as Array<Record<string, unknown>>, Number(path[1]), { label: v });
      if (!fields) return null;
      patch = { fields };
    } else if (path.length === 3 && path[0] === "items" && Array.isArray(block.items)) {
      const field = path[2];
      const allowed =
        block.type === "testimonials"
          ? ["quote", "name", "detail"]
          : block.type === "buttons"
            ? ["label"]
            : block.type === "marquee"
              ? ["text"]
              : block.type === "accordion"
                ? ["title", "body"]
                : block.type === "stats"
                  ? ["value", "label"]
                  : block.type === "pricing"
                    ? ["name", "price", "period"]
                    : block.type === "team"
                      ? ["name", "role", "bio"]
                      : block.type === "features"
                        ? ["title", "text"]
                        : [];
      if (!allowed.includes(field)) return null;
      const max = block.type === "marquee" ? MAX.marqueeItem : block.type === "accordion" ? MAX[`accordion.${field}`] : (ITEM_MAX[`${block.type}.${field}`] ?? MAX[field]);
      const v = clip(raw, max, field === "quote" || field === "bio" || (block.type === "accordion" && field === "body"));
      if (!v && field !== "detail") return null;
      const items = setIn(block.items as Array<Record<string, unknown>>, Number(path[1]), { [field]: v });
      if (!items) return null;
      patch = { items };
    }
    if (!patch) return null;
    const nextList = list.map((b) => (b.id === id ? ({ ...b, ...patch } as SiteBlock) : b));
    return where.pageId
      ? { ...draft, customPages: draft.customPages.map((p) => (p.id === where.pageId ? { ...p, blocks: nextList as SiteCustomPage["blocks"] } : p)) }
      : { ...draft, blocks: nextList };
  }
  return null;
}

// ── Live preview ─────────────────────────────────────────────────────────────

/**
 * Runs inside the preview (a sandboxed srcdoc iframe with scripts only, so it can't reach the
 * app). Clicking a block tells the builder which one; links and forms do nothing; the builder
 * can highlight a block and keep the scroll position across re-renders.
 */
export const PREVIEW_SCRIPT = `(function(){
var st=document.createElement("style");
st.textContent="[data-block]{cursor:pointer;transition:outline-color .1s}[data-block]:hover{outline:2px dashed rgba(37,99,235,.55);outline-offset:-2px}[data-block].evd-sel{outline:3px solid #2563eb;outline-offset:-3px}.preview{display:none}[data-edit]{cursor:text;border-radius:3px}[data-edit]:hover{box-shadow:0 0 0 1px rgba(37,99,235,.6)}[data-edit][contenteditable]{outline:2px solid #2563eb;outline-offset:2px;box-shadow:none}[data-edit]:empty::before{content:'Click to add text';opacity:.45}[data-block]{position:relative}.evd-h{position:absolute;z-index:50;background:#2563eb;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.35);touch-action:none}.evd-hb{left:50%;bottom:-7px;width:56px;height:12px;margin-left:-28px;border-radius:6px;cursor:ns-resize}.evd-hl,.evd-hr{top:50%;width:12px;height:56px;margin-top:-28px;border-radius:6px;cursor:ew-resize}.evd-hl{left:4px}.evd-hr{right:4px}.evd-lbl{position:absolute;z-index:51;left:50%;bottom:14px;transform:translateX(-50%);background:#111827;color:#fff;font:600 12px/1 system-ui,sans-serif;padding:6px 8px;border-radius:6px;display:none;pointer-events:none;white-space:nowrap}@media (min-width:721px){[data-block].hide-computer{display:block!important;opacity:.4}}@media (max-width:720px){[data-block].hide-phone{display:block!important;opacity:.4}}";
document.head.appendChild(st);
function send(m){try{parent.postMessage(Object.assign({evd:1},m),"*")}catch(e){}}
var editing=null,tm2=null;
function blockOf(el){var b=el&&el.closest?el.closest("[data-block]"):null;return b?b.getAttribute("data-block"):null}
function text(el){return el.innerText.replace(/\\u00a0/g," ")}
function push(el){send({type:"text",target:el.getAttribute("data-edit"),value:text(el)})}
function stop(){if(!editing)return;var el=editing;editing=null;clearTimeout(tm2);push(el);el.removeAttribute("contenteditable");send({type:"textdone"})}
function start(el){if(editing===el)return;stop();editing=el;var ms=el.querySelectorAll("mark.hl");for(var i=0;i<ms.length;i++)ms[i].replaceWith("=="+ms[i].textContent+"==");try{el.contentEditable="plaintext-only"}catch(e){}if(el.contentEditable!=="plaintext-only")el.contentEditable="true";el.focus();send({type:"textstart"})}
document.addEventListener("mousedown",function(e){var t=e.target;var el=t&&t.closest?t.closest("[data-edit]"):null;if(el){start(el);send({type:"select",id:blockOf(el)})}else if(editing&&!(t&&t.closest&&t.closest("[contenteditable]")))stop()},true);
document.addEventListener("input",function(e){var el=e.target&&e.target.closest?e.target.closest("[data-edit]"):null;if(!el||el!==editing)return;clearTimeout(tm2);tm2=setTimeout(function(){push(el)},200)},true);
document.addEventListener("keydown",function(e){if(!editing)return;if(e.key==="Escape"||(e.key==="Enter"&&!editing.hasAttribute("data-multi"))){e.preventDefault();var el=editing;stop();el.blur()}},true);
document.addEventListener("paste",function(e){if(!editing)return;e.preventDefault();var t=(e.clipboardData||window.clipboardData).getData("text/plain")||"";if(!editing.hasAttribute("data-multi"))t=t.replace(/\\s+/g," ");document.execCommand("insertText",false,t)},true);
document.addEventListener("focusout",function(e){if(editing&&e.target===editing)setTimeout(function(){if(editing&&document.activeElement!==editing)stop()},0)},true);
document.addEventListener("keydown",function(e){if(editing)return;var k=e.key,m=e.metaKey||e.ctrlKey;if((m&&/^[sdcvzy]$/i.test(k))||k==="Delete"||k==="Backspace"||k==="Escape"||(e.altKey&&(k==="ArrowUp"||k==="ArrowDown"))||k==="?"){var tg=e.target;if(tg&&tg.tagName==="INPUT"&&!m&&k!=="Escape")return;if(m||k==="Backspace")e.preventDefault();send({type:"key",key:k,meta:m,shift:e.shiftKey,alt:e.altKey})}});
document.addEventListener("click",function(e){var t=e.target;e.preventDefault();if(t&&t.closest&&t.closest("[data-edit]")){e.stopPropagation();return}var b=t&&t.closest?t.closest("[data-block]"):null;e.stopPropagation();send({type:"select",id:b?b.getAttribute("data-block"):null})},true);
document.addEventListener("submit",function(e){e.preventDefault()},true);
var H=null;
function clearH(){if(H){H.forEach(function(h){h.remove()});H=null}}
function lbl(el,t){var l=el.querySelector(":scope>.evd-lbl");if(!l){l=document.createElement("div");l.className="evd-lbl";el.appendChild(l)}l.textContent=t;l.style.display=t?"block":"none"}
function drag(h,fn){h.addEventListener("pointerdown",function(e){e.preventDefault();e.stopPropagation();var el=h.parentNode;var rc=el.getBoundingClientRect();var s={y:e.clientY,h:el.offsetHeight,cx:rc.left+rc.width/2};var last=null;try{h.setPointerCapture(e.pointerId)}catch(x){}
function mv(ev){last=fn(s,ev,el)}function up(){h.removeEventListener("pointermove",mv);h.removeEventListener("pointerup",up);h.removeEventListener("pointercancel",up);lbl(el,"");if(last)send({type:"layout",id:el.getAttribute("data-block"),patch:last})}
h.addEventListener("pointermove",mv);h.addEventListener("pointerup",up);h.addEventListener("pointercancel",up)})}
var WN={narrow:"Narrow",normal:"Normal width",wide:"Wide",full:"Full width"};
function widthFor(px){if(px>=innerWidth-48)return "full";var best="normal",d=1e9,o=[["narrow",760],["normal",1080],["wide",1360]];for(var i=0;i<o.length;i++){if(o[i][1]>innerWidth&&o[i][0]!=="narrow")continue;var dd=Math.abs(px-o[i][1]);if(dd<d){d=dd;best=o[i][0]}}return best}
function handlesFor(el){clearH();if(!el)return;
var b=document.createElement("div");b.className="evd-h evd-hb";b.title="Drag to change the height. Double-click to fit the content.";
var l=document.createElement("div");l.className="evd-h evd-hl";l.title="Drag to change the width";
var r=document.createElement("div");r.className="evd-h evd-hr";r.title="Drag to change the width";
el.appendChild(b);el.appendChild(l);el.appendChild(r);H=[b,l,r];
drag(b,function(s,e,el){var h=Math.max(80,Math.min(1200,Math.round((s.h+e.clientY-s.y)/10)*10));el.style.minHeight=h+"px";el.classList.add("has-minh");lbl(el,h+" px tall");return {minHeight:h}});
b.addEventListener("dblclick",function(e){e.stopPropagation();send({type:"layout",id:el.getAttribute("data-block"),patch:{minHeight:0}})});
var side=function(s,e,el){var w=widthFor(Math.abs(e.clientX-s.cx)*2);el.classList.remove("w-narrow","w-wide","w-full");if(w!=="normal")el.classList.add("w-"+w);lbl(el,WN[w]);return {width:w}};
drag(l,side);drag(r,side)}
function mark(id,scroll){var all=document.querySelectorAll("[data-block]"),sel=null;for(var i=0;i<all.length;i++){var el=all[i];var on=el.getAttribute("data-block")===id;el.classList.toggle("evd-sel",on);if(on){sel=el;if(scroll){var r=el.getBoundingClientRect();if(r.top<0||r.top>innerHeight*0.6)el.scrollIntoView({block:"start",behavior:"smooth"})}}}handlesFor(sel)}
function play(id){var el=document.querySelector('[data-block="'+String(id).replace(/[^a-z0-9-]/gi,"")+'"]');if(!el)return;var fx=document.querySelectorAll("${revealClasses().map((c) => `.${c}`).join(",")}");for(var i=0;i<fx.length;i++)fx[i].classList.add("fx-in");document.documentElement.classList.add("fx-on");el.classList.remove("fx-in");void el.offsetWidth;el.scrollIntoView({block:"center"});setTimeout(function(){el.classList.add("fx-in")},60)}
window.addEventListener("message",function(e){var d=e.data||{};if(!d.evd)return;if(d.type==="select")mark(d.id,d.scroll);if(d.type==="scroll")window.scrollTo(0,d.y||0);if(d.type==="play"){if(d.id==="@popup"){if(window.__evdPop)window.__evdPop(true)}else play(d.id)}});
var tm=null;window.addEventListener("scroll",function(){clearTimeout(tm);tm=setTimeout(function(){send({type:"scroll",y:window.scrollY})},120)},{passive:true});
send({type:"ready"});
})();`;

/** The rendered page with the preview script added before </body>. */
export function withPreviewScript(html: string): string {
  const tag = `<script>${PREVIEW_SCRIPT}</script>`;
  const i = html.lastIndexOf("</body>");
  return i === -1 ? html + tag : html.slice(0, i) + tag + html.slice(i);
}

/** Blocks the save would drop (nothing to show yet), by title. */
export function incompleteBlocks(blocks: SiteBlock[]): string[] {
  return blocks.filter((b) => blockProblem(b)).map((b) => blockTitle(b));
}
