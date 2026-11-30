import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { createMenuItem, defaultMenu } from "@/lib/site-builder";
import { pageSlug, SITE_BLOCK_LIMITS, type SiteCustomPage, type SiteMenuItem } from "@/lib/site-blocks";

import { ImageField, SearchPreview } from "./SeoPanels";

const inputCls =
  "w-full bg-background border border-border rounded-md px-2.5 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/50";
const labelCls = "block text-xs font-medium text-foreground mb-1";
const hintCls = "text-xs text-muted-foreground mt-1";
const smallBtn = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";

function Header({ kicker, title, onClose }: { kicker: string; title: string; onClose: () => void }) {
  return (
    <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
      <div className="min-w-0">
        <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{kicker}</p>
        <h3 className="truncate text-sm font-semibold text-foreground">{title}</h3>
      </div>
      <button type="button" className="rounded p-1 text-muted-foreground hover:bg-secondary" onClick={onClose} aria-label="Close">
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

/** One of the owner's pages: title, address, search description, quote form, show/hide, delete. */
export function PageSettingsPanel({
  page,
  siteUrl,
  livePath,
  onChange,
  onRemove,
  onClose,
  siteName,
  photos,
  uploadImage,
}: {
  page: SiteCustomPage;
  siteUrl: string;
  siteName: string;
  photos: string[];
  uploadImage: (file: File) => Promise<string>;
  /** The address it got last time it was saved (null if new or hidden). */
  livePath: string | null;
  onChange: (patch: Partial<SiteCustomPage>, typing?: boolean) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const address = `${siteUrl.replace(/\/+$/, "")}/${page.path || pageSlug(page.title)}`;
  return (
    <div className="flex h-full flex-col">
      <Header kicker="Page" title={page.title || "Untitled page"} onClose={onClose} />
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        <label className="block">
          <span className={labelCls}>Title</span>
          <input className={inputCls} value={page.title} maxLength={SITE_BLOCK_LIMITS.pageTitle} onChange={(e) => onChange({ title: e.target.value }, true)} />
        </label>
        <label className="block">
          <span className={labelCls}>Address</span>
          <input className={inputCls} value={page.path} maxLength={60} placeholder={pageSlug(page.title)} onChange={(e) => onChange({ path: e.target.value.toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "").slice(0, 60) }, true)} />
          <span className={hintCls}>
            {address}
            {livePath && livePath !== page.path ? ` (now at /${livePath}: a page we made already uses that address)` : ""}
          </span>
        </label>
        <SearchPreview title={page.seoTitle || `${page.title || "Untitled page"} | ${siteName}`} url={address} description={page.description || "From the first text on the page."} />
        <label className="block">
          <span className={labelCls}>Title in Google (optional)</span>
          <input className={inputCls} value={page.seoTitle ?? ""} maxLength={70} placeholder={`${page.title || "Untitled page"} | ${siteName}`} onChange={(e) => onChange({ seoTitle: e.target.value || undefined }, true)} />
        </label>
        <label className="block">
          <span className={labelCls}>Description for Google (optional)</span>
          <textarea className={`${inputCls} resize-y`} rows={3} value={page.description} maxLength={SITE_BLOCK_LIMITS.pageDescription} onChange={(e) => onChange({ description: e.target.value }, true)} />
          <span className={hintCls}>One or two sentences. Empty uses the first text on the page.</span>
        </label>
        <div className="flex items-center justify-between text-sm">
          <span>Quote form at the bottom</span>
          <Switch checked={page.showQuote} onCheckedChange={(on) => onChange({ showQuote: on })} aria-label="Quote form at the bottom" />
        </div>
        <div className="flex items-center justify-between text-sm">
          <span>Page is live</span>
          <Switch checked={!page.hidden} onCheckedChange={(on) => onChange({ hidden: !on })} aria-label="Page is live" />
        </div>
        {page.hidden ? <p className={hintCls}>Hidden pages aren't on your site or in its menu. You can still edit them here.</p> : null}
        <div className="flex items-center justify-between text-sm">
          <span>Show in Google</span>
          <Switch checked={!page.noindex} onCheckedChange={(on) => onChange({ noindex: on ? undefined : true })} aria-label="Show in Google" />
        </div>
        {page.noindex ? <p className={hintCls}>Kept out of Google and the sitemap. Anyone with the link can still open it (handy for thank-you or private pages).</p> : null}
        <ImageField label="Picture when shared (optional)" hint="Empty uses the site's picture." value={page.image} fallback={null} photos={photos} uploadImage={uploadImage} onChange={(img) => onChange({ image: img })} />
      </div>
      <div className="border-t border-border px-4 py-3">
        <button type="button" className={`${smallBtn} text-destructive`} onClick={onRemove}>
          <Trash2 className="h-3.5 w-3.5" /> Delete page
        </button>
      </div>
    </div>
  );
}

function swap<T>(list: T[], i: number, j: number): T[] {
  if (j < 0 || j >= list.length) return list;
  const next = list.slice();
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** The site's top menu: on/off, and its links (Home, a page, or any link). */
export function MenuPanel({
  menu,
  pages,
  onChange,
  onClose,
}: {
  menu: SiteMenuItem[] | null;
  pages: SiteCustomPage[];
  onChange: (next: SiteMenuItem[] | null, typing?: boolean) => void;
  onClose: () => void;
}) {
  const items = menu ?? [];
  const set = (i: number, item: SiteMenuItem, typing = false) => onChange(items.map((x, j) => (j === i ? item : x)), typing);
  const targetValue = (m: SiteMenuItem) => (m.kind === "home" ? "home" : m.kind === "posts" ? "posts" : m.kind === "page" ? `page:${m.pageId}` : "link");
  const retarget = (i: number, m: SiteMenuItem, value: string) => {
    if (value === "home") set(i, { id: m.id, label: m.label, kind: "home" });
    else if (value === "posts") set(i, { id: m.id, label: m.label, kind: "posts" });
    else if (value === "link") set(i, { id: m.id, label: m.label, kind: "link", href: "" });
    else set(i, { id: m.id, label: m.label, kind: "page", pageId: value.slice(5) });
  };
  return (
    <div className="flex h-full flex-col">
      <Header kicker="Site" title="Menu" onClose={onClose} />
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        <div className="flex items-center justify-between text-sm">
          <span>Show a menu at the top</span>
          <Switch checked={menu !== null} onCheckedChange={(on) => onChange(on ? defaultMenu(pages) : null)} aria-label="Show a menu at the top" />
        </div>
        {menu !== null ? (
          <>
            {items.map((m, i) => (
              <div key={m.id} className="space-y-1.5 rounded-md border border-border p-2">
                <input className={inputCls} value={m.label} maxLength={SITE_BLOCK_LIMITS.label} placeholder="Label" aria-label={`Link ${i + 1} label`} onChange={(e) => set(i, { ...m, label: e.target.value }, true)} />
                <select className={inputCls} value={targetValue(m)} aria-label={`Link ${i + 1} goes to`} onChange={(e) => retarget(i, m, e.target.value)}>
                  <option value="home">Home page</option>
                  {pages.map((p) => (
                    <option key={p.id} value={`page:${p.id}`}>
                      Page: {p.title || "Untitled"}
                      {p.hidden ? " (hidden)" : ""}
                    </option>
                  ))}
                  <option value="posts">Posts</option>
                  <option value="link">Another link…</option>
                </select>
                {m.kind === "link" ? (
                  <input className={inputCls} value={m.href} placeholder="https://… or #quote" aria-label={`Link ${i + 1} address`} onChange={(e) => set(i, { ...m, href: e.target.value }, true)} />
                ) : null}
                <div className="flex gap-1">
                  <button type="button" className={smallBtn} disabled={i === 0} onClick={() => onChange(swap(items, i, i - 1))} aria-label="Move up">
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button type="button" className={smallBtn} disabled={i === items.length - 1} onClick={() => onChange(swap(items, i, i + 1))} aria-label="Move down">
                    <ArrowDown className="h-3 w-3" />
                  </button>
                  <button type="button" className={`${smallBtn} ml-auto`} onClick={() => onChange(items.filter((_, j) => j !== i))}>
                    <X className="h-3 w-3" /> Remove
                  </button>
                </div>
              </div>
            ))}
            {items.length < SITE_BLOCK_LIMITS.menuItems ? (
              <button type="button" className={smallBtn} onClick={() => onChange([...items, createMenuItem("link", items, { label: "Get a quote", href: "#quote" })])}>
                <Plus className="h-3.5 w-3.5" /> Add a link
              </button>
            ) : null}
            <p className={hintCls}>Links to hidden pages are left off the menu until the page is live.</p>
          </>
        ) : (
          <p className={hintCls}>Turn it on to link your pages from the top of every page.</p>
        )}
      </div>
    </div>
  );
}
