# Invoicing

Brands invoice customers and business accounts (marinas) from Everdoer, convert
quotes and bookings into invoices, and get paid by card, Apple Pay / Google Pay,
Canadian pre-authorized debit, Interac e-Transfer, cheque or cash.

## Setup (once)

1. **Apply the migration** `supabase/migrations/20261004160000_invoices.sql` in the
   Supabase SQL editor (rollback: `supabase/rollback/20261004160000_invoices.down.sql`).
2. **Stripe Connect webhook** — the existing Connect endpoint
   (`/api/webhooks/stripe/connect`, "listen to events on connected accounts") must also
   be subscribed to:
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.async_payment_failed`
   - `charge.refunded`

   (`checkout.session.completed` and `account.updated` are already subscribed.)
      - `payment_intent.payment_failed`
   - `payment_intent.canceled`

   Without the async and payment-intent events, a bank debit can stay "clearing" forever.
3. **Bank debit (PAD)** — per brand: turn on *ACSS Debit* in that brand's Stripe
   dashboard (Settings → Payment methods), then switch on "Bank debit" in
   Everdoer → Settings → Invoices.
4. **Per-brand settings** — Everdoer → Settings → Invoices: HST/GST number, business
   address, invoice prefix, default terms and tax rate, e-Transfer address, cheque payee,
   reminder days.

5. **Look** — Everdoer → Settings → Invoices → "How your quotes and invoices look": brand
   colour, accent colour and document style (see [Look](#look) below). The logo is uploaded
   under Your website.

No new environment variables. Reminders run in the existing daily
`job:quote-maintenance` cron (13:00 UTC = 9am Toronto); they now run even when
`STRIPE_QUOTES_ENABLED=0`.

## How it works

- **Invoices** (`invoices`) are per brand (company) with their own number series
  (`INV-2026-0001`, prefix configurable). Numbers are allocated on send, so drafts
  don't burn numbers.
- **Drafts can be half-finished**: no customer yet, no lines, blank descriptions, $0
  (migration `20261006120000_invoice_drafts.sql` limits the "needs a contact or account"
  check to non-drafts). `sendBlockers()` lists what's missing and `sendInvoice` refuses
  until it's empty ("Before sending: choose who it's for; give line 2 a description…").
  An issued invoice can't lose its customer or all its lines.
- **Send me a copy** (Settings → Invoices, per brand: `sendCopy`, `copyEmail` in
  `invoice_settings`): each send / resend also emails the same message + PDF to that
  address (blank = the organization owner's email), with a line on top saying how the
  customer got it. Its own email, not a BCC, so it arrives even when the customer was
  only texted. Logged as `copy_sent` / `copy_failed` on the invoice; never blocks the send.
- **Status** past `draft` is derived from payments by `refresh_invoice_balance()`
  (SQL): `sent → viewed → partially_paid → paid`, or `void`. Bank debits are
  `pending` until they clear and don't count as paid until then.
- **Quote → invoice** uses the customer's approved selection, carries a bundle saving
  as a discount line, and credits the paid deposit. Paying the invoice in full marks the
  quote `completed`. A quote or booking can only have one live (non-void) invoice.
- **Business accounts** (`customer_accounts`): a contact linked to an account bills
  the account ("Attn:" the contact), to its billing email, on its terms (e.g. Net 30).
  Statements (PDF + email) list one brand's open invoices for the account with aging.
- **Online payments** are direct charges on the brand's connected Stripe account
  (same as deposits). The invoice already itemizes HST, so Checkout does not compute
  tax again.
- **Reminders**: `invoice.overdue` fires once per invoice; reminder emails go out at
  the configured days past due (default 1, 7, 14), at most one per invoice per day.
  - **Custom wording** (`reminderSubject` / `reminderMessage` in `invoice_settings`,
    blank = built-in): `{first_name}`, `{customer_name}`, `{invoice_number}`,
    `{amount_due}`, `{due_date}`, `{days_overdue}`, `{company_name}`
    (`src/lib/reminder-template.ts`, shared with the settings preview). The summary
    table, pay button and offline payment lines are always appended. Used for overdue
    reminders only; a hand-sent reminder before the due date keeps "is due on …".
  - **Per invoice**: `invoices.reminders_paused` (staff-writable column grant) stops the
    automatic ones for that invoice (it still turns overdue). The detail API returns
    `reminders` (`reminderSchedule()`): state, next date, n of total, `canSendNow`.
  - **Send now**: `POST …/invoices/{id}/reminders/send` emails one immediately (even
    when paused). It does not advance `reminder_count`; it sets `last_reminder_at`
    (so the daily job skips that day) with a 2-minute double-click guard, and restores
    it if the email fails. Logged as `reminder_sent` with `manual: true` + the actor.
- **Opens** (migration `20261009120000_invoice_opens_reminders.sql`):
  - **Page**: every customer load of `/i/{token}` is counted by
    `record_invoice_view()` (service role; a reload within 30 min is the same open):
    `view_count`, `last_viewed_at`; the first sets `first_viewed_at` (→ status
    `viewed`) and emits `invoice.viewed` — bell + push ("payments" category) +
    automations. Logged as `viewed` with a coarse device label. Not counted: the
    brand's own signed-in members (cookie / bearer), headless browsers / bots / empty
    user agents (`invoices/opens.ts`), void invoices. The page's data comes from a JS
    API call, so link scanners that only fetch HTML don't count either.
  - **Email**: invoice and reminder emails to the customer (never the owner's copy)
    carry a 1×1 GIF on the brand's own origin,
    `/api/public/invoices/{token}/open?e=invoice|reminder-N`, recorded by
    `record_invoice_email_open()` (`email_open_count`, `first_/last_email_opened_at`,
    event `email_opened`). Never changes status, never alerts: Apple Mail Privacy
    Protection and some scanners load images on their own, and many clients block them.
  - No IP or location is stored. The privacy page lists invoice opens.
- **Automations**: new triggers `invoice.sent`, `invoice.viewed`, `invoice.paid`, `invoice.overdue`,
  `invoice.payment_failed`; templates can use `{{ invoice.number }}`,
  `{{ invoice.balance }}`, `{{ invoice.total }}`, `{{ invoice.due }}`,
  `{{ invoice.public_url }}`. Recipes: "Text me when an invoice is paid" (on),
  "Tell me when an invoice is overdue" (on), "Thank-you + review ask when paid"
  (draft — use it *or* "Review request", not both). Recipes install on new brands;
  existing brands add them from Automations → Recipes.
- **Job done → invoice** (Settings → Invoices, off by default): when a booking is
  marked completed, `invoices/auto.ts` creates a draft invoice or creates and sends
  it. A booking from a quote invoices the quote (deposit credited); a booking with no
  price stays a $0 draft and the owner gets a task — an unpriced invoice is never
  sent. A job that's already invoiced is skipped. Failures are logged, never block
  completing the job.
- Invoices and receipts are transactional messages: they're sent without marketing
  consent, but an SMS opt-out (STOP) is always honoured.

## Look

A brand's quotes and invoices are drawn from three things on the company: `brand_primary_color`,
`brand_accent_color` and `invoice_settings.documentStyle`. `lib/brand-theme.ts` turns them into
one theme (pure, no dependencies), and every customer-facing surface reads that same theme: the
quote page (`/q/{token}`), the invoice page (`/i/{token}`), the invoice and statement PDFs, and
the quote and invoice emails. No migration: the style is a key in the existing jsonb, and a
brand that has never set it is `classic`.

- **classic** (default): a white document with a thin rule in the brand colour and the logo on
  white. What every brand had before styles existed.
- **bold**: the logo sits on a band of the brand colour, the accent colour draws the rule under
  it, and the amount to pay sits on a card in the brand colour with the accent on the amount and
  the pay button. For brands whose logo is white or light, which disappears on a classic
  document. The body stays white, so it still prints.

Rules the theme holds for any colours a brand picks (`src/test/brand-theme.test.ts`):

- Text on a brand-coloured fill is white or near-black, whichever reads better. A cyan button
  gets dark text, never white.
- The brand colour is used as text or a link on white only when it can be read there; otherwise
  near-black.
- In the bold style the accent is used on the band only if it stands out from it (3:1). If it
  doesn't, white or near-black is used instead, and Settings says so.

`documentStyle` lives in `invoice_settings` but styles the brand's quotes too; the quote services
read it from there (`quotes/public-service.ts`, `quotes/notify.ts`).

Both styles also get:

- A **From** block (business name, address, phone, email, HST/GST number) beside **Bill to** on
  the invoice page and, in the bold style, the PDF. The quote page shows **Prepared for** (the
  customer's name only) beside it.
- The amount and the buttons that pay it in one card: balance + pay on the invoice, deposit +
  approve on the quote. Offline methods follow under "Other ways to pay".
- PDF page footers: the brand's name, phone and site on every page, and "Page 2 of 4" when
  there is more than one. Column headings repeat only on pages the line items run onto.
- Quote lines don't repeat their own name in the description, and show quantity × rate when
  that explains the amount.

## Autosave

Nothing typed into the invoice editor (`components/invoices/InvoiceEditorDialog.tsx`) is lost to a stray key, a click outside the dialog, the back button, a refresh or a dropped connection.

- **Drafts save themselves.** About 1.5 s after the last change, the draft is saved to the server (`PATCH /invoices/{id}`). It's also saved when the tab goes to the background and when the dialog closes, however it closes: Escape, a click outside, Close, or the browser back button.
  - A **new** invoice becomes a draft (`POST /invoices`) as soon as it has something in it: a title, a customer, a line, a note… An empty "New invoice" that's closed leaves nothing behind.
  - The status under the title shows "Saving draft…", "Draft saved 2:41 PM", "Not saved yet: …" (the form or the server refused it, e.g. a quantity that can't be read; no retry until the next change), or "Couldn't reach the server — kept on this device, retrying…" (retried after 3 s, 10 s, 30 s, then every 60 s).
  - "Save draft" and "Save & send" wait for a running autosave, then save to the same draft, so autosave never creates a second invoice.
- **Sent invoices are never autosaved.** Saving one changes the customer's copy and pay link, so that stays an explicit "Save changes". Unsaved edits to a sent invoice are kept on this device, the status says so, and closing the tab asks first.
- **A copy on this device.** Every invoice being edited, sent ones included, is copied to this browser's localStorage as you type (`lib/invoice-draft-backup.ts`, key `everdoer_invoice_draft:{org}:{invoice id | new}`).
  - When the server has the same thing, the copy is dropped.
  - If the server never got it (offline, a refused save, unsaved edits to a sent invoice), reopening the invoice, or "New invoice" for an unsaved new one, shows "Unsaved changes from … were found on this device" with **Restore** / **Discard**.
  - A copy older than the server's version, or older than 14 days, is ignored.
  - Signing out clears every copy (`storage-keys.ts`), since they hold customer details.
- **Activity stays readable.** Autosaving writes one "edited" entry per editing session (the same person within 15 minutes, `DRAFT_EDIT_COALESCE_MS`), not one per save. Every edit to a sent invoice is still recorded.

The autosave engine is generic (`lib/autosave.ts`, `components/invoices/useAutosave.ts`), so other editors can use it.

## Known limits

- One tax rate per invoice (no per-line tax / tax-exempt lines).
- Partial refunds are logged on the invoice timeline but don't change the balance;
  a full refund reopens it.
- Credit notes aren't a separate document; void and reissue instead.
