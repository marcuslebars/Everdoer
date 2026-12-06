/**
 * Settings → Invoices → "How your quotes and invoices look": the brand colour, the
 * accent colour and the document style, with a preview drawn from the same theme
 * (lib/brand-theme) the real pages, PDF and emails use — so what the owner sees
 * here is what their customer gets.
 */
import { Check } from "lucide-react";

import { FULL_HEX_RE, brandTheme, contrastRatio, normalizeHex, type DocumentStyle } from "@/lib/brand-theme";
import { cn } from "@/lib/utils";

const STYLE_OPTIONS: Array<{ value: DocumentStyle; label: string; hint: string }> = [
  { value: "classic", label: "Classic", hint: "Your logo on a white page." },
  { value: "bold", label: "Bold", hint: "Your logo on a band of your brand colour. Pick this if your logo is white or light." },
];

function ColorField({
  id,
  label,
  hint,
  value,
  fallback,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: string;
  /** What the swatch shows while nothing is set. */
  fallback: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const valid = FULL_HEX_RE.test(value.trim());
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-foreground mb-1.5">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label} picker`}
          value={valid ? value.trim() : fallback}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value.toUpperCase())}
          className="h-9 w-11 shrink-0 cursor-pointer rounded-lg border border-border bg-secondary p-1 disabled:cursor-not-allowed disabled:opacity-60"
        />
        <input
          id={id}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          maxLength={7}
          placeholder="Not set"
          spellCheck={false}
          className="w-full bg-secondary border border-border rounded-lg px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary/50 disabled:opacity-60 font-mono"
        />
        {value && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange("")}
            className="shrink-0 text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-50"
          >
            Clear
          </button>
        )}
      </div>
      <p className="text-xs text-muted-foreground mt-1">{hint}</p>
    </div>
  );
}

/** A small invoice, drawn with the brand's theme. Decorative: the real thing is one click away. */
function Preview({ brandName, logoUrl, primaryColor, accentColor, style }: {
  brandName: string;
  logoUrl: string | null;
  primaryColor: string;
  accentColor: string;
  style: DocumentStyle;
}) {
  const theme = brandTheme({ primaryColor: normalizeHex(primaryColor), accentColor: normalizeHex(accentColor), style });
  const bold = theme.style === "bold";
  const mark = logoUrl ? (
    <img src={logoUrl} alt="" style={{ height: 26, width: "auto", maxWidth: 150, display: "block" }} />
  ) : (
    <span style={{ fontSize: 14, fontWeight: 700, color: bold ? theme.onBand : theme.ink }}>{brandName}</span>
  );
  return (
    <div
      aria-hidden="true"
      data-testid="document-look-preview"
      className="overflow-hidden rounded-xl border border-border"
      style={{ background: "#fff", color: "#111827", fontFamily: "Inter, system-ui, sans-serif" }}
    >
      {bold ? (
        <div
          className="flex items-center justify-between gap-3"
          style={{ background: theme.band, color: theme.onBand, borderBottom: `2px solid ${theme.rule}`, padding: "12px 14px" }}
        >
          {mark}
          <span style={{ fontSize: 9, fontWeight: 700, letterSpacing: "0.12em" }}>INVOICE</span>
        </div>
      ) : (
        <>
          <div style={{ height: 3, background: theme.rule }} />
          <div style={{ padding: "12px 14px 0" }}>{mark}</div>
        </>
      )}
      <div style={{ padding: "12px 14px 14px" }}>
        <div className="flex justify-between" style={{ fontSize: 11, padding: "4px 0", borderBottom: "1px solid #e5e7eb" }}>
          <span>Shrink wrap — 24 ft</span>
          <span>$672.00</span>
        </div>
        <div
          className="mt-3 rounded-lg"
          style={{
            background: theme.panel,
            color: theme.onPanel,
            border: theme.panelBorder ? `1px solid ${theme.panelBorder}` : "none",
            padding: 10,
          }}
        >
          <div className="flex items-baseline justify-between">
            <strong style={{ fontSize: 11 }}>Balance due</strong>
            <strong style={{ fontSize: 15, color: theme.panelAccent }}>$759.36</strong>
          </div>
          <div
            className="mt-2 rounded-md text-center"
            style={{ background: theme.panelAction, color: theme.onPanelAction, fontSize: 11, fontWeight: 700, padding: "7px 8px" }}
          >
            Pay $759.36 by card
          </div>
        </div>
      </div>
    </div>
  );
}

export function DocumentLookSettings({
  brandName,
  logoUrl,
  primaryColor,
  accentColor,
  style,
  disabled,
  onChange,
}: {
  brandName: string;
  logoUrl: string | null;
  /** "#RRGGBB" or "" (not set). */
  primaryColor: string;
  accentColor: string;
  style: DocumentStyle;
  disabled: boolean;
  onChange: (next: { brandPrimaryColor?: string; brandAccentColor?: string; documentStyle?: DocumentStyle }) => void;
}) {
  const primary = normalizeHex(primaryColor);
  const accent = normalizeHex(accentColor);
  // In the bold style the accent draws on the band; if it can't be told from it, it isn't used.
  const accentLost = style === "bold" && primary !== null && accent !== null && contrastRatio(accent, primary) < 3;

  return (
    <section className="space-y-4" aria-labelledby="document-look-title">
      <div>
        <h3 id="document-look-title" className="text-sm font-semibold text-foreground">
          How your quotes and invoices look
        </h3>
        <p className="text-xs text-muted-foreground mt-0.5">
          Used on your quotes, invoices, their PDFs and the emails they go out in.{" "}
          {logoUrl ? "Your logo comes from Your website." : "Add your logo under Your website."}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1fr_260px] gap-5">
        <div className="space-y-4">
          <div role="radiogroup" aria-label="Document style" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {STYLE_OPTIONS.map((opt) => {
              const selected = style === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={disabled}
                  onClick={() => onChange({ documentStyle: opt.value })}
                  className={cn(
                    "text-left rounded-lg border p-3 transition-colors disabled:opacity-60",
                    selected ? "border-primary bg-primary/5" : "border-border hover:bg-secondary/60",
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-foreground">{opt.label}</span>
                    {selected && <Check className="w-4 h-4 text-primary" aria-hidden="true" />}
                  </span>
                  <span className="block text-xs text-muted-foreground mt-0.5">{opt.hint}</span>
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <ColorField
              id="brand-primary-color"
              label="Brand colour"
              hint={style === "bold" ? "Fills the band behind your logo and the amount due." : "The rule across the top, buttons and links."}
              value={primaryColor}
              fallback="#1F2937"
              disabled={disabled}
              onChange={(v) => onChange({ brandPrimaryColor: v })}
            />
            <ColorField
              id="brand-accent-color"
              label="Accent colour"
              hint={style === "bold" ? "The rule under the band, the amount due and the pay button." : "Used by the Bold style."}
              value={accentColor}
              fallback="#00B4D8"
              disabled={disabled}
              onChange={(v) => onChange({ brandAccentColor: v })}
            />
          </div>

          {accentLost && (
            <p className="text-xs text-[hsl(var(--warning))]" role="status">
              Your accent colour is too close to your brand colour to stand out on it, so the Bold style uses{" "}
              {contrastRatio(primary, "#ffffff") >= contrastRatio(primary, "#111827") ? "white" : "black"} there instead. Pick a lighter or
              darker accent to use it.
            </p>
          )}
        </div>

        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">Preview</p>
          <Preview brandName={brandName} logoUrl={logoUrl} primaryColor={primaryColor} accentColor={accentColor} style={style} />
        </div>
      </div>
    </section>
  );
}
