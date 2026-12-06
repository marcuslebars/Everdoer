/**
 * Invoice + statement PDFs (pdf-lib, pure JS — no headless browser, no native
 * deps, runs in the Next server and the reminder job alike).
 *
 * Built from the same InvoiceDocument the page and the emails use, so the PDF can
 * never disagree with them. Branded from the company: logo, name, colours, HST
 * number and address, in the brand's document style (lib/brand-theme): "classic"
 * puts the logo on white under a thin rule; "bold" puts it on a band in the brand
 * colour, for logos made for a dark background. The platform is named nowhere.
 *
 * Standard PDF fonts only cover Latin-1-ish text (WinAnsi). Anything outside it
 * (emoji, other scripts) is replaced rather than allowed to throw — a customer's
 * name must never be the reason an invoice can't be produced.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";

import { brandTheme, type BrandTheme } from "@/lib/brand-theme";
import {
  formatCalendarDate,
  formatMoney,
  formatTaxRate,
  termsLabel,
  type InvoiceBrand,
  type InvoiceDocument,
  type InvoicePaymentOptions,
} from "./document";

const PAGE_W = 612; // US Letter, points
const PAGE_H = 792;
const MARGIN = 48;
const CONTENT_W = PAGE_W - MARGIN * 2;

const INK = rgb(0.07, 0.09, 0.15);
const MUTED = rgb(0.42, 0.45, 0.5);
const RULE = rgb(0.9, 0.91, 0.93);
const OVERDUE_RED = rgb(0.75, 0.15, 0.15);

function hexToRgb(hex: string | null | undefined, fallback: RGB): RGB {
  const m = typeof hex === "string" ? hex.trim().match(/^#?([0-9a-f]{6})$/i) : null;
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/** The brand's document theme, as pdf-lib colours. */
interface PdfTheme {
  bold: boolean;
  band: RGB;
  onBand: RGB;
  bandMuted: RGB;
  rule: RGB;
  /** The brand colour where it is drawn as text on white. */
  ink: RGB;
  /** Classic: the top rule, and the tint behind the table header and the balance. */
  tint: RGB;
  onPanel: RGB;
  panelAccent: RGB;
}

function pdfTheme(brand: InvoiceBrand): PdfTheme {
  const t: BrandTheme = brandTheme({ primaryColor: brand.primaryColor, accentColor: brand.accentColor, style: brand.style });
  const c = (hex: string) => hexToRgb(hex, INK);
  return {
    bold: t.style === "bold",
    band: c(t.band),
    onBand: c(t.onBand),
    bandMuted: c(t.bandMuted),
    rule: c(t.rule),
    ink: c(t.ink),
    // No colour set → the classic rule and tints are ink, as they always were.
    tint: hexToRgb(brand.primaryColor, INK),
    onPanel: c(t.onPanel),
    panelAccent: c(t.panelAccent),
  };
}

/** Replace anything the standard fonts can't encode. */
export function pdfSafe(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/\u00A0/g, " ")
    .replace(/\t/g, " ")
    .replace(/[^\n\x20-\x7E\u00A1-\u00FF]/gu, "?");
}

class Layout {
  page: PDFPage;
  y: number;

  constructor(
    readonly doc: PDFDocument,
    readonly font: PDFFont,
    readonly bold: PDFFont,
    readonly onNewPage: (l: Layout) => void,
  ) {
    this.page = doc.addPage([PAGE_W, PAGE_H]);
    this.y = PAGE_H - MARGIN;
  }

  ensure(height: number): void {
    if (this.y - height < MARGIN + 24) {
      this.page = this.doc.addPage([PAGE_W, PAGE_H]);
      this.y = PAGE_H - MARGIN;
      this.onNewPage(this);
    }
  }

  text(t: string, x: number, size: number, opts: { font?: PDFFont; color?: RGB; y?: number } = {}): void {
    this.page.drawText(pdfSafe(t), { x, y: opts.y ?? this.y, size, font: opts.font ?? this.font, color: opts.color ?? INK });
  }

  textRight(t: string, right: number, size: number, opts: { font?: PDFFont; color?: RGB; y?: number } = {}): void {
    const f = opts.font ?? this.font;
    const s = pdfSafe(t);
    this.page.drawText(s, { x: right - f.widthOfTextAtSize(s, size), y: opts.y ?? this.y, size, font: f, color: opts.color ?? INK });
  }

  wrap(t: string, size: number, width: number, font: PDFFont = this.font): string[] {
    const out: string[] = [];
    for (const para of pdfSafe(t).split("\n")) {
      const words = para.split(/\s+/).filter(Boolean);
      let line = "";
      for (const w of words) {
        const next = line ? `${line} ${w}` : w;
        if (font.widthOfTextAtSize(next, size) <= width) {
          line = next;
        } else {
          if (line) out.push(line);
          // A single over-long word is hard-cut.
          let rest = w;
          while (font.widthOfTextAtSize(rest, size) > width && rest.length > 1) {
            let cut = rest.length - 1;
            while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut--;
            out.push(rest.slice(0, cut));
            rest = rest.slice(cut);
          }
          line = rest;
        }
      }
      out.push(line);
    }
    return out;
  }

  paragraph(t: string, x: number, size: number, width: number, opts: { font?: PDFFont; color?: RGB; lineGap?: number } = {}): void {
    const lines = this.wrap(t, size, width, opts.font);
    const lh = size + (opts.lineGap ?? 3);
    for (const line of lines) {
      this.ensure(lh);
      this.text(line, x, size, opts);
      this.y -= lh;
    }
  }

  rule(color: RGB = RULE): void {
    this.page.drawLine({ start: { x: MARGIN, y: this.y }, end: { x: PAGE_W - MARGIN, y: this.y }, thickness: 0.75, color });
  }
}

async function fetchLogo(doc: PDFDocument, url: string | null): Promise<PDFImage | null> {
  if (!url || !/^https:\/\//i.test(url)) return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3000);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > 3_000_000) return null;
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return await doc.embedPng(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return await doc.embedJpg(bytes);
    return null; // SVG / WebP aren't embeddable — the brand name is drawn instead.
  } catch {
    return null;
  }
}

async function header(l: Layout, brand: InvoiceBrand, theme: PdfTheme, heading: string, metaRows: Array<[string, string]>): Promise<void> {
  l.page.drawRectangle({ x: 0, y: PAGE_H - 6, width: PAGE_W, height: 6, color: theme.tint });
  const top = l.y;
  const logo = await fetchLogo(l.doc, brand.logoUrl);
  let leftY = top;
  if (logo) {
    const ratio = logo.width / logo.height;
    let h = 40;
    let w = ratio * h;
    if (w > 180) {
      w = 180;
      h = w / ratio;
    }
    l.page.drawImage(logo, { x: MARGIN, y: top - h + 8, width: w, height: h });
    leftY = top - h - 6;
  } else {
    l.text(brand.name, MARGIN, 18, { font: l.bold, color: brand.primaryColor ? theme.ink : INK, y: top - 10 });
    leftY = top - 30;
  }

  const brandLines = [
    logo ? brand.name : null,
    ...(brand.address ? brand.address.split("\n") : []),
    brand.replyPhone,
    brand.replyEmail,
    brand.taxRegistrationNumber ? `HST/GST #: ${brand.taxRegistrationNumber}` : null,
  ].filter((v): v is string => Boolean(v && v.trim()));
  for (const line of brandLines) {
    l.text(line, MARGIN, 9, { color: MUTED, y: leftY });
    leftY -= 12;
  }

  const right = PAGE_W - MARGIN;
  l.textRight(heading, right, 22, { font: l.bold, y: top - 12 });
  let rightY = top - 32;
  for (const [k, v] of metaRows) {
    l.textRight(`${k}  ${v}`, right, 9.5, { y: rightY, color: k ? INK : MUTED });
    rightY -= 13;
  }
  l.y = Math.min(leftY, rightY) - 14;
}

const BAND_H = 86;
const BAND_RULE_H = 3;

/**
 * The "bold" header: the logo on a band in the brand colour, the document's name
 * on the right, and the accent rule underneath.
 */
async function bandHeader(l: Layout, brand: InvoiceBrand, theme: PdfTheme, heading: string, reference: string | null): Promise<void> {
  l.page.drawRectangle({ x: 0, y: PAGE_H - BAND_H, width: PAGE_W, height: BAND_H, color: theme.band });
  l.page.drawRectangle({ x: 0, y: PAGE_H - BAND_H - BAND_RULE_H, width: PAGE_W, height: BAND_RULE_H, color: theme.rule });
  const mid = PAGE_H - BAND_H / 2;
  const logo = await fetchLogo(l.doc, brand.logoUrl);
  if (logo) {
    const ratio = logo.width / logo.height;
    let h = 40;
    let w = ratio * h;
    if (w > 210) {
      w = 210;
      h = w / ratio;
    }
    l.page.drawImage(logo, { x: MARGIN, y: mid - h / 2, width: w, height: h });
  } else {
    l.text(brand.name, MARGIN, 20, { font: l.bold, color: theme.onBand, y: mid - 7 });
  }
  const right = PAGE_W - MARGIN;
  l.textRight(heading, right, 22, { font: l.bold, color: theme.onBand, y: reference ? mid - 1 : mid - 8 });
  if (reference) l.textRight(reference, right, 10.5, { color: theme.bandMuted, y: mid - 17 });
  l.y = PAGE_H - BAND_H - BAND_RULE_H - 30;
}

interface InfoColumn {
  label: string;
  /** The first line, drawn strong. */
  lead: string | null;
  lines: string[];
}

function brandLines(brand: InvoiceBrand): string[] {
  return [
    ...(brand.address ? brand.address.split("\n") : []),
    brand.replyPhone,
    brand.replyEmail,
    brand.websiteUrl ? brand.websiteUrl.replace(/^https?:\/\//, "").replace(/\/$/, "") : null,
    brand.taxRegistrationNumber ? `HST/GST #: ${brand.taxRegistrationNumber}` : null,
  ].filter((v): v is string => Boolean(v && v.trim()));
}

/**
 * Under the band: who it's for, who it's from, and the dates — three columns, so a
 * long address on one side never pushes the other down the page.
 */
function infoColumns(l: Layout, left: InfoColumn, middle: InfoColumn, details: Array<[string, string]>): void {
  const top = l.y;
  const drawColumn = (col: InfoColumn, x: number, width: number): number => {
    let y = top;
    l.text(col.label, x, 8.5, { font: l.bold, color: MUTED, y });
    y -= 14;
    if (col.lead) {
      for (const line of l.wrap(col.lead, 11, width, l.bold)) {
        l.text(line, x, 11, { font: l.bold, y });
        y -= 14;
      }
    }
    for (const raw of col.lines) {
      for (const line of l.wrap(raw, 9.5, width)) {
        l.text(line, x, 9.5, { color: MUTED, y });
        y -= 12;
      }
    }
    return y;
  };
  const leftEnd = drawColumn(left, MARGIN, 168);
  const middleEnd = drawColumn(middle, MARGIN + 186, 160);

  const right = PAGE_W - MARGIN;
  const labelX = right - 150;
  let y = top;
  l.text("DETAILS", labelX, 8.5, { font: l.bold, color: MUTED, y });
  y -= 14;
  for (const [k, v] of details) {
    l.text(k, labelX, 9.5, { color: MUTED, y });
    l.textRight(v, right, 9.5, { font: l.bold, y });
    y -= 13;
  }
  l.y = Math.min(leftEnd, middleEnd, y) - 16;
}

function billToColumn(doc: InvoiceDocument): InfoColumn {
  return {
    label: "BILL TO",
    lead: doc.billTo.name,
    lines: [
      doc.billTo.attention ? `Attn: ${doc.billTo.attention}` : null,
      ...(doc.billTo.address ? doc.billTo.address.split("\n") : []),
      doc.billTo.email,
      doc.billTo.phone,
      doc.billTo.taxNumber ? `Tax #: ${doc.billTo.taxNumber}` : null,
    ].filter((v): v is string => Boolean(v && v.trim())),
  };
}

/** The contact line and the page number at the foot of every page. */
function pageFooters(pdf: PDFDocument, font: PDFFont, brand: InvoiceBrand): void {
  const pages = pdf.getPages();
  const contact = pdfSafe(
    [brand.name, brand.replyPhone, brand.websiteUrl ? brand.websiteUrl.replace(/^https?:\/\//, "").replace(/\/$/, "") : brand.replyEmail]
      .filter((v): v is string => Boolean(v && v.trim()))
      .join("  |  "),
  );
  pages.forEach((page, i) => {
    if (contact) page.drawText(contact, { x: MARGIN, y: 30, size: 8, font, color: MUTED });
    // "Page 1 of 1" tells nobody anything.
    if (pages.length > 1) {
      const label = `Page ${i + 1} of ${pages.length}`;
      page.drawText(label, { x: PAGE_W - MARGIN - font.widthOfTextAtSize(label, 8), y: 30, size: 8, font, color: MUTED });
    }
  });
}

function billToBlock(l: Layout, doc: InvoiceDocument): void {
  l.ensure(70);
  l.text("BILL TO", MARGIN, 8.5, { font: l.bold, color: MUTED });
  l.y -= 14;
  l.text(doc.billTo.name, MARGIN, 11, { font: l.bold });
  l.y -= 14;
  const lines = [
    doc.billTo.attention ? `Attn: ${doc.billTo.attention}` : null,
    ...(doc.billTo.address ? doc.billTo.address.split("\n") : []),
    doc.billTo.email,
    doc.billTo.phone,
    doc.billTo.taxNumber ? `Tax #: ${doc.billTo.taxNumber}` : null,
  ].filter((v): v is string => Boolean(v && v.trim()));
  for (const line of lines) {
    l.text(line, MARGIN, 9.5, { color: MUTED });
    l.y -= 12;
  }
  l.y -= 10;
}

function stamp(l: Layout, label: string, color: RGB, baseline?: number): void {
  const size = 26;
  const w = l.bold.widthOfTextAtSize(label, size) + 24;
  const x = PAGE_W - MARGIN - w;
  const y = baseline ?? l.y + 30;
  l.page.drawRectangle({ x, y: y - 8, width: w, height: size + 10, borderColor: color, borderWidth: 2, opacity: 0, borderOpacity: 0.8 });
  l.text(label, x + 12, size, { font: l.bold, color, y });
}

const COL = { qty: MARGIN + CONTENT_W - 210, unit: MARGIN + CONTENT_W - 90, amount: PAGE_W - MARGIN };

/** The strip behind a table's column headings: filled in the bold style, tinted in classic. */
function headingStrip(l: Layout, theme: PdfTheme): RGB {
  if (theme.bold) {
    l.page.drawRectangle({ x: MARGIN, y: l.y - 7, width: CONTENT_W, height: 21, color: theme.band });
    return theme.onBand;
  }
  l.page.drawRectangle({ x: MARGIN, y: l.y - 6, width: CONTENT_W, height: 20, color: theme.tint, opacity: 0.08 });
  return MUTED;
}

function tableHeader(l: Layout, theme: PdfTheme): void {
  l.ensure(24);
  const color = headingStrip(l, theme);
  l.text("DESCRIPTION", MARGIN + 6, 8.5, { font: l.bold, color });
  l.textRight("QTY", COL.qty, 8.5, { font: l.bold, color });
  l.textRight("UNIT PRICE", COL.unit, 8.5, { font: l.bold, color });
  l.textRight("AMOUNT", COL.amount - 6, 8.5, { font: l.bold, color });
  l.y -= 24;
}

/** The amount that matters, in a box: a filled card in the bold style, a tint in classic. */
function amountBox(l: Layout, theme: PdfTheme, x: number, label: string, labelRight: number, amount: string): void {
  const right = PAGE_W - MARGIN;
  if (theme.bold) {
    l.page.drawRectangle({ x, y: l.y - 10, width: right - x, height: 30, color: theme.band });
    l.textRight(label, labelRight, 12, { font: l.bold, color: theme.onPanel });
    l.textRight(amount, right - 8, 13, { font: l.bold, color: theme.panelAccent });
  } else {
    l.page.drawRectangle({ x, y: l.y - 8, width: right - x, height: 26, color: theme.tint, opacity: 0.1 });
    l.textRight(label, labelRight, 12, { font: l.bold });
    l.textRight(amount, right - 6, 12, { font: l.bold });
  }
  l.y -= 34;
}

function qtyLabel(q: number): string {
  return Number.isInteger(q) ? String(q) : q.toFixed(2).replace(/0$/, "");
}

function paymentSection(l: Layout, payment: InvoicePaymentOptions, doc: { publicUrl: string; invoiceNumber: string | null; currency: string; balanceCents: number }): void {
  const blocks: Array<[string, string]> = [];
  if (payment.card || payment.bankDebit) {
    const how = [payment.card ? "card, Apple Pay or Google Pay" : null, payment.bankDebit ? "bank debit" : null].filter(Boolean).join(" or ");
    blocks.push(["Pay online", `By ${how}: ${doc.publicUrl}`]);
  }
  if (payment.etransfer) {
    blocks.push([
      "Interac e-Transfer",
      `Send to ${payment.etransfer.email}${doc.invoiceNumber ? ` with ${doc.invoiceNumber} in the message` : ""}.${payment.etransfer.instructions ? ` ${payment.etransfer.instructions}` : ""}`,
    ]);
  }
  if (payment.cheque) {
    blocks.push(["Cheque", `Payable to ${payment.cheque.payableTo}${payment.cheque.mailTo ? `, mailed to ${payment.cheque.mailTo.replace(/\n/g, ", ")}` : ""}.`]);
  }
  if (payment.cash) blocks.push(["Cash", "Accepted in person."]);
  if (blocks.length === 0) return;

  l.ensure(40);
  l.y -= 6;
  l.text("HOW TO PAY", MARGIN, 8.5, { font: l.bold, color: MUTED });
  l.y -= 15;
  for (const [title, body] of blocks) {
    l.ensure(28);
    l.text(title, MARGIN, 9.5, { font: l.bold });
    l.y -= 12;
    l.paragraph(body, MARGIN, 9.5, CONTENT_W, { color: MUTED });
    l.y -= 4;
  }
}

function footer(l: Layout, text: string | null): void {
  if (!text) return;
  l.ensure(30);
  l.y -= 8;
  l.rule();
  l.y -= 14;
  l.paragraph(text, MARGIN, 8.5, CONTENT_W, { color: MUTED });
}

/** The invoice PDF. */
export async function renderInvoicePdf(doc: InvoiceDocument): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(pdfSafe(`${doc.brand.name} invoice ${doc.invoiceNumber ?? "(draft)"}`));
  pdf.setAuthor(pdfSafe(doc.brand.name));
  pdf.setCreator(pdfSafe(doc.brand.name));
  pdf.setProducer(pdfSafe(doc.brand.name));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const theme = pdfTheme(doc.brand);

  // Column headings repeat only on pages the line items run onto, not on a page
  // that holds just the totals, the payment options or the footer.
  let inLines = false;
  const l = new Layout(pdf, font, bold, (lay) => {
    lay.text(`${doc.brand.name} - Invoice ${doc.invoiceNumber ?? "(draft)"} (continued)`, MARGIN, 9, { color: MUTED });
    lay.y -= 22;
    if (inLines) tableHeader(lay, theme);
  });

  const dates: Array<[string, string]> = [
    ...(doc.issueDate ? [["Issued", formatCalendarDate(doc.issueDate) ?? ""] as [string, string]] : []),
    ...(doc.dueDate ? [["Due", formatCalendarDate(doc.dueDate) ?? ""] as [string, string]] : []),
    ["Terms", termsLabel(doc.paymentTermsDays)],
  ];
  const stampOf: [string, RGB] | null =
    doc.state === "paid" ? ["PAID", rgb(0.09, 0.55, 0.3)] : doc.state === "void" ? ["VOID", rgb(0.75, 0.15, 0.15)] : null;

  if (theme.bold) {
    await bandHeader(l, doc.brand, theme, "INVOICE", doc.invoiceNumber ?? "DRAFT");
    infoColumns(l, billToColumn(doc), { label: "FROM", lead: doc.brand.name, lines: brandLines(doc.brand) }, dates);
    // The stamp gets a row of its own (beside the title) so it never sits on the dates.
    if (stampOf) {
      const rowTop = l.y;
      stamp(l, stampOf[0], stampOf[1], rowTop - 22);
      if (doc.title) l.paragraph(doc.title, MARGIN, 12, CONTENT_W - 150, { font: bold });
      l.y = Math.min(l.y, rowTop - 30) - 16;
    } else if (doc.title) {
      l.paragraph(doc.title, MARGIN, 12, CONTENT_W, { font: bold });
      l.y -= 6;
    }
  } else {
    await header(l, doc.brand, theme, "INVOICE", [["Invoice #", doc.invoiceNumber ?? "DRAFT"], ...dates]);
    billToBlock(l, doc);
    if (stampOf) stamp(l, stampOf[0], stampOf[1]);
    if (doc.title) {
      l.paragraph(doc.title, MARGIN, 12, CONTENT_W, { font: bold });
      l.y -= 6;
    }
  }

  tableHeader(l, theme);
  inLines = true;
  for (const line of doc.lines) {
    const descLines = line.description ? l.wrap(line.description, 8.5, COL.qty - MARGIN - 70) : [];
    const labelLines = l.wrap(line.label, 10, COL.qty - MARGIN - 60, bold);
    const h = labelLines.length * 13 + descLines.length * 11 + 8;
    l.ensure(h);
    const rowTop = l.y;
    l.textRight(qtyLabel(line.quantity), COL.qty, 10, { y: rowTop });
    l.textRight(formatMoney(line.unitPriceCents, doc.currency), COL.unit, 10, { y: rowTop });
    l.textRight(formatMoney(line.amountCents, doc.currency), COL.amount - 6, 10, { y: rowTop });
    for (const t of labelLines) {
      l.text(t, MARGIN + 6, 10, { font: bold });
      l.y -= 13;
    }
    for (const t of descLines) {
      l.text(t, MARGIN + 6, 8.5, { color: MUTED });
      l.y -= 11;
    }
    l.y -= 4;
    l.rule();
    l.y -= 12;
  }
  inLines = false;

  // Totals
  const rows: Array<[string, string, boolean]> = [
    ["Subtotal", formatMoney(doc.subtotalCents, doc.currency), false],
    [`HST/GST (${formatTaxRate(doc.taxRateBps)})`, formatMoney(doc.taxCents, doc.currency), false],
    ["Total", formatMoney(doc.totalCents, doc.currency), true],
  ];
  if (doc.creditCents > 0) rows.push(["Deposit received", `-${formatMoney(doc.creditCents, doc.currency)}`, false]);
  if (doc.paidCents > 0) rows.push(["Payments received", `-${formatMoney(doc.paidCents, doc.currency)}`, false]);
  if (doc.pendingCents > 0) rows.push(["Bank debit clearing", formatMoney(doc.pendingCents, doc.currency), false]);
  l.ensure(rows.length * 16 + 48);
  for (const [k, v, strong] of rows) {
    l.textRight(k, COL.unit, 10, { font: strong ? bold : font, color: strong ? INK : MUTED });
    l.textRight(v, COL.amount - 6, 10, { font: strong ? bold : font });
    l.y -= 16;
  }
  // Clear of the last row: the box used to sit on "Deposit received".
  l.y -= 10;
  amountBox(l, theme, COL.qty - 40, "Balance due", COL.unit, formatMoney(doc.balanceCents, doc.currency));

  if (doc.notes) {
    l.ensure(30);
    l.text("NOTES", MARGIN, 8.5, { font: bold, color: MUTED });
    l.y -= 14;
    l.paragraph(doc.notes, MARGIN, 9.5, CONTENT_W);
    l.y -= 6;
  }

  if (doc.balanceCents > 0 && doc.state !== "void") paymentSection(l, doc.payment, doc);
  footer(l, doc.footerText);
  pageFooters(pdf, font, doc.brand);

  return pdf.save();
}

// ── Statements ───────────────────────────────────────────────────────────────

export interface StatementLine {
  invoiceNumber: string | null;
  title: string | null;
  issueDate: string | null;
  dueDate: string | null;
  totalCents: number;
  paidCents: number;
  balanceCents: number;
  overdue: boolean;
  publicUrl: string;
}

export interface StatementDocument {
  brand: InvoiceBrand;
  payment: InvoicePaymentOptions;
  currency: string;
  statementDate: string;
  customer: { name: string; attention: string | null; address: string | null; email: string | null };
  lines: StatementLine[];
  aging: { current: number; d1_30: number; d31_60: number; d61_90: number; over90: number };
  totalDueCents: number;
  footerText: string | null;
}

export async function renderStatementPdf(st: StatementDocument): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(pdfSafe(`${st.brand.name} statement for ${st.customer.name}`));
  pdf.setAuthor(pdfSafe(st.brand.name));
  pdf.setCreator(pdfSafe(st.brand.name));
  pdf.setProducer(pdfSafe(st.brand.name));
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const theme = pdfTheme(st.brand);
  // Money columns are right-aligned and wide enough for six-figure amounts: a marina's
  // statement is routinely tens of thousands, which used to run "paid" into "balance".
  const cols = { issued: MARGIN + 132, due: MARGIN + 222, total: MARGIN + 378, paid: MARGIN + 444, bal: PAGE_W - MARGIN - 6 };

  const head = (lay: Layout) => {
    lay.ensure(24);
    const color = headingStrip(lay, theme);
    lay.text("INVOICE", MARGIN + 6, 8.5, { font: bold, color });
    lay.text("ISSUED", cols.issued, 8.5, { font: bold, color });
    lay.text("DUE", cols.due, 8.5, { font: bold, color });
    lay.textRight("TOTAL", cols.total, 8.5, { font: bold, color });
    lay.textRight("PAID", cols.paid, 8.5, { font: bold, color });
    lay.textRight("BALANCE", cols.bal, 8.5, { font: bold, color });
    lay.y -= 24;
  };
  let inLines = false;
  const l = new Layout(pdf, font, bold, (lay) => {
    lay.text(`${st.brand.name} - Statement for ${st.customer.name} (continued)`, MARGIN, 9, { color: MUTED });
    lay.y -= 22;
    if (inLines) head(lay);
  });

  const summary: Array<[string, string]> = [
    ["Date", formatCalendarDate(st.statementDate) ?? st.statementDate],
    ["Amount due", formatMoney(st.totalDueCents, st.currency)],
  ];
  const customerLines = [st.customer.attention ? `Attn: ${st.customer.attention}` : null, ...(st.customer.address?.split("\n") ?? []), st.customer.email].filter(
    (v): v is string => Boolean(v && v.trim()),
  );
  if (theme.bold) {
    await bandHeader(l, st.brand, theme, "STATEMENT", null);
    infoColumns(l, { label: "ACCOUNT", lead: st.customer.name, lines: customerLines }, { label: "FROM", lead: st.brand.name, lines: brandLines(st.brand) }, summary);
  } else {
    await header(l, st.brand, theme, "STATEMENT", summary);
    l.text("ACCOUNT", MARGIN, 8.5, { font: bold, color: MUTED });
    l.y -= 14;
    l.text(st.customer.name, MARGIN, 11, { font: bold });
    l.y -= 14;
    for (const line of customerLines) {
      l.text(line, MARGIN, 9.5, { color: MUTED });
      l.y -= 12;
    }
    l.y -= 12;
  }

  head(l);
  inLines = true;
  if (st.lines.length === 0) {
    l.text("Nothing is owing. Thank you!", MARGIN + 6, 10, { color: MUTED });
    l.y -= 20;
  }
  for (const line of st.lines) {
    l.ensure(20);
    const number = line.invoiceNumber ?? "-";
    l.text(number, MARGIN + 6, 9.5, { font: bold });
    if (line.overdue) {
      // Beside the number when there's room; the red due date says it either way.
      const x = MARGIN + 6 + bold.widthOfTextAtSize(pdfSafe(number), 9.5) + 6;
      if (x + bold.widthOfTextAtSize("OVERDUE", 7) < cols.issued - 6) l.text("OVERDUE", x, 7, { font: bold, color: OVERDUE_RED });
    }
    l.text(formatCalendarDate(line.issueDate) ?? "-", cols.issued, 9, { color: MUTED });
    l.text(formatCalendarDate(line.dueDate) ?? "-", cols.due, 9, { color: line.overdue ? OVERDUE_RED : MUTED });
    l.textRight(formatMoney(line.totalCents, st.currency), cols.total, 9.5);
    l.textRight(formatMoney(line.paidCents, st.currency), cols.paid, 9.5, { color: MUTED });
    l.textRight(formatMoney(line.balanceCents, st.currency), cols.bal, 9.5, { font: bold });
    l.y -= 16;
    l.rule();
    l.y -= 10;
  }
  inLines = false;

  // Aging summary
  l.ensure(60);
  l.y -= 4;
  const buckets: Array<[string, number]> = [
    ["Current", st.aging.current],
    ["1-30 days", st.aging.d1_30],
    ["31-60 days", st.aging.d31_60],
    ["61-90 days", st.aging.d61_90],
    ["Over 90", st.aging.over90],
  ];
  const bw = CONTENT_W / buckets.length;
  buckets.forEach(([k, v], i) => {
    const x = MARGIN + i * bw;
    l.text(k, x + 4, 8.5, { color: MUTED });
    l.text(formatMoney(v, st.currency), x + 4, 10.5, { font: bold, y: l.y - 14 });
  });
  l.y -= 40;
  amountBox(l, theme, PAGE_W - MARGIN - 230, "Total amount due", PAGE_W - MARGIN - 100, formatMoney(st.totalDueCents, st.currency));

  if (st.totalDueCents > 0) {
    const p = st.payment;
    const online = p.card || p.bankDebit;
    paymentSection(l, { ...p, card: false, bankDebit: false }, { publicUrl: "", invoiceNumber: null, currency: st.currency, balanceCents: st.totalDueCents });
    if (online) {
      l.ensure(30);
      l.text("Pay online", MARGIN, 9.5, { font: bold });
      l.y -= 12;
      l.paragraph("Each invoice above has its own secure payment page - use the links in the email this statement came with.", MARGIN, 9.5, CONTENT_W, { color: MUTED });
    }
  }
  footer(l, st.footerText);
  pageFooters(pdf, font, st.brand);
  return pdf.save();
}
