# Outreach (pilot)

Outreach is an AI staff role (role key `prospector`) that emails business prospects for a company,
only in batches the owner approves by text, and only at addresses the business publishes on its own
website. Interested replies come back to the owner as leads. It is a **pilot**: offered to a short
list of companies, off for each of them until the owner switches it on, and invisible to everyone
else.

The plan is six tasks, one PR each. **Only Task 30 has shipped**: the role is registered, the
switch and the tables exist, and nothing is fetched, drafted or sent yet.

| Task | Branch | Ships | Status |
| --- | --- | --- | --- |
| 30 | `feat/outreach-foundation` | Role, settings switch, tables, pilot gate ([task file](tasks/TASK_30_OUTREACH_FOUNDATION.md)) | This PR |
| 31 | `feat/outreach-prospects` | List import, proof that an address is published, send rules | Not started |
| 32 | `feat/outreach-approval` | Drafts and the owner's Y by text | Not started |
| 33 | `feat/outreach-sending` | The cold-email vendor adapter and the sender sweep | Not started |
| 34 | `feat/outreach-replies` | The vendor webhook, reply sorting, leads to the owner | Not started |
| 35 | `feat/outreach-scorecard` | Pilot numbers and stop rules | Not started |

## Who it is on for

Outreach is active for a company only when all three hold (`prospectorActiveFor`,
`staff/prospector/settings.ts`):

1. **The pilot allowlist.** The company id is in `OUTREACH_PILOT_COMPANY_IDS` (comma-separated
   uuids). Unset or empty means off for every company. `*` is not accepted. A company that is not
   listed sees no Outreach section in Settings at all, and costs no database query on the owner
   and SMS agent paths.
2. **An active company.** Its stage is not `archived`, `paused` or `cancelled`.
3. **Its own switch.** Settings → AI front desk → Outreach, saved as `ai_settings.outreach.enabled = true`.
   Owners and admins change it; members see it disabled.

Unlike every other role, Outreach has **no default-on path**. It is not in `StaffFeature` /
`STAFF_DEFAULT_TIER` and never asks `staffDefaultOn`, which returns true for every feature of a
done-for-you org while tier gating is off. Cold email must never switch itself on.

The vendor key and a send kill switch will gate **sending** (Task 33), so Tasks 31 and 32 run
with no vendor account.

## Data model

Migration `supabase/migrations/20261211110000_staff_prospector.sql` (rollback in
`supabase/rollback/`). All five tables have RLS on and no client writes; the four data tables are
**owner/admin-read** (`is_organization_admin`), because they hold other businesses' addresses and
business mail. The claims are service-role only. SQL checks: `scripts/sql-tests/zz_prospector.test.sql`.

| Table | Holds | Rules the database enforces | Filled by |
| --- | --- | --- | --- |
| `outreach_campaigns` | Audience, offer, relevance note, sender name, the vendor and its campaign id, pause and hold state | One open (`active` or `paused`) campaign per company; one row per vendor campaign id | Tasks 31, 33, 35 |
| `outreach_prospects` | One business: where it came from, site, address, proof of publication, status, reply class, lead verdict | One per company per address and per site; lower-case address; **no status past `skipped` without an address and its proof** | Tasks 31 to 34 |
| `outreach_messages` | Every drafted, sent and received email | One outbound row per prospect and step, **three steps at most**; one inbound row per vendor event | Tasks 32 to 34 |
| `outreach_suppressions` | Addresses and domains a company must never email again, with the reason | One per company, kind and value; lower-case; outlives its prospect and campaign | Task 34 writes, Tasks 31 and 33 read |
| `outreach_sweep_claims` | Once-per-slot claims for the role's sweeps | Service role only | Tasks 31, 33 |

Prospects are **not contacts**. Nothing in this role touches `contacts` until a prospect replies
with interest and lead intake files them (Task 34).

## Rules

| Rule | Where it is enforced | Source |
| --- | --- | --- |
| The owner's Y on every batch; no setting sends without it | Tasks 32, 33 | — |
| Published addresses only: an address printed on the prospect's own website, with no statement that they do not want unsolicited commercial email, about something relevant to their role in the business. The proof is kept: URL, date, address, excerpt | Schema today (`outreach_prospects_proof_before_send`); Task 31 collects it | [CRTC, guidance on implied consent](https://crtc.gc.ca/eng/com500/guide.htm) |
| One standard for Canada and the US; other countries are refused during the pilot | Task 31 | [CRTC, CASL questions and answers](https://crtc.gc.ca/eng/com500/faq500.htm) |
| Every email says who sent it, that it is an advertisement, and how to stop: the sender's name, the business, its mailing address, a phone or website, a plain unsubscribe line | Task 32 | [CRTC, CASL questions and answers](https://crtc.gc.ca/eng/com500/faq500.htm); [FTC, CAN-SPAM compliance guide](https://www.ftc.gov/business-guidance/resources/CAN-SPAM-act-compliance-guide-business) |
| A stop request is permanent: honoured when it is read, here and at the vendor, and never expired | Schema today (`outreach_suppressions`); Task 34 | — (stricter than both regimes' deadline) |
| Real identity: the owner's real name and business; no fake reply threads, no claim of earlier contact | Task 32 | [FTC, CAN-SPAM compliance guide](https://www.ftc.gov/business-guidance/resources/CAN-SPAM-act-compliance-guide-business) |
| Small and slow: first batch 25; 30, then 150, then 300 emails a day per company; three emails per prospect at most; Monday to Friday, 9am to 4pm | Schema today (three steps); Task 33 | — |
| Never through Resend | Test today (`staff-prospector.test.ts`); Task 33 | [Resend acceptable use policy](https://resend.com/legal/acceptable-use) |
| No AI calls to prospects | — (nothing places one) | [sales-calls.md](sales-calls.md) |
| Prospects are not contacts until they reply with interest | Task 34 | [messaging-compliance.md](messaging-compliance.md) |

These are engineering rules, not legal advice. Counsel reviews the footer wording, the
proof-of-publication approach and the collection of addresses by a crawler before the first batch
to real prospects.

## Settings and route

- `GET | PATCH /api/organizations/{org}/companies/{company}/ai-settings/outreach`
  (`staff/prospector/view.ts`). Any member reads; owners and admins change. A company off the
  allowlist reads `available: false` and its PATCH is refused (403) before any write. The body is
  strict: `{ enabled: boolean }`. Only `companies.ai_settings.outreach` is written.
- `src/components/settings/staff/OutreachSettingsSection.tsx`: renders nothing until the view has
  loaded and `available` is true.

## Env

| Variable | Services | Meaning |
| --- | --- | --- |
| `OUTREACH_PILOT_COMPANY_IDS` | web + worker | Company ids the pilot is on for, comma-separated. Unset or empty = off for every company |

Later tasks add the vendor key, the webhook secret, the drafting model, the send kill switch and
the cost rate, each with the code that reads it.

## Tests

- `src/test/staff-prospector.test.ts`: settings read and merge, the allowlist, `prospectorActiveFor`
  (each gate, no query off the list, never throws), the registry entry, the Resend guard.
- `src/test/outreach-route.test.ts`: GET and PATCH, roles, the allowlist, strict body, another
  org's company.
- `src/test/outreach-settings-section.test.tsx`: hidden off the list, while loading and on error;
  the switch for a pilot company.
- `scripts/sql-tests/zz_prospector.test.sql`: privileges, RLS and every constraint above.
