/**
 * The shared frame of a brand's customer-facing pages — the quote (/q/:token) and
 * the invoice (/i/:token): the header the logo sits on, who it's for and who it's
 * from, and the card holding the amount to pay.
 *
 * Every colour comes from the brand's theme (lib/brand-theme), so the two pages,
 * the PDF and the emails agree, and so a light brand colour never ends up as
 * unreadable text. Everything here is the BRAND's; the platform is named nowhere.
 */
import { Loader2 } from "lucide-react";

import { BORDER, INK, MUTED, type BrandTheme } from "@/lib/brand-theme";
import { DOCUMENT_FONT, bareUrl, sectionLabel, type DocumentBrand } from "./brand-document";

// ─── Shell + header ──────────────────────────────────────────────────────────

/**
 * The page frame.
 *
 * classic: a thin rule in the brand colour, then the logo on white.
 * bold:    the logo on a full-width band in the brand colour, with the kind of
 *          document ("Invoice INV-2026-0007") on the right and the accent rule under it.
 *
 * `brand` is null while loading and on the not-found page: nothing is known yet,
 * so the frame is neutral.
 */
export function DocumentShell({
  theme,
  brand,
  kind,
  reference,
  maxWidth = 720,
  children,
}: {
  theme: BrandTheme;
  brand: DocumentBrand | null;
  /** "Invoice" / "Quote" — shown on the band in the bold style. */
  kind?: string;
  reference?: string | null;
  maxWidth?: number;
  children: React.ReactNode;
}) {
  const bold = theme.style === "bold" && brand !== null;
  const name = brand?.name?.trim() || null;

  const mark = brand?.logoUrl ? (
    <img
      src={brand.logoUrl}
      alt={name ?? ""}
      style={{ height: bold ? 40 : 44, width: "auto", maxWidth: "100%", display: "block" }}
      data-testid="brand-logo"
    />
  ) : name ? (
    <div style={{ fontSize: 20, fontWeight: 700, color: bold ? theme.onBand : theme.ink }}>{name}</div>
  ) : null;

  return (
    <div style={{ minHeight: "100vh", background: "#fff", color: INK, fontFamily: DOCUMENT_FONT }}>
      {bold ? (
        <div data-testid="brand-band" style={{ background: theme.band, color: theme.onBand, borderBottom: `3px solid ${theme.rule}` }}>
          <header
            className="flex items-center justify-between gap-4"
            style={{ maxWidth, margin: "0 auto", padding: "22px 20px" }}
          >
            <div className="min-w-0">{mark}</div>
            {kind && (
              <div className="shrink-0 text-right">
                <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.12em", textTransform: "uppercase" }}>{kind}</div>
                {reference && (
                  <div style={{ fontSize: 13, color: theme.bandMuted, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>
                    {reference}
                  </div>
                )}
              </div>
            )}
          </header>
        </div>
      ) : (
        <div data-testid="brand-rule" style={{ height: 4, background: theme.rule }} />
      )}
      <main style={{ maxWidth, margin: "0 auto", padding: bold ? "28px 20px 64px" : "24px 20px 64px" }}>
        {!bold && mark && <header className="mb-6">{mark}</header>}
        {children}
      </main>
    </div>
  );
}

// ─── Who it's for / who it's from ────────────────────────────────────────────

function hasFrom(brand: DocumentBrand): boolean {
  return Boolean(brand.name || brand.address || brand.replyPhone || brand.replyEmail || brand.websiteUrl || brand.taxRegistrationNumber);
}

/** The business's own details: name, address, how to reach it, its tax number. */
export function FromBlock({ brand, theme }: { brand: DocumentBrand; theme: BrandTheme }) {
  if (!hasFrom(brand)) return null;
  return (
    <section aria-labelledby="doc-from">
      <h2 id="doc-from" style={sectionLabel}>From</h2>
      <div style={{ fontSize: 14, lineHeight: 1.55 }}>
        {brand.name && <div style={{ fontWeight: 600 }}>{brand.name}</div>}
        {brand.address && <div style={{ whiteSpace: "pre-line", color: MUTED }}>{brand.address}</div>}
        <ContactLines email={brand.replyEmail} phone={brand.replyPhone} color={theme.ink} />
        {brand.taxRegistrationNumber && <div style={{ color: MUTED }}>HST/GST #: {brand.taxRegistrationNumber}</div>}
      </div>
    </section>
  );
}

/** Two columns from tablet up, stacked on a phone. `to` is the page's own block. */
export function Parties({ to, brand, theme }: { to: React.ReactNode; brand: DocumentBrand; theme: BrandTheme }) {
  const from = hasFrom(brand);
  if (!to && !from) return null;
  return (
    <div className={`mb-6 grid gap-5 ${to && from ? "sm:grid-cols-2" : ""}`}>
      {to}
      {from && <FromBlock brand={brand} theme={theme} />}
    </div>
  );
}

export function ContactLines({ email, phone, color }: { email: string | null; phone: string | null; color: string }) {
  if (!email && !phone) return null;
  return (
    <>
      {phone && (
        <div>
          <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} style={{ color }}>{phone}</a>
        </div>
      )}
      {email && (
        <div>
          <a href={`mailto:${email}`} style={{ color, wordBreak: "break-all" }}>{email}</a>
        </div>
      )}
    </>
  );
}

/**
 * The foot of the page: how to ask a question, then the brand's name and site.
 * One line each — the full details are in the From block at the top.
 */
export function DocumentFooter({ brand, theme }: { brand: DocumentBrand; theme: BrandTheme }) {
  const { replyPhone: phone, replyEmail: email } = brand;
  if (!brand.name && !email && !phone && !brand.websiteUrl) return null;
  const call = phone ? (
    <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} style={{ color: theme.ink, fontWeight: 600, whiteSpace: "nowrap" }}>{phone}</a>
  ) : null;
  const mail = email ? (
    <a href={`mailto:${email}`} style={{ color: theme.ink, fontWeight: 600, overflowWrap: "anywhere" }}>{email}</a>
  ) : null;
  return (
    <footer className="mt-8 pt-4" style={{ borderTop: `1px solid ${BORDER}`, fontSize: 13, lineHeight: 1.6, color: MUTED }}>
      {(call || mail) && (
        <p style={{ margin: "0 0 4px", color: "#374151" }} data-testid="footer-questions">
          Questions? {call && <>Call {call}</>}
          {call && mail && " or "}
          {mail && <>{call ? "email" : "Email"} {mail}</>}.
        </p>
      )}
      {(brand.name || brand.websiteUrl) && (
        <p style={{ margin: 0 }}>
          {brand.name}
          {brand.name && brand.websiteUrl && " · "}
          {brand.websiteUrl && (
            <a href={brand.websiteUrl} target="_blank" rel="noopener noreferrer" style={{ color: theme.ink }}>
              {bareUrl(brand.websiteUrl)}
            </a>
          )}
        </p>
      )}
    </footer>
  );
}

// ─── The amount to pay ───────────────────────────────────────────────────────

/**
 * The card the page builds up to: the amount, a line about it, and the buttons
 * that pay it. Light with a border in the classic style; filled with the brand
 * colour in the bold style, where the accent colours the amount and the button.
 */
export function AmountPanel({
  theme,
  label,
  amount,
  dimmed,
  note,
  children,
}: {
  theme: BrandTheme;
  label: string;
  amount: string;
  /** Nothing is owing (void, expired): the amount is shown without emphasis. */
  dimmed?: boolean;
  note?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <section
      aria-label={label}
      data-testid="amount-panel"
      className="mb-6 rounded-xl"
      style={{
        background: theme.panel,
        color: theme.onPanel,
        border: theme.panelBorder ? `1px solid ${theme.panelBorder}` : "none",
        padding: theme.style === "bold" ? 20 : 16,
      }}
    >
      <div className="flex items-baseline justify-between gap-3">
        <strong style={{ fontSize: 16 }}>{label}</strong>
        <strong
          style={{
            fontSize: 24,
            lineHeight: 1.1,
            color: dimmed ? theme.panelMuted : theme.panelAccent,
            fontVariantNumeric: "tabular-nums",
            whiteSpace: "nowrap",
          }}
        >
          {amount}
        </strong>
      </div>
      {note && <p style={{ margin: "6px 0 0", fontSize: 13, lineHeight: 1.5, color: theme.panelMuted }}>{note}</p>}
      {children && <div style={{ marginTop: 16 }}>{children}</div>}
    </section>
  );
}

/** A button inside the amount panel. Its colours are picked for the panel it sits on. */
export function PanelButton({
  theme,
  variant = "solid",
  busy,
  disabled,
  onClick,
  children,
}: {
  theme: BrandTheme;
  variant?: "solid" | "outline";
  busy?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const solid = variant === "solid";
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-busy={busy || undefined}
      className={`flex w-full items-center justify-center gap-2 rounded-[10px] px-4 outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-50 ${
        solid ? "py-4 text-[17px] font-bold" : "py-3.5 text-base font-semibold"
      } ${busy ? "cursor-wait" : disabled ? "cursor-not-allowed" : "cursor-pointer"}`}
      style={{
        background: solid ? theme.panelAction : "transparent",
        color: solid ? theme.onPanelAction : theme.panelInk,
        border: solid ? "none" : `2px solid ${theme.panelInk}`,
        ["--tw-ring-color" as string]: solid ? theme.panelAction : theme.panelInk,
        ["--tw-ring-offset-color" as string]: theme.panel,
      }}
    >
      {busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

/** Small print under a panel button. */
export function PanelCaption({ theme, children }: { theme: BrandTheme; children: React.ReactNode }) {
  return (
    <p style={{ fontSize: 12, color: theme.panelMuted, margin: "8px 0 0", lineHeight: 1.5, textAlign: "center" }}>{children}</p>
  );
}
