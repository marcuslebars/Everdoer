# What your AI did

A card at the top of **Your AI** (`components/your-ai/AiValueCard.tsx`, per business) shows what
the AI did over the last 7, 30 or 90 days, and the work it won, from the records it left behind.
It's the "is this worth it?" answer for owners, and the number to show a prospect.

- **Work won**: approved value of quotes the AI made, approved in the period, plus the price of
  jobs it booked that aren't tied to a quote (a booked quote isn't counted twice).
- **Deposits collected**: deposits paid in the period on quotes the AI made.
- **Calls answered** (and how many after hours: before 8 am, from 6 pm, or a weekend, in the
  business's time zone), **phone time handled**, **emergencies flagged**.
- **Quotes sent** (value quoted, how many approved), **jobs booked**, **texts sent** (to how many
  customers).
- When there were any: **calls it made** (sales and quote follow-up calls: reached, booked) and
  **questions sent to you** (ask_owner, answered).
- A one-line summary: "In the last 30 days Marina answered 42 calls (18 after hours), sent 9
  quotes and booked 5 jobs, winning $5,200 of work."

## Definitions (`server/services/ai-value/report.ts`)

`fetchAiValueInputs` reads one organization + company; `computeAiValue` is pure and pinned by
`src/test/ai-value.test.ts`.

| Number | From |
|---|---|
| Calls answered | `retell_calls` inbound, started in the period, not from the owner's phone (`companies.owner_phone_e164`: their test calls) |
| Phone time | those calls' `duration_ms` |
| Emergencies | those calls with `is_urgent` |
| Texts | `message_log` outbound, `status = 'sent'`, `sent_by` in `sms_agent`, `voice_agent` |
| AI quotes | `quotes.source` in `phone`, `sms_agent`, or `auto_generated`; sent = created in the period; approved = `approved_at` in it (`approved_total_cents`, else `total_cents`); deposits = `deposit_paid_at` in it (`approved_deposit_cents`, else `deposit_cents`) |
| Jobs booked | `bookings.source` in `marina`, `sms_agent`, created in the period, not cancelled |
| Calls it made | `sales_calls` placed in the period; reached / booked from `outcome.reached`, `outcome.salesOutcome` |
| Questions sent to you | `voice_owner_questions` in the period; answered = `answered` or `expired` (answered after the caller hung up) |

Amounts are before tax. `GET /api/organizations/[orgId]/companies/[companyId]/ai-value?days=7|30|90`
(default 30) checks membership and company-in-org on the RLS client first; read-only.
