import { useState } from "react";
import { Check, X } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { extractTrackingId, type SiteTracking, type TrackingKey } from "@/lib/site-parts";

const inputCls =
  "w-full bg-background border border-border rounded-md px-2.5 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/50";
const labelCls = "block text-xs font-medium text-foreground mb-1";
const hintCls = "text-xs text-muted-foreground mt-1";

const FIELDS: Array<{ key: TrackingKey; label: string; placeholder: string; hint: string }> = [
  { key: "ga4", label: "Google Analytics 4", placeholder: "G-XXXXXXXXXX", hint: "Admin → Data streams → your site → Measurement ID." },
  { key: "gtm", label: "Google Tag Manager", placeholder: "GTM-XXXXXXX", hint: "Only if you use Tag Manager; it's at the top of your container." },
  { key: "metaPixel", label: "Meta Pixel (Facebook and Instagram ads)", placeholder: "123456789012345", hint: "Events Manager → Data sources → your pixel's ID." },
  { key: "googleVerify", label: "Google Search Console verification", placeholder: "Paste the HTML tag or its code", hint: "Add property → URL prefix → HTML tag." },
  { key: "bingVerify", label: "Bing Webmaster Tools verification", placeholder: "Paste the meta tag or its code", hint: "Add a site → HTML Meta Tag." },
];

/**
 * One tracking id: paste the id, the whole snippet or the meta tag; the id is pulled out of it
 * when the field loses focus, and a paste that has none says so.
 */
function IdField({ field, value, onChange }: { field: (typeof FIELDS)[number]; value: string | undefined; onChange: (v: string | undefined) => void }) {
  const [text, setText] = useState(value ?? "");
  const [bad, setBad] = useState(false);
  const commit = (raw: string) => {
    if (!raw.trim()) {
      setBad(false);
      setText("");
      onChange(undefined);
      return;
    }
    const id = extractTrackingId(field.key, raw);
    setBad(!id);
    if (id) {
      setText(id);
      onChange(id);
    }
  };
  const id = `trk-${field.key}`;
  return (
    <div>
      <label className={labelCls} htmlFor={id}>
        {field.label}
      </label>
      <div className="relative">
        <input
          id={id}
          className={inputCls}
          value={text}
          placeholder={field.placeholder}
          spellCheck={false}
          autoComplete="off"
          aria-invalid={bad || undefined}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            e.preventDefault();
            commit(e.clipboardData.getData("text"));
          }}
          onBlur={() => commit(text)}
        />
        {value && !bad ? <Check className="absolute right-2 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-600" aria-label="Saved" /> : null}
      </div>
      <p className={bad ? "mt-1 text-xs text-red-600" : hintCls}>{bad ? `That doesn't look like a ${field.label} code. Check you copied the right thing.` : field.hint}</p>
    </div>
  );
}

/**
 * Tracking for the whole site (docs/site-builder.md → "Tracking"): Google Analytics, Tag Manager,
 * the Meta Pixel and search-engine verification, plus the optional "ask first" notice.
 */
export function TrackingPanel({ tracking, onChange, onClose }: { tracking: SiteTracking; onChange: (next: SiteTracking) => void; onClose: () => void }) {
  const set = (patch: Partial<SiteTracking>) => {
    const next = { ...tracking, ...patch } as Record<string, unknown>;
    for (const k of Object.keys(next)) if (next[k] === undefined || next[k] === false || next[k] === "") delete next[k];
    onChange(next as SiteTracking);
  };
  const anyTag = Boolean(tracking.ga4 || tracking.gtm || tracking.metaPixel);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Every page</p>
          <h3 className="truncate text-sm font-semibold text-foreground">Tracking and verification</h3>
        </div>
        <button type="button" className="rounded p-1 text-muted-foreground hover:bg-secondary" onClick={onClose} aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
        <p className="text-sm text-muted-foreground">Paste an ID, or the whole code your Google or Meta account gives you, and we'll find the ID in it.</p>
        {FIELDS.map((f) => (
          <IdField key={f.key} field={f} value={tracking[f.key]} onChange={(v) => set({ [f.key]: v })} />
        ))}
        <div className="space-y-1 rounded-md border border-border p-3">
          <div className="flex items-center justify-between text-sm">
            <span>Ask visitors first</span>
            <Switch checked={Boolean(tracking.consent)} disabled={!anyTag} onCheckedChange={(consent) => set({ consent })} aria-label="Ask visitors first" />
          </div>
          <p className="text-xs text-muted-foreground">Shows a small notice and only turns on Analytics, Tag Manager and the Pixel once they press OK. Fewer visits get counted, but it's the safest choice.</p>
        </div>
        <div className="rounded-md bg-secondary/60 p-3 text-xs text-muted-foreground">
          <p className="font-medium text-foreground">What's measured</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            <li>Page views.</li>
            <li>Every quote form or form block that gets sent: "Lead" in Meta, "generate_lead" in Google Analytics, "evd_lead" in Tag Manager.</li>
            <li>Taps on your phone number or Text buttons: "Contact" in Meta, "click_to_call" / "click_to_text" in Google Analytics.</li>
          </ul>
          <p className="mt-1">Nothing is tracked in the builder or previews, so your own editing isn't counted.</p>
        </div>
      </div>
    </div>
  );
}
