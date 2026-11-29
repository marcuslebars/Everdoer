/**
 * The site builder screen's PURE helpers (docs/site-builder.md): block ids, list moves, the
 * undo history, what a block still needs before it can show, and the script the live preview
 * runs. No React, no I/O.
 */
import { BLOCK_TYPE_LABELS, blockTemplate, pageSlug, parseVideoUrl, type CustomBlockType, type SiteBlock, type SiteCustomPage, type SiteMenuItem } from "@/lib/site-blocks";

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

// ── Live preview ─────────────────────────────────────────────────────────────

/**
 * Runs inside the preview (a sandboxed srcdoc iframe with scripts only, so it can't reach the
 * app). Clicking a block tells the builder which one; links and forms do nothing; the builder
 * can highlight a block and keep the scroll position across re-renders.
 */
export const PREVIEW_SCRIPT = `(function(){
var st=document.createElement("style");
st.textContent="[data-block]{cursor:pointer;transition:outline-color .1s}[data-block]:hover{outline:2px dashed rgba(37,99,235,.55);outline-offset:-2px}[data-block].evd-sel{outline:3px solid #2563eb;outline-offset:-3px}.preview{display:none}";
document.head.appendChild(st);
function send(m){try{parent.postMessage(Object.assign({evd:1},m),"*")}catch(e){}}
document.addEventListener("click",function(e){var t=e.target;var b=t&&t.closest?t.closest("[data-block]"):null;e.preventDefault();e.stopPropagation();send({type:"select",id:b?b.getAttribute("data-block"):null})},true);
document.addEventListener("submit",function(e){e.preventDefault()},true);
function mark(id,scroll){var all=document.querySelectorAll("[data-block]");for(var i=0;i<all.length;i++){var el=all[i];var on=el.getAttribute("data-block")===id;el.classList.toggle("evd-sel",on);if(on&&scroll){var r=el.getBoundingClientRect();if(r.top<0||r.top>innerHeight*0.6)el.scrollIntoView({block:"start",behavior:"smooth"})}}}
window.addEventListener("message",function(e){var d=e.data||{};if(!d.evd)return;if(d.type==="select")mark(d.id,d.scroll);if(d.type==="scroll")window.scrollTo(0,d.y||0)});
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
