/**
 * Public quote page — /q/:token
 *
 * The customer-facing surface. Everything on it is the BRAND's: logo, colours,
 * policy text, reply contact. Everdoer is the backend and is never named here.
 *
 * Mobile-first, because almost every open is a phone tap from an email or text.
 *
 * Money rule: the client sends WHICH optional lines are ticked and the server
 * returns the amounts. Nothing here computes a price, and nothing here is
 * trusted at approval — the server recomputes from stored inputs and freezes the
 * result. So a customer editing this page can change their selection (theirs to
 * choose) but never a price.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { AlertCircle } from "lucide-react";

import { useCustomerFavicon } from "@/lib/brand-context";
import { BORDER, MUTED, brandTheme, type BrandTheme } from "@/lib/brand-theme";
import { customerSafeMessage } from "@/lib/public-errors";
import {
  AmountPanel,
  DocumentFooter,
  DocumentShell,
  PanelButton,
  PanelCaption,
  Parties,
} from "@/components/public/BrandDocument";
import { sectionLabel, useBrandTheme, type DocumentBrand } from "@/components/public/brand-document";

interface PublicLine {
  serviceId: string;
  label: string;
  description: string;
  /** Absent on quotes priced before lines carried a quantity. */
  quantity?: number;
  unitPriceCents?: number;
  amountCents: number;
  optional: boolean;
  selected: boolean;
  custom: boolean;
}

interface Brand extends DocumentBrand {
  termsText: string | null;
  cancellationPolicy: string | null;
}

interface PublicQuote {
  token: string;
  quoteNumber: string | null;
  title: string | null;
  introMessage: string | null;
  currency: string;
  state: "active" | "expired" | "replaced" | "confirmed" | "cancelled";
  sentAt: string | null;
  validUntil: string | null;
  lineItems: PublicLine[];
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  depositCents: number;
  taxRateBps: number;
  depositRateBps: number;
  /** Fixed deposit (cents) when the quote was issued under one; null = percentage. */
  depositFlatCents?: number | null;
  approvedByName: string | null;
  depositPaidAt: string | null;
  /** Who the quote was prepared for. */
  customerName?: string | null;
  brand: Brand;
}

interface Totals {
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  depositCents: number;
  lineItems: PublicLine[];
}

/** The frame before anything is known about the brand: loading, and not found. */
const NEUTRAL = brandTheme({});
const APPROVE_FALLBACK = "Something went wrong. Please try again — if it keeps happening, contact us.";

function money(cents: number, currency: string) {
  return new Intl.NumberFormat("en-CA", { style: "currency", currency }).format(cents / 100);
}

function longDate(iso: string | null) {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" });
}

function formatQty(q: number): string {
  return Number.isInteger(q) ? String(q) : q.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

/**
 * A line's description without its own label repeated at the front: a per-foot line
 * is stored as "Mobile shrink wrap — 23 × $28.00" under the label "Mobile shrink
 * wrap", and the customer only needs the second half.
 */
function lineDetail(line: PublicLine): string | null {
  const label = line.label.trim();
  let detail = (line.description ?? "").trim();
  if (label && detail.toLowerCase().startsWith(label.toLowerCase())) {
    detail = detail.slice(label.length).replace(/^[\s—–:,-]+/, "").trim();
  }
  return detail || null;
}

/** "17 × $28.00" for a line billed by the foot, the hour… Nothing for a single flat price. */
function rateLabel(line: PublicLine, currency: string): string | null {
  const qty = line.quantity ?? 1;
  const unit = line.unitPriceCents;
  if (qty === 1 || typeof unit !== "number" || !Number.isFinite(qty)) return null;
  // Only when it explains the amount shown: a bundled or adjusted line would mislead.
  if (Math.round(qty * unit) !== line.amountCents) return null;
  return `${formatQty(qty)} × ${money(unit, currency)}`;
}

/**
 * Stable key for a line — `custom:{i}` for hand-priced lines (i = its position among
 * the CUSTOM lines, which is how the server numbers them), service id otherwise.
 */
function lineKey(line: PublicLine, index: number, all: PublicLine[]) {
  if (!line.custom) return line.serviceId;
  const customIndex = all.slice(0, index).filter((l) => l.custom).length;
  return `custom:${customIndex}`;
}

export default function PublicQuotePage() {
  const { token = "" } = useParams();
  const [quote, setQuote] = useState<PublicQuote | null>(null);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [name, setName] = useState("");
  const [terms, setTerms] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // True while a new total is being worked out, or when the last one couldn't be:
  // Approve waits, so the customer only ever approves the total on screen.
  const [repricing, setRepricing] = useState(false);
  const [pricesChanged, setPricesChanged] = useState(false);
  const repriceSeq = useRef(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/public/quotes/${encodeURIComponent(token)}`);
        if (!res.ok) {
          if (!cancelled) setNotFound(true);
          return;
        }
        const { data } = await res.json();
        if (cancelled) return;
        setQuote(data as PublicQuote);
        const initial = new Set<string>(
          (data.lineItems as PublicLine[])
            .map((l, i, all) => (l.optional && l.selected ? lineKey(l, i, all) : null))
            .filter((v): v is string => v !== null),
        );
        setSelected(initial);
      } catch {
        if (!cancelled) setNotFound(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Reprice on every toggle. The server is the only thing that knows what a
  // selection costs.
  const reprice = useCallback(
    async (next: Set<string>) => {
      const seq = ++repriceSeq.current;
      setRepricing(true);
      try {
        const res = await fetch(`/api/public/quotes/${encodeURIComponent(token)}/reprice`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ selected: [...next] }),
        });
        const body = await res.json().catch(() => ({}));
        if (seq !== repriceSeq.current) return; // a newer toggle superseded this one
        if (!res.ok) {
          if (body?.code === "prices_changed") setPricesChanged(true);
          setError(customerSafeMessage(res.status, body, "We couldn't update the total. Please refresh the page and try again."));
          return;
        }
        setError(null);
        setTotals(body.data as Totals);
        setRepricing(false);
      } catch {
        // Leave the last known totals on screen rather than flashing a wrong number,
        // but don't let Approve go ahead on a total that may not match the selection.
        if (seq === repriceSeq.current) setError("We couldn't update the total. Please check your connection and try again.");
      }
    },
    [token],
  );

  const brand = quote?.brand;
  const theme = useBrandTheme(brand);

  useCustomerFavicon(brand?.logoUrl);
  /**
   * The tab says the COMPANY's name, not the platform's.
   *
   * index.html ships a single static <title>Everdoer</title> for the whole SPA,
   * which is right for the hub and wrong here: this is the one page a customer
   * sees, on the company's own domain, at the moment they are about to enter a
   * card. A tab reading the name of a business they have never heard of
   * undermines exactly the trust the rest of this page is built to earn.
   *
   * Restored on unmount so navigating back into the hub does not leave a
   * customer's company name on the operator's tab.
   */
  useEffect(() => {
    if (!brand?.name) return;
    const previous = document.title;
    document.title = quote?.quoteNumber
      ? `Quote ${quote.quoteNumber} — ${brand.name}`
      : `Your quote — ${brand.name}`;
    return () => {
      document.title = previous;
    };
  }, [brand?.name, quote?.quoteNumber]);
  const view = totals ?? quote;
  const lines = (totals?.lineItems ?? quote?.lineItems ?? []) as PublicLine[];
  const canApprove = quote?.state === "active";
  const approveBlocked = submitting || repricing || pricesChanged || name.trim().length < 2 || !terms;
  const depositPct = useMemo(
    () => Math.round((quote?.depositRateBps ?? 2500) / 100),
    [quote?.depositRateBps],
  );

  function toggle(key: string) {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelected(next);
    void reprice(next);
  }

  async function approve() {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/quotes/${encodeURIComponent(token)}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The total on screen goes too: the server refuses (rather than charges) a
        // different number.
        body: JSON.stringify({
          fullName: name.trim(),
          termsAccepted: terms,
          selected: [...selected],
          expectedTotalCents: view?.totalCents,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (body?.code === "prices_changed") setPricesChanged(true);
        // Never raw server text on a customer's page — only a message written for them.
        setError(customerSafeMessage(res.status, body, APPROVE_FALLBACK));
        return;
      }
      // Straight to Stripe — no interstitial. The customer taps Approve and the
      // next thing they see is the card form.
      window.location.href = body.data.checkoutUrl;
    } catch {
      setError(APPROVE_FALLBACK);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <DocumentShell theme={NEUTRAL} brand={null} maxWidth={640}>
        <p role="status" style={{ color: MUTED }}>Loading…</p>
      </DocumentShell>
    );
  }

  if (notFound || !quote || !view || !brand) {
    return (
      <DocumentShell theme={NEUTRAL} brand={null} maxWidth={640}>
        <h1 style={{ fontSize: 22, fontWeight: 700, margin: "0 0 8px" }}>Quote not found</h1>
        <p style={{ color: MUTED, margin: 0 }}>
          This link may have expired or been mistyped. Please check the link in your email.
        </p>
      </DocumentShell>
    );
  }

  const bold = theme.style === "bold";
  const depositPaid = quote.state === "confirmed" && Boolean(quote.depositPaidAt);
  const settled = quote.state === "expired" || quote.state === "replaced" || quote.state === "cancelled";
  const depositLabel = canApprove ? "Due today" : depositPaid ? "Deposit paid" : settled ? "Deposit" : "Deposit due";
  const depositNote = settled
    ? null
    : depositPaid
      ? "Thank you. It comes off your final invoice."
      : quote.depositFlatCents
        ? "This deposit locks in your spot and comes off your final invoice."
        : `${depositPct}% deposit locks in your spot. The balance is due later.`;

  return (
    <DocumentShell theme={theme} brand={brand} kind="Quote" reference={quote.quoteNumber} maxWidth={640}>
      <div className="mb-4 flex flex-wrap justify-between gap-3">
        <div className="min-w-0">
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>{quote.title ?? "Your quote"}</h1>
          {/* The band already carries the number in the bold style. */}
          {!bold && quote.quoteNumber && (
            <p style={{ margin: "4px 0 0", color: MUTED, fontSize: 14 }}>{quote.quoteNumber}</p>
          )}
        </div>
        <div className="sm:text-right" style={{ fontSize: 13, color: MUTED }}>
          {longDate(quote.sentAt) && <div>Sent {longDate(quote.sentAt)}</div>}
          {longDate(quote.validUntil) && <div>Valid until {longDate(quote.validUntil)}</div>}
        </div>
      </div>

      <StateBanner quote={quote} theme={theme} />

      {quote.introMessage && (
        <p style={{ whiteSpace: "pre-wrap", lineHeight: 1.6, margin: "0 0 24px" }}>{quote.introMessage}</p>
      )}

      <Parties
        theme={theme}
        brand={brand}
        to={
          quote.customerName ? (
            <section aria-labelledby="prepared-for">
              <h2 id="prepared-for" style={sectionLabel}>Prepared for</h2>
              <div style={{ fontSize: 14, lineHeight: 1.55, fontWeight: 600 }}>{quote.customerName}</div>
            </section>
          ) : null
        }
      />

      <section aria-label="What's included" style={{ borderTop: `1px solid ${BORDER}` }}>
        {lines.map((line, i) => {
          const key = lineKey(line, i, lines);
          const isOn = line.optional ? selected.has(key) : true;
          const rate = rateLabel(line, quote.currency);
          const detail = lineDetail(line);
          return (
            <div
              key={key}
              style={{
                display: "flex",
                gap: 12,
                padding: "14px 0",
                borderBottom: `1px solid ${BORDER}`,
                opacity: line.optional && !isOn ? 0.55 : 1,
              }}
            >
              {line.optional && (
                <input
                  type="checkbox"
                  checked={isOn}
                  disabled={!canApprove}
                  onChange={() => toggle(key)}
                  aria-label={`Include ${line.label}`}
                  style={{ width: 20, height: 20, marginTop: 2, flexShrink: 0, accentColor: theme.ink }}
                />
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>{line.label}</div>
                {detail && <div style={{ fontSize: 13, color: MUTED, marginTop: 2 }}>{detail}</div>}
                {rate && <div style={{ fontSize: 13, color: MUTED, marginTop: 2, fontVariantNumeric: "tabular-nums" }}>{rate}</div>}
                {line.optional && (
                  <div style={{ fontSize: 12, color: theme.ink, marginTop: 4, fontWeight: 600 }}>Optional</div>
                )}
              </div>
              <div style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                {money(line.amountCents, quote.currency)}
              </div>
            </div>
          );
        })}
      </section>

      <section aria-label="Totals" style={{ padding: "16px 0", fontVariantNumeric: "tabular-nums" }}>
        <Row label="Subtotal" value={money(view.subtotalCents, quote.currency)} />
        <Row label={`HST (${(quote.taxRateBps / 100).toFixed(0)}%)`} value={money(view.taxCents, quote.currency)} />
        <Row label="Total" value={money(view.totalCents, quote.currency)} bold />
      </section>

      {brand.cancellationPolicy && (
        <p style={{ fontSize: 13, color: MUTED, lineHeight: 1.6, margin: "0 0 20px" }}>{brand.cancellationPolicy}</p>
      )}

      {/* The deposit and the approval that pays it, as one card. */}
      <AmountPanel
        theme={theme}
        label={depositLabel}
        amount={money(view.depositCents, quote.currency)}
        dimmed={settled}
        note={depositNote}
      >
        {canApprove ? (
          <div style={{ borderTop: `1px solid ${bold ? theme.bandMuted : BORDER}`, paddingTop: 16 }}>
            <label style={{ display: "block", fontWeight: 600, marginBottom: 6 }} htmlFor="approve-name">
              Type your full name to approve
            </label>
            <input
              id="approve-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="name"
              placeholder="Your full name"
              style={{
                width: "100%", padding: "12px 14px", fontSize: 16, borderRadius: 8,
                border: "1px solid #d1d5db", boxSizing: "border-box", background: "#fff", color: "#111827",
              }}
            />

            <label style={{ display: "flex", gap: 10, alignItems: "flex-start", margin: "14px 0" }}>
              <input
                type="checkbox"
                checked={terms}
                onChange={(e) => setTerms(e.target.checked)}
                style={{ width: 20, height: 20, marginTop: 2, flexShrink: 0, accentColor: bold ? theme.panelAction : theme.ink }}
              />
              <span style={{ fontSize: 14, lineHeight: 1.5 }}>
                {brand.termsText ?? "I approve this quote and agree to the terms above."}
              </span>
            </label>

            {error && (
              <div
                role="alert"
                className="mb-3 flex items-start gap-2 rounded-lg p-3"
                style={{ background: "#fef2f2", border: "1px solid #fecaca", color: "#991b1b", fontSize: 14 }}
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <PanelButton theme={theme} onClick={() => void approve()} disabled={approveBlocked} busy={submitting}>
              {submitting ? "Starting secure checkout…" : `Approve & pay ${money(view.depositCents, quote.currency)}`}
            </PanelButton>
            <PanelCaption theme={theme}>Card payment is handled securely by Stripe.</PanelCaption>
          </div>
        ) : null}
      </AmountPanel>

      <DocumentFooter brand={brand} theme={theme} />
    </DocumentShell>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "5px 0", fontWeight: bold ? 700 : 400 }}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

/** The non-active states. Each says plainly what happened and what to do next. */
function StateBanner({ quote, theme }: { quote: PublicQuote; theme: BrandTheme }) {
  if (quote.state === "active") return null;

  const box = (bg: string, border: string, children: React.ReactNode) => (
    <div style={{ background: bg, border: `1px solid ${border}`, borderRadius: 10, padding: 16, marginBottom: 20 }}>
      {children}
    </div>
  );
  const contact = quote.brand.replyPhone
    ? `text or call us at ${quote.brand.replyPhone}`
    : "reply to our email";

  if (quote.state === "expired") {
    return box("#fffbeb", "#fde68a", (
      <>
        <strong>This quote has expired.</strong>
        <p style={{ margin: "6px 0 0", fontSize: 14 }}>
          Prices change between seasons, so we can&apos;t take it as-is — but {contact} and we&apos;ll refresh it for you.
        </p>
      </>
    ));
  }

  if (quote.state === "replaced") {
    return box("#eff6ff", "#bfdbfe", (
      <>
        <strong>This quote has been replaced.</strong>
        <p style={{ margin: "6px 0 0", fontSize: 14 }}>
          We sent you an updated one — please check your email for the newest version.
        </p>
      </>
    ));
  }

  if (quote.state === "cancelled") {
    return box("#f9fafb", "#e5e7eb", (
      <>
        <strong>This quote is no longer active.</strong>
        <p style={{ margin: "6px 0 0", fontSize: 14 }}>If that&apos;s unexpected, {contact}.</p>
      </>
    ));
  }

  // confirmed
  return box("#f0fdf4", "#bbf7d0", (
    <>
      <strong style={{ color: theme.ink }}>
        {quote.depositPaidAt ? "Deposit received — you're booked in." : "Thanks — this quote is approved."}
      </strong>
      <p style={{ margin: "6px 0 0", fontSize: 14 }}>
        {quote.approvedByName && <>Approved by {quote.approvedByName}. </>}
        {quote.depositPaidAt
          ? "We'll be in touch to schedule your drop-off."
          : "We're just waiting on the deposit to confirm your spot."}
      </p>
    </>
  ));
}
