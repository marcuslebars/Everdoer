/**
 * The customer's quote page (/q/:token) and invoice page (/i/:token), as a brand's
 * document style draws them.
 *
 * "classic" is the white document every brand had; "bold" puts the logo on a band of
 * the brand colour (for logos made for a dark background) and the amount to pay on a
 * card in that colour, with the accent on the button. Both are checked with a navy
 * brand with a cyan accent — the pairing that used to produce white-on-cyan buttons
 * and a white logo on a white page.
 */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ invoice: null as unknown }));
vi.mock("@/lib/invoices-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/invoices-api")>()),
  fetchPublicInvoice: () => Promise.resolve(state.invoice),
}));
vi.mock("@/lib/supabase", () => ({ getSupabaseConfigDiagnostic: () => ({ isConfigured: true }), supabase: {} }));

import { DocumentLookSettings } from "@/components/settings/DocumentLookSettings";
import { colorProblem } from "@/lib/brand-theme";
import PublicInvoicePage from "@/screens/PublicInvoicePage";
import PublicQuotePage from "@/screens/PublicQuotePage";

const NAVY = "rgb(12, 17, 23)";
const CYAN = "rgb(0, 255, 255)";
const INK = "rgb(17, 24, 39)";

const brand = (style: "classic" | "bold") => ({
  name: "A1 Marine Care",
  logoUrl: "https://a1marinecare.ca/images/logos/logo.png",
  primaryColor: "#0C1117",
  accentColor: "#00FFFF",
  style,
  replyEmail: "contact@a1marinecare.ca",
  replyPhone: "705-996-1010",
  websiteUrl: "https://a1marinecare.ca",
  address: "1 Harbour Rd\nMidland ON",
  taxRegistrationNumber: "123456789 RT0001",
});

const invoice = (style: "classic" | "bold", over: Record<string, unknown> = {}) => ({
  token: "t",
  invoiceNumber: "INV-2026-0023",
  title: "Shrink wrap — 17 ft",
  status: "sent",
  state: "open",
  currency: "CAD",
  issueDate: "2026-12-04",
  dueDate: "2026-12-04",
  paymentTermsDays: 0,
  billTo: { name: "Pat Smith", attention: null, email: "pat@example.com", phone: null, address: null, taxNumber: null },
  lines: [{ label: "Shrink wrap", description: null, quantity: 17, unitPriceCents: 2800, amountCents: 47600 }],
  subtotalCents: 47600,
  taxRateBps: 1300,
  taxCents: 6188,
  totalCents: 53788,
  creditCents: 0,
  paidCents: 0,
  pendingCents: 0,
  balanceCents: 53788,
  notes: null,
  footerText: null,
  paidAt: null,
  brand: brand(style),
  payment: { card: true, bankDebit: true, etransfer: { email: "pay@a1marinecare.ca", instructions: null }, cheque: null, cash: false },
  publicUrl: "https://quotes.a1marinecare.ca/i/t",
  ...over,
});

const quote = (style: "classic" | "bold", over: Record<string, unknown> = {}) => ({
  token: "t",
  quoteNumber: "Q-2026-0052",
  title: "Mobile shrink wrap — 23 ft bowrider",
  introMessage: null,
  currency: "CAD",
  state: "active",
  sentAt: "2026-12-01T19:25:00Z",
  validUntil: "2026-12-31T19:25:00Z",
  lineItems: [
    { serviceId: "shrink_wrap", label: "Mobile shrink wrap", description: "Mobile shrink wrap — 23 × $28.00", quantity: 1, unitPriceCents: 64400, amountCents: 64400, optional: false, selected: true, custom: false },
    { serviceId: "door", label: "Access door", description: "Access door", quantity: 2, unitPriceCents: 6800, amountCents: 13600, optional: false, selected: true, custom: false },
  ],
  subtotalCents: 78000,
  taxCents: 10140,
  totalCents: 88140,
  depositCents: 25000,
  taxRateBps: 1300,
  depositRateBps: 2500,
  depositFlatCents: 25000,
  approvedByName: null,
  depositPaidAt: null,
  customerName: "Pat Smith",
  brand: { ...brand(style), termsText: null, cancellationPolicy: null },
  ...over,
});

function renderInvoice(payload: unknown) {
  state.invoice = payload;
  return render(
    <MemoryRouter initialEntries={["/i/t"]}>
      <Routes>
        <Route path="/i/:token" element={<PublicInvoicePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function renderQuote(payload: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ data: payload }), { status: 200, headers: { "Content-Type": "application/json" } })),
  );
  return render(
    <MemoryRouter initialEntries={["/q/t"]}>
      <Routes>
        <Route path="/q/:token" element={<PublicQuotePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  state.invoice = null;
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("invoice page", () => {
  it("bold: the logo sits on a band of the brand colour, ruled in the accent", async () => {
    renderInvoice(invoice("bold"));
    const band = await screen.findByTestId("brand-band");
    expect(band).toHaveStyle({ background: NAVY });
    expect(band.style.borderBottom).toBe("3px solid #00FFFF");
    expect(within(band).getByTestId("brand-logo")).toHaveAttribute("src", "https://a1marinecare.ca/images/logos/logo.png");
    // The band names the document, so the heading under it says what it's for.
    expect(within(band).getByText("INV-2026-0023")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Shrink wrap — 17 ft");
    expect(screen.queryByTestId("brand-rule")).toBeNull();
  });

  it("bold: the balance is a card in the brand colour with the accent on the amount and the pay button", async () => {
    renderInvoice(invoice("bold"));
    const panel = await screen.findByTestId("amount-panel");
    expect(panel).toHaveStyle({ background: NAVY });
    expect(within(panel).getByText("$537.88")).toHaveStyle({ color: CYAN });
    const pay = within(panel).getByRole("button", { name: "Pay $537.88 by card" });
    // Cyan with dark text — never white on cyan.
    expect(pay).toHaveStyle({ background: CYAN, color: INK });
    expect(within(panel).getByRole("button", { name: "Pay by bank debit" })).toHaveStyle({ color: "rgb(255, 255, 255)" });
  });

  it("classic: a white page ruled in the brand colour, with the pay button in it", async () => {
    renderInvoice(invoice("classic"));
    expect(await screen.findByTestId("brand-rule")).toHaveStyle({ background: NAVY });
    expect(screen.queryByTestId("brand-band")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Invoice INV-2026-0023");
    const panel = screen.getByTestId("amount-panel");
    expect(panel).toHaveStyle({ background: "rgb(249, 250, 251)" });
    expect(within(panel).getByRole("button", { name: "Pay $537.88 by card" })).toHaveStyle({ background: NAVY, color: "rgb(255, 255, 255)" });
  });

  it("says who it's from: address, contact and tax number beside Bill to", async () => {
    renderInvoice(invoice("bold"));
    const from = (await screen.findByRole("heading", { name: "From" })).parentElement!;
    expect(from).toHaveTextContent("A1 Marine Care");
    expect(from).toHaveTextContent("1 Harbour Rd");
    expect(from).toHaveTextContent("HST/GST #: 123456789 RT0001");
    expect(within(from).getByRole("link", { name: "705-996-1010" })).toHaveAttribute("href", "tel:7059961010");
    expect(screen.getByRole("heading", { name: "Bill to" }).parentElement).toHaveTextContent("Pat Smith");
  });

  it("lists the offline ways to pay under the card, each as its own option", async () => {
    renderInvoice(invoice("bold"));
    expect(await screen.findByRole("heading", { name: "Other ways to pay" })).toBeInTheDocument();
    expect(screen.getByText("pay@a1marinecare.ca")).toBeInTheDocument();
  });

  it("with no online payment set up, the offline options are simply how to pay", async () => {
    renderInvoice(invoice("bold", { payment: { card: false, bankDebit: false, etransfer: { email: "pay@a1marinecare.ca", instructions: null }, cheque: null, cash: false } }));
    expect(await screen.findByRole("heading", { name: "How to pay" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /by card/ })).toBeNull();
  });

  it("a paid invoice offers nothing to pay", async () => {
    renderInvoice(invoice("bold", { state: "paid", status: "paid", balanceCents: 0, paidCents: 53788, paidAt: "2026-12-05T15:00:00Z" }));
    expect(await screen.findByText("Paid in full")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Pay/ })).toBeNull();
    expect(screen.queryByRole("heading", { name: /ways to pay|How to pay/ })).toBeNull();
  });

  it("names the brand and never the platform", async () => {
    const { container } = renderInvoice(invoice("bold"));
    await screen.findByTestId("brand-band");
    expect(container.textContent?.toLowerCase()).not.toMatch(/everdoer|empirevu/);
  });
});

describe("quote page", () => {
  it("bold: band, prepared-for, and the deposit card with the approve button on it", async () => {
    renderQuote(quote("bold"));
    const band = await screen.findByTestId("brand-band");
    expect(band).toHaveStyle({ background: NAVY });
    expect(within(band).getByText("Q-2026-0052")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Prepared for" }).parentElement).toHaveTextContent("Pat Smith");

    const panel = screen.getByTestId("amount-panel");
    expect(panel).toHaveStyle({ background: NAVY });
    expect(within(panel).getByText("Due today")).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Approve & pay $250.00" })).toHaveStyle({ background: CYAN, color: INK });
  });

  it("doesn't repeat a line's name in its description, and shows quantity × rate", async () => {
    renderQuote(quote("bold"));
    await screen.findByTestId("brand-band");
    expect(screen.getByText("23 × $28.00")).toBeInTheDocument();
    expect(screen.queryByText("Mobile shrink wrap — 23 × $28.00")).toBeNull();
    // A line whose description is only its name shows the name once, plus its rate.
    expect(screen.getAllByText("Access door")).toHaveLength(1);
    expect(screen.getByText("2 × $68.00")).toBeInTheDocument();
  });

  it("approval still needs a name and the terms ticked", async () => {
    renderQuote(quote("bold"));
    const approve = await screen.findByRole("button", { name: "Approve & pay $250.00" });
    expect(approve).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Type your full name to approve"), { target: { value: "Pat Smith" } });
    expect(approve).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(approve).toBeEnabled());
  });

  it("classic: white page, light card, button in the brand colour", async () => {
    renderQuote(quote("classic"));
    expect(await screen.findByTestId("brand-rule")).toHaveStyle({ background: NAVY });
    expect(screen.getByText("Q-2026-0052")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Approve & pay $250.00" })).toHaveStyle({ background: NAVY, color: "rgb(255, 255, 255)" });
  });

  it("once the deposit is paid it says so, instead of asking for it again", async () => {
    renderQuote(quote("bold", { state: "confirmed", approvedByName: "Pat Smith", depositPaidAt: "2026-12-02T15:00:00Z" }));
    const panel = await screen.findByTestId("amount-panel");
    expect(within(panel).getByText("Deposit paid")).toBeInTheDocument();
    expect(screen.queryByText("Due today")).toBeNull();
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
  });

  it("an older quote with no customer name or line quantities still renders", async () => {
    const old = quote("classic", { customerName: undefined });
    (old.lineItems as Array<Record<string, unknown>>).forEach((l) => {
      delete l.quantity;
      delete l.unitPriceCents;
    });
    renderQuote(old);
    expect(await screen.findByRole("button", { name: "Approve & pay $250.00" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Prepared for" })).toBeNull();
  });
});

describe("Settings → Invoices → look", () => {
  const base = {
    brandName: "A1 Marine Care",
    logoUrl: null,
    primaryColor: "#0C1117",
    accentColor: "#00FFFF",
    style: "classic" as const,
    disabled: false,
  };

  it("switches style and edits colours through one onChange", () => {
    const onChange = vi.fn();
    render(<DocumentLookSettings {...base} onChange={onChange} />);
    expect(screen.getByRole("radio", { name: /Classic/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: /Bold/ }));
    expect(onChange).toHaveBeenCalledWith({ documentStyle: "bold" });
    fireEvent.change(screen.getByLabelText("Brand colour"), { target: { value: "#123456" } });
    expect(onChange).toHaveBeenCalledWith({ brandPrimaryColor: "#123456" });
    fireEvent.click(screen.getAllByRole("button", { name: "Clear" })[1]);
    expect(onChange).toHaveBeenCalledWith({ brandAccentColor: "" });
  });

  it("previews with the same theme the real documents use", () => {
    render(<DocumentLookSettings {...base} style="bold" onChange={() => {}} />);
    const preview = screen.getByTestId("document-look-preview");
    expect(within(preview).getByText("Pay $759.36 by card")).toHaveStyle({ background: CYAN, color: INK });
  });

  it("says so when the accent can't be seen on the brand colour", () => {
    render(<DocumentLookSettings {...base} style="bold" accentColor="#101820" onChange={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent(/too close to your brand colour/);
  });

  it("only accepts a full hex colour, or nothing", () => {
    expect(colorProblem("Brand colour", "")).toBeNull();
    expect(colorProblem("Brand colour", "#0C1117")).toBeNull();
    expect(colorProblem("Brand colour", "navy")).toMatch(/Brand colour should look like/);
    expect(colorProblem("Accent colour", "#0CF")).toMatch(/Accent colour/);
  });
});
