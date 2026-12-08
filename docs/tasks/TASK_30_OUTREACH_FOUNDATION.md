# Task 30 — Outreach pilot, PR 1 of 6: the foundation (role, tables, pilot gate)

> **How to use this file.** Commit as `docs/tasks/TASK_30_OUTREACH_FOUNDATION.md`. In Claude Code:
> `Read docs/NEXT_LEVEL_PLAN.md (Working Protocol only) and docs/tasks/TASK_30_OUTREACH_FOUNDATION.md. Execute Task 30 only. Follow the Working Protocol exactly.`
> One task = one reviewable PR, on branch `feat/outreach-foundation`. Paths and symbols below are
> from `main` at `c9459b4` (PR #322) — `grep` for the symbol, never trust a path or a line number.
> Task 28 is reserved (`TASK_27`, tools on briefed calls) and Task 29 is the live demo, so the
> Outreach pilot is Tasks 30 to 35, one per PR.
> These steps were built once to check them (on `2fa63bd`, then again on `c9459b4`): both
> typechecks, lint and the full test suite passed. Docs, env and regenerated types were not part of that run.

## What this builds

**Outreach** is a new AI staff role, in pilot. When all six tasks are in, an owner gets a text like
*"#12 Outreach to 25 property managers near Barrie. First one: 'Hi Dana, …' All 25: (link). Sends
Monday to Friday, 9am to 4pm, up to 30 a day. Reply Y 12 to approve, N 12 to skip."* They reply
`Y 12`; the emails go out from mailboxes used by their business only; a prospect who writes back
with interest is filed as a lead, and the owner is texted *"Outreach reply from Dana Jones,
Georgian Property Management: 'Yes, send me a quote for our buildings.' … Real lead? Reply Y 14 or
N 14."* Nothing is emailed without the owner's Y, and only to an address the business publishes on
its own website.

**This task ships none of that behaviour.** It lands what every later task stands on: the role
registered in the staff registry, its settings switch, the pilot allowlist, the five tables, and
the docs. After it merges, no existing company sees or runs anything new.

Nothing new is invented here: the role module (`staff/fleet`), the settings write
(`updateAiSettings`), the route guard, the settings card and the migration style
(`20261014100000_staff_email_clerk.sql`) all exist. This task adds one role folder, one route, one
settings section, one migration and one env var.

The six tasks, for context only (**build none of 31 to 35 now**):

| Task | Branch | Ships |
| --- | --- | --- |
| **30 (this file)** | `feat/outreach-foundation` | Role, settings, tables, pilot gate |
| 31 | `feat/outreach-prospects` | List import, proof that an address is published, send rules |
| 32 | `feat/outreach-approval` | Drafts and the owner's Y by text |
| 33 | `feat/outreach-sending` | The cold-email vendor adapter and the sender sweep |
| 34 | `feat/outreach-replies` | The vendor webhook, reply sorting, leads to the owner |
| 35 | `feat/outreach-scorecard` | Pilot numbers and stop rules |

## Decisions already made (do not re-litigate; note disagreement in the PR, then follow them)

1. **Names.** Role key `prospector`; owner-facing name **Outreach**; settings key
   `companies.ai_settings.outreach`; tables `outreach_*`; route `…/ai-settings/outreach`. This is
   the Marketer's split (role `marketer`, key `marketing`, tables `marketing_*`).
2. **Off for every company, with no default-on path.** The switch is on only when the company has
   saved `enabled: true`. The role is **not** added to `StaffFeature` / `STAFF_DEFAULT_TIER`, and
   its reader never calls `staffDefaultOn`: with tier gating off (the default) or a grandfathered
   org, `staffDefaultOn` returns `true` for every feature of a done-for-you org, opt-in ones
   included (`staff/tiers.ts`, `src/test/staff-tiers.test.ts`). Cold email must never switch itself
   on. This is a deliberate exception to "a new role adds its feature to `StaffFeature`"
   (`docs/ai-staff.md` → "Tiers"); step 6 records it there.
3. **The pilot allowlist is the availability gate.** `OUTREACH_PILOT_COMPANY_IDS` is a
   comma-separated list of company ids. Unset or empty = off for everyone. `*` is **not** accepted
   (unlike `OWNER_LINE_ORG_IDS`): a pilot is an explicit list. No plan or tier gating.
4. **Active = three things.** The company is on the allowlist, it is an active company (stage not
   `archived` / `paused` / `cancelled`, as the other roles test it), and its own switch is on.
   The vendor key is not one of them: Tasks 31 and 32 must run with no vendor account. The key and
   a send kill switch gate **sending**, in Task 33.
5. **Invisible off the allowlist.** A company that is not listed sees no Outreach section in
   Settings: no card, no loading state, no error. "Nothing changes for existing tenants" is an
   acceptance criterion, not a hope.
6. **All five tables land now, and this task writes no row.** Tasks 31 to 35 are written against
   the columns in Appendix A, so do not rename, drop or "tidy" any of them. A later task that needs
   another column adds it in its own additive migration.
7. **Typed from the start.** Regenerate `database.types.ts` and use `Tables<"…">` when a later task
   queries these tables. No `db-types.ts`, no `Db = any` (the October roles have one; this role
   does not get one).
8. **Owners and admins read; only the server writes.** Prospects are other businesses' addresses,
   and drafts and replies are business mail: the four data tables are owner/admin-read
   (`is_organization_admin`), like the Email inbox's. The sweep claims are service-role only.
9. **Prospects are not contacts.** Nothing in this role touches `contacts` until a prospect
   replies with interest and lead intake files them (Task 34).
10. **Env arrives with the code that reads it** (Working Protocol rule 8). This task adds
    `OUTREACH_PILOT_COMPANY_IDS` only. The vendor key, the webhook secret, the model, the send
    kill switch and the cost rate come with Tasks 32 to 35.
11. **Never Resend.** Cold email will go through a cold-email vendor in Task 33, because Resend's
    acceptable use policy bans cold outreach. Nothing sends in this task, but the guard test goes
    in now (Tests).

## Goal

The `prospector` role exists in the registry and the database is ready for the pilot, while every
company that is not on the pilot allowlist sees and runs exactly what it did before. A listed
company's owner or admin can switch Outreach on in Settings, and that switch does nothing yet.

## Prerequisites (verify in the repo; stop and report if any is missing)

- `src/server/services/staff/types.ts` — `StaffRole`, `StaffRoleModule`, `emptyRole`.
- `src/server/services/staff/registry.ts` — `staffRoles`, `activeRolesFor`, `registryProblems`.
- `src/server/services/staff/tiers.ts` — `StaffFeature`, `STAFF_DEFAULT_TIER`, `staffDefaultOn`
  (read it; this task does not use or change it).
- `src/server/services/staff/fleet/{index,settings,view}.ts` — the newest role and the shape to
  mirror: `fleetRole`, `readFleetSettings`, `mergeFleetSettings`, `loadFleetCompany`,
  `fleetActiveFor`, `getFleetView`, `updateFleetSettings`.
- `src/server/services/staff/service-plans/{settings,view}.ts` — the `available` precedent (a role
  that is not offered to some companies).
- `src/server/services/front-desk/ai-settings-write.ts` — `updateAiSettings`.
- `src/server/services/front-desk/contracts.ts` — `AdminClient`.
- `src/server/services/call-reviews/review.ts` — typed queries with `Tables<"…">` on the admin
  client, no `Db = any`.
- `src/server/services/voice/owner-line.ts` — `getOwnerLineConfig` (how a comma-separated id list
  is read from env, per call).
- `src/app/api/organizations/[organizationId]/companies/[companyId]/ai-settings/marketing/route.ts`
  — the route shape (`guard`, `canManage`, strict zod PATCH).
- `src/app/api/organizations/[organizationId]/companies/[companyId]/call-reviews/route.ts` — the
  `SANCTIONED EXCEPTION` header a new service-role route carries.
- `eslint/service-role-allowlist.mjs` and `src/test/service-role-allowlist.test.ts`.
- `src/components/settings/ai-front-desk-sections.tsx` — `AI_FRONT_DESK_SECTIONS`.
- `src/components/settings/AiFrontDeskSettings.tsx` — `AiFrontDeskSectionCard`,
  `AiFrontDeskSectionProps`.
- `src/components/settings/staff/ProfitAdvisorSettingsSection.tsx` — the query, mutation and
  on/off switch to mirror; `ServicePlansSettingsSection.tsx` — `if (!data.available) return null`.
- `supabase/migrations/20261014100000_staff_email_clerk.sql` and
  `scripts/sql-tests/zz_email_clerk.test.sql` — owner/admin-read tables and their privilege test.
- `scripts/sql-tests/run.sh` and `scripts/sql-tests/README.md`.
- Tests to mirror: `src/test/staff-fleet.test.ts`, `profit-advisor-route.test.ts`,
  `profit-advisor-settings-section.test.tsx`. Tests that must stay green untouched:
  `staff-registry.test.ts`, `staff-import-order.test.ts`, `staff-tiers.test.ts`,
  `staff-fleet.test.ts`, `service-role-allowlist.test.ts`.

## Read first

`README.md`; `docs/EVERDOER_RUNBOOK.md` ("Generating database types", "Service-role (sanctioned)
surfaces", the env table); `docs/ai-staff.md` (the intro, "Tiers", "Marketer", "Email inbox",
"Fleet & equipment"); `docs/messaging-compliance.md`; `scripts/sql-tests/README.md`; then every
file in Prerequisites.

**Three things the checks will catch if you miss them:**

- `src/test/staff-import-order.test.ts` loads every `.ts` under `services/staff/` and every
  `ai-settings/**/route.ts` first in a fresh module graph. No file of this role may statically
  reach `staff/registry.ts`.
- `npm run lint` fails when a file that is not in `eslint/service-role-allowlist.mjs` imports
  `createSupabaseAdminClient`. The new route is the only file here that imports it; the role's
  own files take `admin` as an argument (`import type` only).
- `src/test/staff-fleet.test.ts` expects `fleetRole` to be the last entry of `staffRoles()`
  (step 2).

## Do

### 1. Migration `supabase/migrations/20261211110000_staff_prospector.sql` (+ rollback, SQL test, types)

`20261211110000` is the next free stamp after the newest file on `main`
(`20261211100000_demo_builds.sql`, which merged while this task was in review; the files were first
written as `20261211100000_staff_prospector`). If `main` has a newer migration when you start, take
the next free stamp after it for both files and use that name everywhere below.

**Copy the SQL in Appendix A exactly.** It was applied to a throwaway Postgres 16 on top of all
123 migrations at `c9459b4`, it is re-runnable, its rollback was run, and the whole
`scripts/sql-tests/run.sh` suite passed with it. What it creates:

| Table | Holds | Rules the database enforces | Filled by |
| --- | --- | --- | --- |
| `outreach_campaigns` | Audience, offer, relevance note, sender name, the vendor and its campaign id, pause and hold state | One open (`active` or `paused`) campaign per company; one row per vendor campaign id | Tasks 31, 33, 35 |
| `outreach_prospects` | One business: where it came from, site, address, proof of publication, status, reply class, lead verdict | One per company per address and per site; lower-case address; **no status past `skipped` without an address and its proof** | Tasks 31 to 34 |
| `outreach_messages` | Every drafted, sent and received email | One outbound row per prospect and step, **three steps at most**; one inbound row per vendor event | Tasks 32 to 34 |
| `outreach_suppressions` | Addresses and domains a company must never email again, with the reason | One per company, kind and value; lower-case; outlives its prospect and campaign | Task 34 writes, Tasks 31 and 33 read |
| `outreach_sweep_claims` | Once-per-slot claims for the role's sweeps | Service role only | Tasks 31, 33 |

- Rollback `supabase/rollback/20261211110000_staff_prospector.down.sql` (Appendix A, end).
- **SQL privilege test** `scripts/sql-tests/zz_prospector.test.sql`, in the shape of
  `zz_email_clerk.test.sql` (two orgs; a member and an admin in the first, an admin in the
  second). Assert, each with an `ok` notice:
  - all five tables: RLS on; `anon` and `authenticated` have no insert / update / delete; `anon`
    reads nothing; `authenticated` cannot select `outreach_sweep_claims`; the four data tables
    have a `SELECT` policy on `is_organization_admin` and no write policy; the claims have no
    policy at all;
  - a member reads none of the four tables; an admin reads only their own org's rows; an admin
    still cannot insert a campaign, update a prospect or delete a suppression;
  - one open campaign per company, and a `stopped` one does not block a new one; one row per
    vendor campaign id; a vendor campaign id with no vendor is refused; a campaign under another
    org's company is refused (composite key);
  - a prospect under another company's campaign is refused; one prospect per company per
    address, and per site; an upper-case address is refused; a country that is not two capital
    letters is refused; a prospect with no address cannot be set to `approved`; an address
    without proof cannot be set to `ready`; it can be set to `skipped`; an unknown status and an
    unknown lead verdict are refused;
  - step 1 twice for one prospect is refused; step 4 is refused; an outbound row with no step is
    refused; an inbound row that is not `received` is refused; the same vendor event twice is
    refused; a message under another company's prospect is refused;
  - one suppression per company per address; an upper-case value and an unknown reason are
    refused; the same address may be suppressed for a second company; one claim per company,
    task and slot;
  - deleting a campaign takes its prospects and messages and leaves the suppression (with
    `prospect_id` null); deleting an org takes all of its rows.
- Add the test's row to the table in `scripts/sql-tests/README.md`.
- **Types.** Regenerate `src/server/db/database.types.ts` as the runbook describes ("Generating
  database types": remote, local, or the throwaway-Postgres route) and commit it. Do not
  hand-edit it.

### 2. The role — `src/server/services/staff/prospector/index.ts`, `staff/types.ts`, `staff/registry.ts`

- `staff/types.ts`: add `"prospector"` to the `StaffRole` union.
- `staff/prospector/index.ts`, with a header comment in the style of `fleet/index.ts` (what the
  role will do, that it is a pilot, and that this file registers it with nothing attached yet):

  ```ts
  import { emptyRole, type StaffRoleModule } from "@/server/services/staff/types";
  import { prospectorActiveFor } from "./settings";

  export const prospectorRole: StaffRoleModule = { ...emptyRole("prospector"), activeFor: prospectorActiveFor };
  ```

- `staff/registry.ts`: import `prospectorRole` and insert it **just before `fleetRole`** in
  `staffRoles()`. Fleet stays last: `src/test/staff-fleet.test.ts` asserts
  `staffRoles().at(-1)` is `fleetRole`, because Fleet's owner-photo handler is asked last. The
  prospector has no `ownerMedia`, so its position affects nothing else.
- No approval kind, agent tool, owner tool, prompt note, sweep or `ownerMedia` handler in this
  task. Do not touch `staff/tiers.ts`.

### 3. Settings and the pilot gate — `src/server/services/staff/prospector/settings.ts` (the one reader)

```ts
export const SETTINGS_KEY = "outreach";

export interface OutreachSettings { enabled: boolean }
export interface OutreachSettingsPatch { enabled?: boolean }

/** companies.ai_settings (any shape) → the Outreach section. On ONLY when stored as `true`. PURE. */
export function readOutreachSettings(aiSettings: unknown): OutreachSettings;
/** The whole ai_settings with ONLY `outreach` changed (for updateAiSettings). PURE. */
export function mergeOutreachSettings(aiSettings: unknown, patch: OutreachSettingsPatch): Record<string, unknown>;

/** The pilot allowlist (OUTREACH_PILOT_COMPANY_IDS), read per call. PURE apart from the env read. */
export function pilotCompanyIds(env?: Record<string, string | undefined>): Set<string>;
export function isPilotCompany(companyId: string, env?: Record<string, string | undefined>): boolean;

export interface OutreachCompany {
  organizationId: string;
  companyId: string;
  name: string;
  /** Stage not archived / paused / cancelled. */
  active: boolean;
  /** On the pilot allowlist. */
  pilot: boolean;
  settings: OutreachSettings;
}
/** One company (service role), pinned by org + id. Null → no such company in that org. */
export async function loadOutreachCompany(admin: AdminClient, scope: { organizationId: string; companyId: string }): Promise<OutreachCompany | null>;
/** Is Outreach on for this company? pilot AND active AND settings.enabled. Never throws. */
export async function prospectorActiveFor(admin: AdminClient, scope: { organizationId: string; companyId: string }): Promise<boolean>;
```

- `readOutreachSettings` takes **no** `StaffOrg`: `enabled` is `section.enabled === true` and
  nothing else. A string, a number, a missing key and a non-object section are all off.
- `pilotCompanyIds`: split on commas, trim, lower-case, keep only strings that are uuids. `*`,
  blanks and anything else are dropped (fail closed). Read the env on every call, as
  `staffTierGatingOn` does, so tests and ops can flip it. `isPilotCompany` lower-cases its
  argument.
- `prospectorActiveFor` checks the allowlist **first** and returns `false` without a query when
  the company is not listed. `activeRolesFor` runs for every company on every owner text and SMS
  turn, so a company off the list must cost nothing. A failed read is `false`, never a throw.
- `loadOutreachCompany` selects from `companies` with the typed admin client, pinned by
  `organization_id` and `id`; `name` is `brand_from_name`, else `name`, as `fleet/settings.ts`
  builds it; `active` uses the same stage test as the other roles.
- Do not import `staff/tiers.ts`, `staff/registry.ts` or anything under `src/server/outbound/`.

### 4. View and route — `staff/prospector/view.ts`, `ai-settings/outreach/route.ts`

`view.ts`:

```ts
export interface OutreachView {
  companyId: string;
  /** The company is on the pilot allowlist. False → the app shows nothing. */
  available: boolean;
  settings: OutreachSettings;
}
type Scope = { organizationId: string; companyId: string };
export async function getOutreachView(admin: AdminClient, scope: Scope): Promise<OutreachView | null>;
export async function updateOutreachSettings(admin: AdminClient, scope: Scope, patch: OutreachSettingsPatch): Promise<OutreachView | null>;
```

- `getOutreachView`: null when the company is not in the org. For a company off the list return
  `available: false` and `settings: { enabled: false }` whatever is stored.
- `updateOutreachSettings`: `updateAiSettings(admin, scope, (current) => mergeOutreachSettings(current, patch))`,
  then the fresh view. Only `ai_settings.outreach` changes.

Route `src/app/api/organizations/[organizationId]/companies/[companyId]/ai-settings/outreach/route.ts`,
the shape of the marketing route:

- `guard(context, manage)`: `requireOrganizationContext` and `assertCompanyInOrganization` on the
  caller's RLS client **first**; `manage` requires owner or admin
  (`AuthorizationError("Only owners and admins can change Outreach.")`).
- `GET`: any member. `{ data: { ...view, canManage } }`. 404 when the view is null.
- `PATCH`: owners and admins. Body `z.object({ enabled: z.boolean() }).strict()`. When
  `isPilotCompany(companyId)` is false, throw
  `AuthorizationError("Outreach isn't available for this business.")` **before** any write.
- Header comment: the `SANCTIONED EXCEPTION (service role)` block, as in the call-reviews route
  (membership and company-in-org on the RLS client first; then only this org's company row is
  read and only `ai_settings.outreach` is written).
- Add the route to `eslint/service-role-allowlist.mjs` with a one-line comment above it, as the
  recent entries have.

### 5. Settings section — `src/components/settings/staff/OutreachSettingsSection.tsx`

- Own query and mutation (`@tanstack/react-query`, `apiFetch`), query key
  `["outreach-settings", orgId, companyId]`, as `ProfitAdvisorSettingsSection.tsx`.
- **Render `null` until the view has loaded and `available` is true.** That covers loading, a
  failed request and a company off the list. No loading card: a card that appears and vanishes
  would be a change for every tenant.
- When available, an `AiFrontDeskSectionCard`:
  - icon `Send` (lucide-react); title `Outreach`;
  - description: `Emails businesses that publish an address on their own site, a few at a time, and only the batches you approve by text. Interested replies come to you as leads.`
  - `aside`: the on/off checkbox, `aria-label="Outreach on"`, disabled unless `canManage` and
    while saving; the label reads `On` / `Off`;
  - body, one line: `Pilot. Nothing is emailed until you approve a batch by text.`
- Saving PATCHes `{ enabled }`, puts the returned view in the query cache and toasts `Saved`;
  an error toasts its message.
- Register it as the **last** entry of `AI_FRONT_DESK_SECTIONS`
  (`ai-front-desk-sections.tsx`): `{ id: "outreach", render: (props) => <OutreachSettingsSection {...props} /> }`.

### 6. Env and docs

- `.env.example`, after the "AI staff by plan" block, in the file's comment style:

  ```
  # Outreach pilot (docs/outreach.md): cold email to business prospects, sent only on the owner's
  # Y. [web] + [worker]. Company ids the pilot is on for, comma-separated. Unset or empty = off
  # for every company ("*" is not accepted). A listed company still needs its own switch in
  # Settings → AI front desk → Outreach.
  OUTREACH_PILOT_COMPANY_IDS=
  ```

- `docs/EVERDOER_RUNBOOK.md`: one row in the env table (`OUTREACH_PILOT_COMPANY_IDS`, optional,
  web + worker, link to `docs/outreach.md`), and one bullet under "Service-role (sanctioned)
  surfaces" for the new route (who may read, who may change, what it writes).
- **`docs/outreach.md` (new).** Sections: what Outreach is and that it is a pilot; who it is on
  for (the three gates); what is built so far and the task list above; the data model (the table
  in step 1); the rules below; env; tests. Write the rules as they are here. Do not add legal
  conclusions of your own, and end the section with: *"These are engineering rules, not legal
  advice. Counsel reviews the footer wording, the proof-of-publication approach and the collection
  of addresses by a crawler before the first batch to real prospects."*

  | Rule | Where it is enforced | Source |
  | --- | --- | --- |
  | The owner's Y on every batch; no setting sends without it | Tasks 32, 33 | — |
  | Published addresses only: an address printed on the prospect's own website, with no statement that they do not want unsolicited commercial email, about something relevant to their role in the business. The proof is kept: URL, date, address, excerpt | Schema today (`outreach_prospects_proof_before_send`); Task 31 collects it | CRTC, guidance on implied consent |
  | One standard for Canada and the US; other countries are refused during the pilot | Task 31 | CRTC, CASL questions and answers |
  | Every email says who sent it, that it is an advertisement, and how to stop: the sender's name, the business, its mailing address, a phone or website, a plain unsubscribe line | Task 32 | CRTC, CASL questions and answers; FTC, CAN-SPAM compliance guide |
  | A stop request is permanent: honoured when it is read, here and at the vendor, and never expired | Schema today (`outreach_suppressions`); Task 34 | — (stricter than both regimes' deadline) |
  | Real identity: the owner's real name and business; no fake reply threads, no claim of earlier contact | Task 32 | FTC, CAN-SPAM compliance guide |
  | Small and slow: first batch 25; 30, then 150, then 300 emails a day per company; three emails per prospect at most; Monday to Friday, 9am to 4pm | Schema today (three steps); Task 33 | — |
  | Never through Resend | Test today; Task 33 | Resend acceptable use policy |
  | No AI calls to prospects | — (nothing places one) | `docs/sales-calls.md` |
  | Prospects are not contacts until they reply with interest | Task 34 | `docs/messaging-compliance.md` |

  Sources to link, as given: `https://crtc.gc.ca/eng/com500/guide.htm`,
  `https://crtc.gc.ca/eng/com500/faq500.htm`,
  `https://www.ftc.gov/business-guidance/resources/CAN-SPAM-act-compliance-guide-business`,
  `https://resend.com/legal/acceptable-use`.

- `docs/ai-staff.md`: a short `## Outreach` section (What the owner sees: nothing yet, and only
  listed companies get the Settings card; Settings; Schema; Env; Shared files edited; Tests; Not
  yet → the task list), linking to `docs/outreach.md`. In "Tiers", amend the sentence that says a
  new role adds its feature to `StaffFeature`: Outreach is the exception, it is not in the table
  and never defaults on (decision 2).
- `docs/messaging-compliance.md`: a section "Cold email to business prospects (Outreach)": the
  consent model above (`contacts`, `checkConsent`) is about customers who contacted the business;
  Outreach prospects are not contacts and are covered by `docs/outreach.md`; a prospect who
  replies with interest becomes a contact through lead intake with `implied_inquiry`, like any
  lead.

## Tests (Vitest, `src/test/`)

- `staff-prospector.test.ts`
  - `readOutreachSettings`: off for `{}`, `null`, a non-object section, `enabled: "true"`,
    `enabled: 1`; on only for `enabled: true`. `STAFF_DEFAULT_TIER` has no `prospector` key (so
    nobody "fixes" decision 2 later without a failing test).
  - `mergeOutreachSettings`: only `outreach` changes; every other section is kept as it was.
  - `pilotCompanyIds`: unset and empty → empty; trims and lower-cases; drops `*` and non-uuids;
    reads the env on each call (stub it twice).
  - `prospectorActiveFor` (fake DB): true only when listed, stored on and active; false with each
    gate missing (not listed; switch absent; switch `false`; stage `paused`, `archived`,
    `cancelled`; a company of another org); false and **no query** when the company is not listed
    (`db.queries` of `createFakeDb` stays empty); false when the read fails (`db.failNext`).
  - Registry: `staffRoles()` has `prospector` once, just before `fleet`, which is still last; it
    contributes no approval kind, agent tool, owner tool, prompt note, sweep or `ownerMedia`;
    `registryProblems(…)` is still `[]`.
  - Resend guard: no file under `src/server/services/staff/prospector/` imports
    `@/server/outbound/email` (scan the files, as `service-role-allowlist.test.ts` scans imports).
- `outreach-route.test.ts` (mirror `profit-advisor-route.test.ts`)
  - GET, company not listed: 200, `available: false`, `settings.enabled: false`, even when
    `ai_settings.outreach.enabled` is stored `true`.
  - GET, listed: `available: true`; `canManage` true for owner and admin, false for a member.
  - PATCH: member → 403; admin of a company not listed → 403 and `ai_settings` unchanged; `{}`,
    `{ enabled: "yes" }` and `{ enabled: true, sneaky: 1 }` → 400; owner of a listed company
    `{ enabled: true }` → 200 and `ai_settings` is the old object plus
    `outreach: { enabled: true }`; then `{ enabled: false }`.
  - Another org's company → refused.
- `outreach-settings-section.test.tsx` (mirror `profit-advisor-settings-section.test.tsx`)
  - `available: false` → the container is empty; also while the request is pending and when it
    rejects.
  - `available: true` → the title, the pilot line and the switch state; clicking the switch
    PATCHes `{ enabled: true }` to its own route; with `canManage={false}` the switch is disabled.
- `scripts/sql-tests/zz_prospector.test.sql` — step 1.
- Untouched and green: `staff-registry.test.ts`, `staff-import-order.test.ts` (it finds the new
  files by itself), `staff-tiers.test.ts`, `staff-fleet.test.ts`, `service-role-allowlist.test.ts`.

## Don't

- Don't add `prospector` to `StaffFeature` / `STAFF_DEFAULT_TIER`, and don't call `staffDefaultOn`.
- Don't accept `*` in the allowlist, and don't gate by plan or tier.
- Don't show a card, a loading state or an error to a company off the allowlist.
- Don't add tools, sweeps, approval kinds, prompt notes, a job, a webhook route or any vendor
  code. Those are Tasks 31 to 35.
- Don't add env vars this task's code does not read.
- Don't import `src/server/outbound/email.ts` anywhere under `staff/prospector/`.
- Don't write to `contacts`, `message_log` or any existing table, and don't write anything to
  `companies` except `ai_settings.outreach`.
- Don't add a "Your AI" switch, an onboarding step, a help article or marketing copy.
- Don't rename or drop anything in Appendix A. No `as any`, no `db-types.ts`.

## Acceptance

- `npm run typecheck`, `npm run typecheck:server`, `npm run lint`, `npm run test` green (paste the
  summary lines).
- `scripts/sql-tests/run.sh` against a throwaway Postgres 16 ends `ALL SQL TESTS PASSED` (paste the
  `zz_prospector` lines). It is a bash script: if the machine has no bash or no Postgres, say so in
  the Handoff instead of skipping it silently.
- With `OUTREACH_PILOT_COMPANY_IDS` unset: Settings → AI front desk shows no Outreach section for
  any company, including a done-for-you one; `GET …/ai-settings/outreach` answers
  `available: false`; `PATCH` answers 403; `staffRoles()` gained one role and no kind, tool or
  sweep.
- With the Everdoer company's id in `OUTREACH_PILOT_COMPANY_IDS` (the company
  `EVERDOER_CALLBACK_COMPANY_ID` names): the section shows for that company only, **Off**. An owner
  switches it on; `companies.ai_settings` gained `outreach: { enabled: true }` and nothing else
  changed; a member sees the switch disabled. Nothing is fetched, drafted or sent.
- Migration + rollback written; `.env.example` and the docs updated; Handoff block per the Working
  Protocol: files changed, the migration to apply, `OUTREACH_PILOT_COMPANY_IDS` per service (web and
  worker, unset until the pilot companies are chosen), and a note that the `gen:types` drift check,
  where it is enabled, compares with the hosted project and so goes green only once the migration
  is applied there.
- Stop. Do not start Task 31.

## Appendix A — the migration and its rollback (copy exactly)

`supabase/migrations/20261211110000_staff_prospector.sql`:

```sql
-- AI staff: OUTREACH, the `prospector` role (docs/outreach.md; docs/ai-staff.md → "Outreach").
-- Cold email to business prospects, pilot only. This migration is the whole data model; the code
-- that fills it arrives in Tasks 31 to 35 (import + proof, drafts + the owner's Y, sending,
-- replies, the scorecard).
--
-- 1. outreach_campaigns: one open campaign per company (audience, offer, why it is relevant).
-- 2. outreach_prospects: one business per row; the address must be PROVEN published on the
--    business's own site before the row can leave new / checking / skipped (table check).
-- 3. outreach_messages: every drafted, sent and received email; at most three outbound steps.
-- 4. outreach_suppressions: addresses and domains a company must never email again.
-- 5. outreach_sweep_claims: once-per-slot claims for the role's sweeps (service role only).
--
-- Prospects are NOT contacts: nothing here touches public.contacts until a prospect replies with
-- interest and lead intake files it. Settings live in companies.ai_settings.outreach.
-- Additive and re-runnable. Owners and admins READ their own org's rows; every write goes through
-- the server (service role). Nothing here is client-writable.
-- Rollback: supabase/rollback/20261211110000_staff_prospector.down.sql

-- ── Campaigns ───────────────────────────────────────────────────────────────────────
create table if not exists public.outreach_campaigns (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null,
  status text not null default 'active' check (status in ('active', 'paused', 'stopped')),
  -- Who is being written to, what is offered, and one line on why the offer fits the
  -- recipient's job (the relevance the published-address basis depends on).
  audience text not null check (char_length(audience) between 1 and 200),
  offer text not null check (char_length(offer) between 1 and 400),
  relevance_note text not null check (char_length(relevance_note) between 1 and 300),
  -- The real person the mail is from (the owner). Required before anything is drafted.
  sender_name text check (sender_name is null or char_length(sender_name) between 1 and 80),
  -- The cold-email vendor and its id for this campaign: both null until Task 33 attaches one.
  provider text check (provider is null or char_length(provider) between 1 and 40),
  provider_campaign_id text check (provider_campaign_id is null or char_length(provider_campaign_id) between 1 and 100),
  provider_meta jsonb not null default '{}'::jsonb,
  -- Caps and hours captured when sending starts: { dailyCaps, startHour, endHour, days }.
  send_window jsonb not null default '{}'::jsonb,
  sending_started_at timestamptz,
  paused_at timestamptz,
  pause_reason text check (pause_reason is null or char_length(pause_reason) <= 60),
  pause_notified_at timestamptz,
  -- Sending on hold (owner paused all texts, company paused or archived, role off).
  held_since timestamptz,
  hold_reason text check (hold_reason is null or char_length(hold_reason) <= 60),
  hold_notified_at timestamptz,
  created_by text not null default 'operator' check (char_length(created_by) between 1 and 60),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (id, company_id),
  foreign key (company_id, organization_id) references public.companies (id, organization_id) on delete cascade,
  constraint outreach_campaigns_provider_pair check ((provider is null) = (provider_campaign_id is null))
);
-- One open campaign per company (two imports can't race a second one in).
create unique index if not exists outreach_campaigns_one_open_idx
  on public.outreach_campaigns (company_id) where status in ('active', 'paused');
-- The vendor's webhook finds its tenant by the vendor's campaign id, so that id maps to ONE row.
create unique index if not exists outreach_campaigns_provider_idx
  on public.outreach_campaigns (provider, provider_campaign_id) where provider_campaign_id is not null;
create index if not exists outreach_campaigns_company_idx
  on public.outreach_campaigns (organization_id, company_id, created_at desc);

-- ── Prospects ───────────────────────────────────────────────────────────────────────
create table if not exists public.outreach_prospects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null,
  campaign_id uuid not null,
  business_name text not null check (char_length(business_name) between 1 and 200),
  contact_name text check (contact_name is null or char_length(contact_name) <= 120),
  website text check (website is null or char_length(website) <= 500),
  website_host text check (website_host is null or (website_host = lower(website_host) and char_length(website_host) between 3 and 253)),
  city text check (city is null or char_length(city) <= 120),
  region text check (region is null or char_length(region) <= 120),
  country text check (country is null or country ~ '^[A-Z]{2}$'),
  -- Which list this business came from (the import's file name or label).
  source text check (source is null or char_length(source) <= 200),
  -- Found on the business's own site, never typed in, guessed or bought. Lower-case.
  email text check (email is null or (email = lower(email) and char_length(email) between 3 and 254 and position('@' in email) > 1)),
  -- Proof of publication: where and when the address was seen, a short excerpt around it, a
  -- hash of the page, and whether the page says not to send unsolicited email.
  proof_url text check (proof_url is null or char_length(proof_url) <= 1000),
  proof_found_at timestamptz,
  proof_excerpt text check (proof_excerpt is null or char_length(proof_excerpt) <= 300),
  proof_page_hash text check (proof_page_hash is null or char_length(proof_page_hash) <= 128),
  proof_no_contact_notice boolean,
  evidence_attempts integer not null default 0 check (evidence_attempts >= 0),
  evidence_checked_at timestamptz,
  status text not null default 'new'
    check (status in ('new', 'checking', 'ready', 'skipped', 'drafted', 'approved', 'pushing', 'pushed', 'failed', 'replied', 'bounced', 'suppressed', 'finished')),
  skip_reason text check (skip_reason is null or char_length(skip_reason) <= 60),
  claimed_at timestamptz,
  -- The owner's Y for the batch this prospect was drafted in.
  approval_id uuid references public.owner_approvals (id) on delete set null,
  approved_at timestamptz,
  pushed_at timestamptz,
  provider_lead_id text check (provider_lead_id is null or char_length(provider_lead_id) <= 100),
  push_error text check (push_error is null or char_length(push_error) <= 300),
  reply_class text
    check (reply_class is null or reply_class in ('interested', 'not_now', 'not_interested', 'wrong_person', 'other', 'stop', 'auto_reply')),
  replied_at timestamptz,
  follow_up_on date,
  -- Set only when the prospect replied with interest and lead intake filed them.
  contact_id uuid references public.contacts (id) on delete set null,
  lead_filed_at timestamptz,
  lead_approval_id uuid references public.owner_approvals (id) on delete set null,
  lead_verdict text check (lead_verdict is null or lead_verdict in ('good', 'not_a_lead')),
  lead_verdict_at timestamptz,
  owner_notified_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (id, company_id),
  foreign key (company_id, organization_id) references public.companies (id, organization_id) on delete cascade,
  foreign key (campaign_id, company_id) references public.outreach_campaigns (id, company_id) on delete cascade,
  -- Published addresses only: a prospect can't be ready, drafted, approved or pushed without an
  -- address and the proof of where it was published.
  constraint outreach_prospects_proof_before_send
    check (status in ('new', 'checking', 'skipped') or (email is not null and proof_url is not null and proof_found_at is not null))
);
-- A business is a prospect of a company once, whichever campaign or spelling it arrives under.
create unique index if not exists outreach_prospects_email_idx
  on public.outreach_prospects (company_id, email) where email is not null;
create unique index if not exists outreach_prospects_host_idx
  on public.outreach_prospects (company_id, website_host) where website_host is not null;
create index if not exists outreach_prospects_queue_idx on public.outreach_prospects (campaign_id, status);
create index if not exists outreach_prospects_claimed_idx
  on public.outreach_prospects (claimed_at) where status in ('checking', 'pushing');
create index if not exists outreach_prospects_approval_idx
  on public.outreach_prospects (approval_id) where approval_id is not null;

-- ── Messages ────────────────────────────────────────────────────────────────────────
create table if not exists public.outreach_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null,
  campaign_id uuid not null,
  prospect_id uuid not null,
  direction text not null check (direction in ('outbound', 'inbound')),
  -- 1 = the first email, 2 and 3 = the follow-ups. Three at most.
  step smallint check (step is null or step between 1 and 3),
  status text not null
    check (status in ('draft', 'approved', 'pushed', 'sent', 'cancelled', 'failed', 'bounced', 'received')),
  subject text check (subject is null or char_length(subject) <= 200),
  body text check (body is null or char_length(body) <= 20000),
  draft_source text check (draft_source is null or draft_source in ('model', 'template')),
  model text check (model is null or char_length(model) <= 80),
  from_address text check (from_address is null or char_length(from_address) <= 254),
  to_address text check (to_address is null or char_length(to_address) <= 254),
  -- The provider's own id for the webhook delivery that produced an inbound row (retries).
  provider_event_id text check (provider_event_id is null or char_length(provider_event_id) between 1 and 200),
  provider_message_id text check (provider_message_id is null or char_length(provider_message_id) <= 300),
  reply_class text
    check (reply_class is null or reply_class in ('interested', 'not_now', 'not_interested', 'wrong_person', 'other', 'stop', 'auto_reply')),
  classified_by text check (classified_by is null or classified_by in ('rule', 'model')),
  sent_at timestamptz,
  received_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  foreign key (company_id, organization_id) references public.companies (id, organization_id) on delete cascade,
  foreign key (campaign_id, company_id) references public.outreach_campaigns (id, company_id) on delete cascade,
  foreign key (prospect_id, company_id) references public.outreach_prospects (id, company_id) on delete cascade,
  constraint outreach_messages_shape
    check ((direction = 'outbound' and step is not null and status <> 'received') or (direction = 'inbound' and step is null and status = 'received'))
);
-- One outbound row per prospect and step; one inbound row per provider event.
create unique index if not exists outreach_messages_step_idx
  on public.outreach_messages (prospect_id, step) where direction = 'outbound';
create unique index if not exists outreach_messages_event_idx
  on public.outreach_messages (company_id, provider_event_id) where provider_event_id is not null;
create index if not exists outreach_messages_prospect_idx on public.outreach_messages (prospect_id, created_at);
create index if not exists outreach_messages_sent_idx on public.outreach_messages (company_id, sent_at) where status = 'sent';

-- ── Suppressions (permanent: the code never deletes or expires a row) ───────────────
create table if not exists public.outreach_suppressions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null,
  kind text not null check (kind in ('email', 'domain')),
  value text not null check (value = lower(value) and char_length(value) between 3 and 254),
  reason text not null
    check (reason in ('stop_request', 'not_interested', 'unsubscribe', 'bounce', 'complaint', 'owner', 'operator')),
  -- Kept when the prospect or its campaign is deleted: the suppression outlives both.
  prospect_id uuid references public.outreach_prospects (id) on delete set null,
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default timezone('utc', now()),
  unique (company_id, kind, value),
  foreign key (company_id, organization_id) references public.companies (id, organization_id) on delete cascade
);

-- ── Once-per-slot sweep claims (service role only) ──────────────────────────────────
create table if not exists public.outreach_sweep_claims (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  company_id uuid not null,
  task text not null check (char_length(task) between 1 and 60),
  period_key text not null check (char_length(period_key) between 1 and 60),
  created_at timestamptz not null default timezone('utc', now()),
  primary key (company_id, task, period_key),
  foreign key (company_id, organization_id) references public.companies (id, organization_id) on delete cascade
);

-- ── RLS + grants: owners and admins read; nobody writes from the browser ────────────
alter table public.outreach_campaigns enable row level security;
alter table public.outreach_prospects enable row level security;
alter table public.outreach_messages enable row level security;
alter table public.outreach_suppressions enable row level security;
alter table public.outreach_sweep_claims enable row level security;

drop policy if exists "outreach_campaigns_select" on public.outreach_campaigns;
create policy "outreach_campaigns_select" on public.outreach_campaigns
  for select using (public.is_organization_admin(organization_id));
drop policy if exists "outreach_prospects_select" on public.outreach_prospects;
create policy "outreach_prospects_select" on public.outreach_prospects
  for select using (public.is_organization_admin(organization_id));
drop policy if exists "outreach_messages_select" on public.outreach_messages;
create policy "outreach_messages_select" on public.outreach_messages
  for select using (public.is_organization_admin(organization_id));
drop policy if exists "outreach_suppressions_select" on public.outreach_suppressions;
create policy "outreach_suppressions_select" on public.outreach_suppressions
  for select using (public.is_organization_admin(organization_id));
-- No insert/update/delete policies anywhere, and no policy at all on the claims.

revoke insert, update, delete on public.outreach_campaigns, public.outreach_prospects, public.outreach_messages, public.outreach_suppressions from anon, authenticated;
revoke select on public.outreach_campaigns, public.outreach_prospects, public.outreach_messages, public.outreach_suppressions from anon;
revoke all on public.outreach_sweep_claims from anon, authenticated;
grant select on public.outreach_campaigns, public.outreach_prospects, public.outreach_messages, public.outreach_suppressions to authenticated;
grant all on public.outreach_campaigns, public.outreach_prospects, public.outreach_messages, public.outreach_suppressions, public.outreach_sweep_claims to service_role;

drop trigger if exists outreach_campaigns_set_updated_at on public.outreach_campaigns;
create trigger outreach_campaigns_set_updated_at before update on public.outreach_campaigns
  for each row execute procedure public.touch_updated_at();
drop trigger if exists outreach_prospects_set_updated_at on public.outreach_prospects;
create trigger outreach_prospects_set_updated_at before update on public.outreach_prospects
  for each row execute procedure public.touch_updated_at();
drop trigger if exists outreach_messages_set_updated_at on public.outreach_messages;
create trigger outreach_messages_set_updated_at before update on public.outreach_messages
  for each row execute procedure public.touch_updated_at();

comment on table public.outreach_campaigns is 'Outreach (pilot): one open cold-email campaign per company. Owners/admins read; service role writes.';
comment on table public.outreach_prospects is 'Outreach: businesses to email, with proof that the address is published on their own site. Not contacts. Owners/admins read; service role writes.';
comment on table public.outreach_messages is 'Outreach: every drafted, sent and received email (three outbound steps at most). Owners/admins read; service role writes.';
comment on table public.outreach_suppressions is 'Outreach: addresses and domains a company must never email again. Permanent. Owners/admins read; service role writes.';
comment on table public.outreach_sweep_claims is 'Outreach: once-per-slot claims for the role''s sweeps. Service role only.';
```

`supabase/rollback/20261211110000_staff_prospector.down.sql`:

```sql
-- Rollback for 20261211110000_staff_prospector.sql (Outreach, the prospector role). Drops only
-- what it added. owner_approvals rows of kinds outreach_batch / outreach_lead are left in place
-- (they're history); their executors are gone once the code is reverted. Contacts that lead
-- intake filed from an outreach reply are ordinary contacts and are not touched.
drop table if exists public.outreach_sweep_claims;
drop table if exists public.outreach_suppressions;
drop table if exists public.outreach_messages;
drop table if exists public.outreach_prospects;
drop table if exists public.outreach_campaigns;
```
