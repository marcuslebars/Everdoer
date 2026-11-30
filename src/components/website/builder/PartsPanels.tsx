import { Eye, Plus, X } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { SITE_BLOCK_LIMITS, SOCIAL_NETWORK_LABELS as SOCIAL_LABEL, SOCIAL_NETWORKS, type BlockLink, type SocialNetwork } from "@/lib/site-blocks";
import {
  defaultPopup,
  FLOAT_KIND_LABELS,
  FLOAT_KINDS,
  POPUP_REPEAT_LABELS,
  POPUP_REPEATS,
  POPUP_TRIGGER_LABELS,
  POPUP_TRIGGERS,
  SITE_PART_LIMITS,
  type SiteFloat,
  type SiteFooter,
  type SiteHeader,
  type SitePopup,
} from "@/lib/site-parts";
import { cn } from "@/lib/utils";

import { ImagePicker } from "./ImagePicker";

const inputCls =
  "w-full bg-background border border-border rounded-md px-2.5 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/50";
const labelCls = "block text-xs font-medium text-foreground mb-1";
const hintCls = "text-xs text-muted-foreground mt-1";
const smallBtn = "inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50";
const on = "bg-primary text-primary-foreground border-primary";

function Shell({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Every page</p>
          <h3 className="truncate text-sm font-semibold text-foreground">{title}</h3>
        </div>
        <button type="button" className="rounded p-1 text-muted-foreground hover:bg-secondary" onClick={onClose} aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4">{children}</div>
    </div>
  );
}

function Toggle({ label, on: value, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span>{label}</span>
      <Switch checked={value} onCheckedChange={onChange} aria-label={label} />
    </div>
  );
}

/** A colour, or the look's own. */
function ColourField({ label, value, onChange }: { label: string; value: string | undefined; onChange: (v: string | undefined, typing?: boolean) => void }) {
  return (
    <div>
      <span className={labelCls}>{label}</span>
      <div className="flex items-center gap-2">
        <input type="color" aria-label={label} className="h-8 w-10 cursor-pointer rounded border border-border bg-transparent p-0.5" value={value ?? "#ffffff"} onChange={(e) => onChange(e.target.value, true)} />
        <button type="button" className={cn(smallBtn, !value && on)} aria-pressed={!value} onClick={() => onChange(undefined)}>
          The look's own
        </button>
      </div>
    </div>
  );
}

function LinkFields({ value, onChange, placeholder }: { value: BlockLink | undefined; onChange: (v: BlockLink | undefined, typing?: boolean) => void; placeholder: string }) {
  return (
    <div className="grid grid-cols-2 gap-1.5">
      <input className={inputCls} value={value?.label ?? ""} maxLength={SITE_BLOCK_LIMITS.label} placeholder={placeholder} onChange={(e) => onChange(e.target.value || value?.href ? { label: e.target.value, href: value?.href ?? "" } : undefined, true)} />
      <input className={inputCls} value={value?.href ?? ""} placeholder="#quote or https://…" onChange={(e) => onChange(e.target.value || value?.label ? { label: value?.label ?? "", href: e.target.value.trim() } : undefined, true)} />
    </div>
  );
}

/** Drop empty and false fields so "off" means "the look's own". */
function tidy<T extends object>(o: T): T {
  const out = { ...o } as Record<string, unknown>;
  for (const k of Object.keys(out)) if (out[k] === undefined || out[k] === false || out[k] === "" || (Array.isArray(out[k]) && !(out[k] as unknown[]).length)) delete out[k];
  return out as T;
}

/**
 * The header on every page (docs/site-builder.md → "Header and footer"): logo, name, size, sticky,
 * colour, phone, a button, and an announcement strip above it.
 */
export function HeaderPanel({
  header,
  companyLogo,
  photos,
  uploadImage,
  onChange,
  onClose,
}: {
  header: SiteHeader;
  companyLogo: string | null;
  photos: string[];
  uploadImage: (file: File) => Promise<string>;
  onChange: (next: SiteHeader, typing?: boolean) => void;
  onClose: () => void;
}) {
  const set = (patch: Partial<SiteHeader>, typing?: boolean) => onChange(tidy({ ...header, ...patch }), typing);
  const logo = header.logo?.url ?? companyLogo;
  const [min, max] = SITE_PART_LIMITS.logoHeight;
  const brand = header.brand ?? (logo ? "logo" : "name");
  return (
    <Shell title="Header" onClose={onClose}>
      <div>
        <span className={labelCls}>Logo</span>
        {logo ? <img src={logo} alt="" className="mb-2 h-12 max-w-[200px] rounded border border-border bg-white object-contain p-1" /> : <p className={hintCls}>No logo yet.</p>}
        <div className="flex flex-wrap items-center gap-2">
          <ImagePicker label={logo ? "Change logo" : "Upload a logo"} photos={photos} uploadImage={uploadImage} onPick={(img) => set({ logo: img })} />
          {header.logo ? (
            <button type="button" className={smallBtn} onClick={() => set({ logo: undefined })}>
              {companyLogo ? "Use the company logo" : "Remove"}
            </button>
          ) : null}
        </div>
      </div>
      <div>
        <span className={labelCls}>Show</span>
        <div className="flex gap-1">
          {(
            [
              ["logo", "Logo"],
              ["name", "Name"],
              ["both", "Both"],
            ] as const
          ).map(([v, label]) => (
            <button key={v} type="button" disabled={v !== "name" && !logo} className={cn(smallBtn, brand === v && on)} aria-pressed={brand === v} onClick={() => set({ brand: v })}>
              {label}
            </button>
          ))}
        </div>
      </div>
      {logo && brand !== "name" ? (
        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <span className="font-medium text-foreground">Logo size</span>
            <span className="text-muted-foreground">{header.logoHeight ?? 44}px</span>
          </div>
          <input type="range" aria-label="Logo size" className="w-full accent-[hsl(var(--primary))]" min={min} max={max} step={2} value={header.logoHeight ?? 44} onChange={(e) => set({ logoHeight: Number(e.target.value) === 44 ? undefined : Number(e.target.value) }, true)} />
        </div>
      ) : null}
      <div className="space-y-2">
        <Toggle label="Stays at the top while scrolling" on={Boolean(header.sticky)} onChange={(v) => set({ sticky: v })} />
        <Toggle label="Phone number" on={!header.hidePhone} onChange={(v) => set({ hidePhone: !v })} />
      </div>
      <div>
        <span className={labelCls}>Button (optional)</span>
        <LinkFields value={header.button} placeholder="Get a quote" onChange={(v, typing) => set({ button: v }, typing)} />
      </div>
      <ColourField label="Background" value={header.bgColor} onChange={(v, typing) => set({ bgColor: v }, typing)} />
      <div className="space-y-2 rounded-md border border-border p-3">
        <span className={labelCls}>Announcement strip</span>
        <input
          className={inputCls}
          value={header.announcement?.text ?? ""}
          maxLength={SITE_PART_LIMITS.announcement}
          placeholder="Booking spring cleanups now: 10% off before April 1"
          onChange={(e) => set({ announcement: e.target.value ? { ...header.announcement, text: e.target.value } : undefined }, true)}
        />
        {header.announcement ? (
          <>
            <input className={inputCls} value={header.announcement.href ?? ""} placeholder="Link (optional): #quote or https://…" onChange={(e) => set({ announcement: { ...header.announcement!, href: e.target.value.trim() || undefined } }, true)} />
            <ColourField label="Strip colour" value={header.announcement.bgColor} onChange={(v, typing) => set({ announcement: { ...header.announcement!, bgColor: v } }, typing)} />
          </>
        ) : (
          <p className={hintCls}>A short message across the very top of every page.</p>
        )}
      </div>
    </Shell>
  );
}

/** The footer on every page: a few lines about the business, links, social pages, what shows, colour. */
export function FooterPanel({ footer, onChange, onClose }: { footer: SiteFooter; onChange: (next: SiteFooter, typing?: boolean) => void; onClose: () => void }) {
  const set = (patch: Partial<SiteFooter>, typing?: boolean) => onChange(tidy({ ...footer, ...patch }), typing);
  const links = footer.links ?? [];
  const socials = footer.socials ?? [];
  return (
    <Shell title="Footer" onClose={onClose}>
      <label className="block">
        <span className={labelCls}>About the business</span>
        <textarea className={cn(inputCls, "resize-y")} rows={3} value={footer.text ?? ""} maxLength={SITE_PART_LIMITS.footerText} placeholder="Family run since 2009. Fully insured." onChange={(e) => set({ text: e.target.value }, true)} />
        <span className={hintCls}>You can also click it on the page and type.</span>
      </label>
      <div className="space-y-1.5">
        <span className={labelCls}>Links</span>
        {links.map((l, i) => (
          <div key={i} className="flex gap-1.5">
            <div className="flex-1">
              <LinkFields value={l} placeholder="Privacy" onChange={(v, typing) => set({ links: links.map((x, j) => (j === i ? (v ?? { label: "", href: "" }) : x)) }, typing)} />
            </div>
            <button type="button" className={smallBtn} onClick={() => set({ links: links.filter((_, j) => j !== i) })} aria-label="Remove link">
              <X className="h-3 w-3" />
            </button>
          </div>
        ))}
        {links.length < SITE_PART_LIMITS.footerLinks ? (
          <button type="button" className={smallBtn} onClick={() => set({ links: [...links, { label: "", href: "" }] })}>
            <Plus className="h-3.5 w-3.5" /> Add a link
          </button>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <span className={labelCls}>Social pages</span>
        {socials.map((x, i) => (
          <div key={i} className="flex gap-1.5">
            <select className={cn(inputCls, "w-32 flex-none")} value={x.network} onChange={(e) => set({ socials: socials.map((y, j) => (j === i ? { ...y, network: e.target.value as SocialNetwork } : y)) })}>
              {SOCIAL_NETWORKS.map((n) => (
                <option key={n} value={n}>
                  {SOCIAL_LABEL[n]}
                </option>
              ))}
            </select>
            <input className={inputCls} value={x.url} placeholder="https://…" onChange={(e) => set({ socials: socials.map((y, j) => (j === i ? { ...y, url: e.target.value } : y)) }, true)} />
            <button type="button" className={smallBtn} onClick={() => set({ socials: socials.filter((_, j) => j !== i) })} aria-label="Remove">
              <X className="h-3 w-3" />
            </button>
          </div>
        ))}
        {socials.length < SITE_PART_LIMITS.socials ? (
          <button type="button" className={smallBtn} onClick={() => set({ socials: [...socials, { network: SOCIAL_NETWORKS.find((n) => !socials.some((s) => s.network === n)) ?? "facebook", url: "" }] })}>
            <Plus className="h-3.5 w-3.5" /> Add a social page
          </button>
        ) : null}
      </div>
      <div className="space-y-2">
        <Toggle label="Phone, area and website" on={!footer.hideContact} onChange={(v) => set({ hideContact: !v })} />
        <Toggle label="Areas we serve" on={!footer.hideAreas} onChange={(v) => set({ hideAreas: !v })} />
        <Toggle label={`© ${new Date().getFullYear()} line`} on={Boolean(footer.copyright)} onChange={(v) => set({ copyright: v })} />
      </div>
      <ColourField label="Background" value={footer.bgColor} onChange={(v, typing) => set({ bgColor: v }, typing)} />
    </Shell>
  );
}

function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return (
    <div>
      <span className={labelCls}>{label}</span>
      <div className="flex flex-wrap gap-1" role="group" aria-label={label}>
        {options.map(([v, text]) => (
          <button key={v} type="button" className={cn(smallBtn, value === v && on)} aria-pressed={value === v} onClick={() => onChange(v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function Range({ label, value, min, max, unit, onChange }: { label: string; value: number; min: number; max: number; unit: string; onChange: (v: number) => void }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="font-medium text-foreground">{label}</span>
        <span className="text-muted-foreground">
          {value}
          {unit}
        </span>
      </div>
      <input type="range" aria-label={label} className="w-full accent-[hsl(var(--primary))]" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

/**
 * The pop-up (docs/site-builder.md → "Pop-up and floating button"): a message, a photo and a
 * button that opens after some seconds, part way down, or when the visitor goes to leave, once
 * per visitor, per visit or per week. "Show it" opens it in the preview.
 */
export function PopupPanel({
  popup,
  photos,
  uploadImage,
  onChange,
  onPreview,
  onClose,
}: {
  popup: SitePopup | undefined;
  photos: string[];
  uploadImage: (file: File) => Promise<string>;
  onChange: (next: SitePopup | undefined, typing?: boolean) => void;
  onPreview: () => void;
  onClose: () => void;
}) {
  if (!popup) {
    return (
      <Shell title="Pop-up" onClose={onClose}>
        <p className="text-sm text-muted-foreground">A message that pops up over the page: a seasonal offer, a booking deadline, a sign-up. Visitors see it once, and can close it.</p>
        <button type="button" className={cn(smallBtn, "w-full justify-center py-2")} onClick={() => onChange(defaultPopup())}>
          <Plus className="h-3.5 w-3.5" /> Add a pop-up
        </button>
      </Shell>
    );
  }
  const set = (patch: Partial<SitePopup>, typing = false) => onChange(tidy({ ...popup, ...patch }) as SitePopup, typing);
  const [dMin, dMax] = SITE_PART_LIMITS.popupDelay;
  const [sMin, sMax] = SITE_PART_LIMITS.popupScroll;
  return (
    <Shell title="Pop-up" onClose={onClose}>
      <Toggle label="Show the pop-up" on={!popup.off} onChange={(v) => set({ off: !v })} />
      <button type="button" className={cn(smallBtn, "w-full justify-center py-2")} onClick={onPreview}>
        <Eye className="h-3.5 w-3.5" /> Show it in the preview
      </button>
      <label className="block">
        <span className={labelCls}>Heading</span>
        <input className={inputCls} value={popup.heading} maxLength={SITE_PART_LIMITS.popupHeading} placeholder="Spring bookings are open" onChange={(e) => set({ heading: e.target.value }, true)} />
      </label>
      <label className="block">
        <span className={labelCls}>Text (optional)</span>
        <textarea className={cn(inputCls, "resize-y")} rows={3} value={popup.text ?? ""} maxLength={SITE_PART_LIMITS.popupText} onChange={(e) => set({ text: e.target.value }, true)} />
      </label>
      <div>
        <span className={labelCls}>Button (optional)</span>
        <LinkFields value={popup.button} placeholder="Get a quote" onChange={(button, typing) => set({ button }, typing)} />
        <p className={hintCls}>#quote goes to your quote form. Leave both empty for no button.</p>
      </div>
      <div className="space-y-2">
        <span className={labelCls}>Photo (optional)</span>
        {popup.image ? (
          <div className="flex items-center gap-2">
            <img src={popup.image.url} alt="" className="h-12 w-20 rounded object-cover" />
            <button type="button" className={smallBtn} onClick={() => set({ image: undefined })}>
              <X className="h-3 w-3" /> Remove
            </button>
          </div>
        ) : (
          <ImagePicker label="Add a photo" uploadImage={uploadImage} photos={photos} onPick={(image) => set({ image })} />
        )}
      </div>
      <Choice label="When it opens" value={popup.trigger} options={POPUP_TRIGGERS.map((t) => [t, POPUP_TRIGGER_LABELS[t]])} onChange={(trigger) => set({ trigger, delay: trigger === "delay" ? (popup.delay ?? 8) : undefined, scroll: trigger === "scroll" ? (popup.scroll ?? 50) : undefined })} />
      {popup.trigger === "delay" ? <Range label="Seconds after the page opens" value={popup.delay ?? 8} min={dMin} max={dMax} unit=" s" onChange={(delay) => set({ delay }, true)} /> : null}
      {popup.trigger === "scroll" ? <Range label="How far down the page" value={popup.scroll ?? 50} min={sMin} max={sMax} unit="%" onChange={(scroll) => set({ scroll }, true)} /> : null}
      {popup.trigger === "exit" ? <p className={hintCls}>When the pointer heads for the top of the browser. Phones have no pointer, so there it opens after 30 seconds.</p> : null}
      <Choice label="How often" value={popup.repeat} options={POPUP_REPEATS.map((r) => [r, POPUP_REPEAT_LABELS[r]])} onChange={(repeat) => set({ repeat })} />
      <Toggle label="Home page only" on={Boolean(popup.homeOnly)} onChange={(homeOnly) => set({ homeOnly })} />
      <p className={hintCls}>Changing the wording shows it again to people who saw the old one. Keep it short: pop-ups that cover the page too soon can annoy people and hurt how you show up on Google.</p>
      <button type="button" className={cn(smallBtn, "text-red-600")} onClick={() => onChange(undefined)}>
        <X className="h-3 w-3" /> Delete the pop-up
      </button>
    </Shell>
  );
}

/** A button that floats in a bottom corner on every page: call, text, get a quote, or any link. */
export function FloatPanel({ float, hasPhone, onChange, onClose }: { float: SiteFloat | undefined; hasPhone: boolean; onChange: (next: SiteFloat | undefined, typing?: boolean) => void; onClose: () => void }) {
  if (!float) {
    return (
      <Shell title="Floating button" onClose={onClose}>
        <p className="text-sm text-muted-foreground">A button that stays in the corner while people scroll: call, text, get a quote, or a link of yours.</p>
        <button type="button" className={cn(smallBtn, "w-full justify-center py-2")} onClick={() => onChange({ kind: hasPhone ? "call" : "quote", side: "right" })}>
          <Plus className="h-3.5 w-3.5" /> Add a floating button
        </button>
      </Shell>
    );
  }
  const set = (patch: Partial<SiteFloat>, typing = false) => onChange(tidy({ ...float, ...patch }) as SiteFloat, typing);
  return (
    <Shell title="Floating button" onClose={onClose}>
      <Toggle label="Show the button" on={!float.off} onChange={(v) => set({ off: !v })} />
      <Choice label="What it does" value={float.kind} options={FLOAT_KINDS.map((k) => [k, FLOAT_KIND_LABELS[k]])} onChange={(kind) => set({ kind, href: kind === "link" ? float.href : undefined })} />
      {(float.kind === "call" || float.kind === "text") && !hasPhone ? <p className="text-xs text-amber-700 dark:text-amber-300">Add the business's phone number in Settings first; until then the button doesn't show.</p> : null}
      {float.kind === "link" ? (
        <label className="block">
          <span className={labelCls}>Link</span>
          <input className={inputCls} value={float.href ?? ""} placeholder="https://… or #a-block" onChange={(e) => set({ href: e.target.value.trim() }, true)} />
        </label>
      ) : null}
      <label className="block">
        <span className={labelCls}>Words</span>
        <input className={inputCls} value={float.label ?? ""} maxLength={SITE_PART_LIMITS.floatLabel} placeholder={{ call: "Call us", text: "Text us", quote: "Get a quote", link: "Learn more" }[float.kind]} onChange={(e) => set({ label: e.target.value }, true)} />
      </label>
      <Choice
        label="Corner"
        value={float.side}
        options={[
          ["left", "Bottom left"],
          ["right", "Bottom right"],
        ]}
        onChange={(side) => set({ side })}
      />
      <Choice
        label="Show on"
        value={float.showOn ?? "both"}
        options={[
          ["both", "Phones and computers"],
          ["phone", "Phones only"],
          ["computer", "Computers only"],
        ]}
        onChange={(v) => set({ showOn: v === "both" ? undefined : v })}
      />
      <p className={hintCls}>On phones it sits above the Call / Get a quote bar.</p>
      <button type="button" className={cn(smallBtn, "text-red-600")} onClick={() => onChange(undefined)}>
        <X className="h-3 w-3" /> Delete the button
      </button>
    </Shell>
  );
}
