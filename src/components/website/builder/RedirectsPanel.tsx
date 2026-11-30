import { useState } from "react";
import { ArrowRight, Plus, X } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { DEFAULT_NOT_FOUND, newRedirectId, normalizeRedirectPath, normalizeRedirectTarget, parseRedirectLines, SITE_REDIRECT_LIMITS as L, type SiteNotFound, type SiteRedirect } from "@/lib/site-redirects";
import { cn } from "@/lib/utils";

const inputCls =
  "w-full bg-background border border-border rounded-md px-2.5 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/50";
const labelCls = "block text-xs font-medium text-foreground mb-1";
const hintCls = "text-xs text-muted-foreground mt-1";
const smallBtn = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";

const URL_VALUE = "__url";

/** One redirect: the old address (cleaned when it loses focus) → a page of the site or another address. */
function RedirectRow({
  redirect,
  index,
  targets,
  livePaths,
  duplicate,
  onChange,
  onRemove,
}: {
  redirect: SiteRedirect;
  index: number;
  targets: Array<{ path: string; label: string }>;
  livePaths: Set<string>;
  duplicate: boolean;
  onChange: (next: SiteRedirect, typing?: boolean) => void;
  onRemove: () => void;
}) {
  const [from, setFrom] = useState(redirect.from);
  const [bad, setBad] = useState(false);
  const isUrl = /^https?:\/\//i.test(redirect.to);
  const known = isUrl || targets.some((t) => t.path === redirect.to);
  const [url, setUrl] = useState(isUrl ? redirect.to : "");
  const commitFrom = () => {
    const p = normalizeRedirectPath(from);
    setBad(!p);
    if (p) {
      setFrom(p);
      onChange({ ...redirect, from: p });
    }
  };
  const shadowed = livePaths.has(redirect.from.replace(/^\//, ""));
  return (
    <div className="space-y-1.5 rounded-md border border-border p-2">
      <div className="flex items-center gap-1.5">
        <input className={inputCls} value={from} placeholder="/old-page" aria-label={`Redirect ${index + 1}: old address`} aria-invalid={bad || undefined} onChange={(e) => setFrom(e.target.value)} onBlur={commitFrom} />
        <button type="button" className="flex-none rounded p-1 text-muted-foreground hover:bg-secondary" onClick={onRemove} aria-label={`Remove redirect ${index + 1}`}>
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="flex items-center gap-1.5">
        <ArrowRight className="h-3.5 w-3.5 flex-none text-muted-foreground" aria-hidden="true" />
        <select
          className={inputCls}
          aria-label={`Redirect ${index + 1}: goes to`}
          value={isUrl ? URL_VALUE : redirect.to}
          onChange={(e) => {
            const v = e.target.value;
            if (v === URL_VALUE) onChange({ ...redirect, to: normalizeRedirectTarget(url) ?? "https://" });
            else onChange({ ...redirect, to: v });
          }}
        >
          {targets.map((t) => (
            <option key={t.path || "home"} value={t.path}>
              {t.label}
            </option>
          ))}
          {!known ? <option value={redirect.to}>A page that's gone (/{redirect.to})</option> : null}
          <option value={URL_VALUE}>Another address…</option>
        </select>
      </div>
      {isUrl ? (
        <input
          className={inputCls}
          value={url}
          placeholder="https://…"
          aria-label={`Redirect ${index + 1}: address`}
          onChange={(e) => setUrl(e.target.value)}
          onBlur={() => {
            const t = normalizeRedirectTarget(url);
            if (t && /^https?:/.test(t)) onChange({ ...redirect, to: t });
          }}
        />
      ) : null}
      {bad ? <p className="text-xs text-red-600">That isn't an address. Type the old page's path (/about-us) or paste its whole address.</p> : null}
      {duplicate ? <p className="text-xs text-amber-700 dark:text-amber-300">Another redirect above has the same old address; the first one wins.</p> : null}
      {shadowed ? <p className="text-xs text-amber-700 dark:text-amber-300">Your site already has a page at this address, so the page shows and this redirect never happens.</p> : null}
      {!known ? <p className="text-xs text-amber-700 dark:text-amber-300">The page it went to isn't on the site any more. Pick another.</p> : null}
    </div>
  );
}

/**
 * Redirects and the page-not-found page (docs/site-builder.md → "Redirects and page not found").
 * While "Show our own page" is on, the preview shows that page.
 */
export function RedirectsPanel({
  redirects,
  notFound,
  targets,
  onRedirects,
  onNotFound,
  onClose,
}: {
  redirects: SiteRedirect[];
  notFound: SiteNotFound | null;
  targets: Array<{ path: string; label: string }>;
  onRedirects: (next: SiteRedirect[], typing?: boolean) => void;
  onNotFound: (next: SiteNotFound | null, typing?: boolean) => void;
  onClose: () => void;
}) {
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState("");
  const [badLines, setBadLines] = useState<string[]>([]);
  const livePaths = new Set(targets.map((t) => t.path).filter(Boolean));
  const seen = new Set<string>();
  const dupes = redirects.map((r) => {
    const d = seen.has(r.from);
    seen.add(r.from);
    return d;
  });
  const add = (pairs: Array<{ from: string; to: string }>) => {
    const ids = redirects.map((r) => r.id);
    const next = [...redirects];
    for (const p of pairs) {
      if (next.length >= L.redirects) break;
      const id = newRedirectId(ids);
      ids.push(id);
      next.push({ id, ...p });
    }
    onRedirects(next);
  };
  const importLines = () => {
    const { pairs, bad } = parseRedirectLines(pasted);
    add(pairs);
    setBadLines(bad);
    if (!bad.length) {
      setPasted("");
      setPasting(false);
    } else setPasted(bad.join("\n"));
  };
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Site</p>
          <h3 className="truncate text-sm font-semibold text-foreground">Redirects and page not found</h3>
        </div>
        <button type="button" className="rounded p-1 text-muted-foreground hover:bg-secondary" onClick={onClose} aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Moving from another website? Send its old addresses to the right page here, so links people saved and your Google rankings carry over. Each one is a permanent (301) redirect.
          </p>
          {redirects.map((r, i) => (
            <RedirectRow
              key={r.id}
              redirect={r}
              index={i}
              targets={targets}
              livePaths={livePaths}
              duplicate={dupes[i]}
              onChange={(next, typing) => onRedirects(redirects.map((x) => (x.id === r.id ? next : x)), typing)}
              onRemove={() => onRedirects(redirects.filter((x) => x.id !== r.id))}
            />
          ))}
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={smallBtn} disabled={redirects.length >= L.redirects} onClick={() => add([{ from: "", to: "" }])}>
              <Plus className="h-3.5 w-3.5" /> Add a redirect
            </button>
            <button type="button" className={cn(smallBtn, pasting && "bg-secondary")} aria-expanded={pasting} onClick={() => setPasting((v) => !v)}>
              Paste a list
            </button>
          </div>
          {pasting ? (
            <div className="space-y-1.5 rounded-md border border-dashed border-border p-2">
              <label className={labelCls} htmlFor="redirect-lines">
                One per line: old address, then where it goes
              </label>
              <textarea
                id="redirect-lines"
                className={cn(inputCls, "resize-y font-mono text-xs")}
                rows={5}
                value={pasted}
                placeholder={"/about-us.html  /\nhttps://oldsite.ca/services/plowing  /snow-plowing\n/blog/spring-tips  /posts/spring-tips"}
                onChange={(e) => setPasted(e.target.value)}
              />
              {badLines.length ? <p className="text-xs text-red-600">These lines didn't work and are left above: {badLines.length}. Check each has two parts.</p> : null}
              <button type="button" className={smallBtn} disabled={!pasted.trim()} onClick={importLines}>
                Add them
              </button>
              <p className="text-[11px] text-muted-foreground">Where it goes: / for the home page, a page's address (/snow-plowing), or a whole https:// address.</p>
            </div>
          ) : null}
          <p className={hintCls}>
            {redirects.length} of {L.redirects}. Addresses are matched without capitals, a trailing slash or anything after a "?".
          </p>
        </div>

        <div className="space-y-2 border-t border-border pt-4">
          <div className="flex items-center justify-between text-sm">
            <span>Show our own page-not-found page</span>
            <Switch checked={notFound !== null} onCheckedChange={(on) => onNotFound(on ? { ...DEFAULT_NOT_FOUND } : null)} aria-label="Show our own page-not-found page" />
          </div>
          <p className="text-xs text-muted-foreground">
            {notFound
              ? "Visitors who reach an address the site doesn't have see this page, with your phone number and links to your pages. The preview is showing it."
              : "Off: on your own domain, an address the site doesn't have goes to your home page, as it always has."}
          </p>
          {notFound ? (
            <>
              <label className="block">
                <span className={labelCls}>Heading</span>
                <input className={inputCls} value={notFound.heading} maxLength={L.heading} onChange={(e) => onNotFound({ ...notFound, heading: e.target.value }, true)} />
              </label>
              <label className="block">
                <span className={labelCls}>A line under it</span>
                <textarea className={cn(inputCls, "resize-y")} rows={2} maxLength={L.text} value={notFound.text} onChange={(e) => onNotFound({ ...notFound, text: e.target.value }, true)} />
              </label>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
