# Task 29 — The live demo: watch it build, a call that steers the page, the agent card

> **How to use this file.** Task 29 is eight sub-tasks, 29a to 29h. Each is one reviewable PR, in
> one of two repositories. In Claude Code:
> `Read docs/NEXT_LEVEL_PLAN.md (Working Protocol only), docs/live-demo.md and docs/tasks/TASK_29_LIVE_DEMO.md. Execute Task 29<letter> only. Follow the Working Protocol exactly.`
> File and symbol names below are from `main` at `2fa63bd` (2026-12-07). `grep` for the symbol,
> never trust a line number. 29a is done (this file came with it); the rest are plans, and each
> says what to verify in the code before building.

## What this builds

A trades owner lands on everdoer.com from a phone in the truck. Today they read about Everly and
can ask her to call. After Task 29:

1. **Watch it build.** They type their website address (or pick their Google listing). In about
   a minute the page shows Everly reading their pages, finding their services and the prices
   their own site states, setting what she'll handle and what she'll ask them about, and writing
   their receptionist. It ends with **their agent card**: their business, their services and
   prices, their hours and area, what Everly does alone and never does.
2. **A call that steers the page.** They ask Everly to call. While she talks, the page follows
   her: she says "here's what it costs" and the pricing section comes into view with its heading
   outlined. The card under their thumb shows the call's state and what is on screen, with a
   "Stop following" button.
3. **A test score.** Before they pay, ten hard practice chats are run against the receptionist
   that was just written for them (a price she doesn't have, "are you a robot", a discount push,
   an emergency). The card shows "9 of 10" and what the miss was, and turns the miss into a
   question for them.
4. **A homepage that shows the product working** instead of describing it: the same dark and
   lime identity, sharper, with these three live pieces as the centre of the page.

The preview is not a mock. It is the same pipeline a paying customer's setup runs
(`dfy/crawl.ts`, `ai/catalog-parser.ts`, `dfy/enrich.ts`, `retell/provision.ts`), pointed at a
visitor who hasn't bought yet.

## Decisions already made (do not re-litigate; note disagreement in the PR, then follow them)

1. **Two repositories.** The platform (`marcuslebars/Everdoer`) owns sessions, events, builds,
   the call's tools and the practice chats. The marketing site (`marcuslebars/crankleads-system`)
   owns everything a visitor sees. The site never gets a secret: it talks to
   `/api/public/demo/*` with the session token and nothing else.
2. **One log, one stream.** Everything the visitor sees live is a typed event appended to their
   session and read from one stream ([live-demo.md](../live-demo.md)). No second channel, no
   Redis, no Supabase Realtime. A new kind of event is one entry in
   `services/demo-sessions/events.ts`.
3. **Everything in the log is shown to the visitor.** No internal ids, prompts or other
   businesses' data in an event, ever. What the server needs to remember goes in its own table.
4. **Never invent a fact or a price.** The preview follows the rule enrichment already follows:
   a price is shown only when the visitor's own site states it near the service
   (`verifyDraftsAgainstPages`), and each one says which page it was read from. A missing price
   is shown as missing ("you'd set this"), which is also the honest pitch.
5. **The preview's facts are public facts.** It reads only pages anyone can open, through the
   SSRF guard (`net/safe-fetch.ts`), and a Google listing through `dfy/places.ts`. No login, no
   contact details needed to see the card.
6. **Anything that costs money needs a verified human.** Opening a session is free and
   unguarded beyond rate limits. A build (Claude tokens, fetches) and a call (minutes) each need
   Turnstile to have actually verified, a per-visitor limit and a daily cap that fails closed.
   The call keeps every rule it has today (consent box, do-not-call, calling hours, daily cap):
   Task 29 adds no new way to dial.
7. **Sessions belong to the Everdoer company** (`EVERDOER_CALLBACK_COMPANY_ID`). AI usage for
   previews is recorded against it (`recordAiUsageSafe`), so the cost shows in the usage ledger
   like any other.
8. **The page moves only when Everly says so, and the visitor can always stop it.** One cue =
   one scroll. A visitor who scrolls or taps "Stop following" is left alone. `prefers-reduced-motion`
   is honoured (no smooth scroll, no pulse).
9. **Practice chats are text, not phone calls.** Ten scripted chats per build are run with
   Claude against the drafted prompt and graded with the checklists `voice/evals/scenarios.ts`
   already has. Retell's simulation (minutes long, billed to Retell) stays what it is: the
   operator's tool (`job:voice-evals`). The card says "practice chats", not "test calls".
10. **Everything ships dark.** Each platform PR is off until its switch is set, and each site PR
    hides its live part when the platform says 404.

## The pieces

| | Repo | What | Needs | State |
| --- | --- | --- | --- | --- |
| 29a | platform | Sessions, the event log, the stream, `screen.show`, the operator job | | **done** |
| 29b | platform | Preview builds: the build runner, `build.*` events, the agent card | 29a | **done** (website only; a Google listing is still to come) |
| 29c | site | The "watch it build" section and the agent card | 29b | **done** (crankleads-system #33; its platform part #325) |
| 29d | platform | The call joins the session. Part 1: the link and `call.state` events. Part 2: Everly's screen tools | 29a | part 1 **done** (#326); part 2 **built** (this branch), then `job:retell-sales-agent -- --apply` |
| 29e | site | The call card and follow mode | 29d (can be built against the job in 29a) | **done** (crankleads-system #34) |
| 29f | platform | Practice chats and the score on the card | 29b | **in review** (platform half; off until `EVERDOER_LIVE_DEMO_TESTS=1`). The site's half (showing them) follows. |
| 29g | site | Homepage redesign around the live pieces | 29c, 29e | planned |
| 29h | both | From preview to purchase: the card's facts prefill quick setup | 29c | planned |

29d and 29e depend only on 29a, so the call can go before the preview if that is the order you
want. The order above puts the preview first because it is what changes a visitor's mind before
they have given a phone number.

---

## 29a — Sessions and the event stream (done)

See [live-demo.md](../live-demo.md). Tables `demo_sessions` / `demo_session_events` (service
role only), `open_` / `append_` / `end_demo_session`, `POST /api/public/demo/sessions`,
`GET …/{id}/events`, the switch `EVERDOER_LIVE_DEMO_ENABLED`, `npm run job:demo-session`.

**Why it matters to an owner:** nothing yet. It is the pipe the next seven use.

## 29b — Preview builds (done, website only)

See [live-demo.md → Preview builds](../live-demo.md#preview-builds). `POST
/api/public/demo/sessions/{id}/build` with `{ website, turnstileToken }` starts a build for that
session; the visitor's stream shows it step by step and ends with the card. Table `demo_builds`
(service role only), the switch `EVERDOER_LIVE_DEMO_BUILDS`, `npm run job:demo-build`.

**What was built, where it differs from the plan above it.**
- The runner (`services/demo-sessions/build.ts`) reuses `crawlWebsite`, `combinePageTexts` +
  `draftCatalogFromText`, `priceStatedNearService`, `extractHoursText` / `extractPhones`,
  `buildReceptionistPrompt` with the trade's pack notes, and `recordAiUsageSafe`. It adds one
  reader of its own, `ai/business-reader.ts` (name, trade, area), whose every answer is checked
  against the page before it is used.
- Events are `build.started`, `build.step` `{ step, state, label, detail? }`, `build.source`,
  `build.record` `{ section, items[], part?, parts? }`, `build.card` (the headline facts only:
  the rows have already arrived as records, so a long card never has to fit one event) and
  `build.failed` `{ code, reason }`.
- A service is kept only when the site names it in its own words, on top of the price rule in
  decision 4. The card's "does / checks first / never" lines are each held by a test to a line
  of the receptionist prompt.
- The row decides how a build ends (conditional updates), so the time limit, the sweep and a
  finishing build can't both write a last event.
- "The same website for 10 minutes" became "the same address" (host and path): one host can
  hold many businesses.
- The daily cap defaults to 60 and counts only builds that read a website. It is quiet: the
  visitor is told to ask for the call instead (open question 4).
- Both model calls skip up-front thinking by default (`AI_PREVIEW_THINKING=1` turns it on for
  the services call).

**Still to do inside 29b.**
- **Measure before promoting:** `npm run job:demo-build -- --site <address>` on five real
  trades sites (seconds, tokens, whether services are missed), with and without `--thinking`;
  then set `AI_MODEL_PREVIEW`, `AI_PREVIEW_THINKING` and `DEMO_BUILD_DAILY_CAP` from the
  numbers. Nothing has been run against a real model or a real site yet: the tests use the
  harness's fakes.
- **A Google listing as the input** (`searchPlaces` / `getPlaceDetails`), for the many trades
  with no real website (open question 2). The card and the events already fit it:
  `build.source` has a `kind`.
- **Tightening the price rule for neighbours.** A price is kept when the amount is within 160
  characters of the service's words. If the model gives a price to the service listed next to
  the right one, that check passes. Paid setups have the same limit; fixing it belongs in
  `priceStatedNearService`, with its own fixtures.

**Why it matters to an owner:** they see their own services and prices come back at them in a
minute, without a call, a form or a card number. It is the setup they would otherwise have to
take on trust.

## 29c — The "watch it build" section and the agent card (site)

**Goal.** One input, one button, a live list of steps, the card. Built phone-first (390 px wide,
one thumb), working at 1280.

**Add.** A small stream client (`fetch` + reader, reconnect with `Last-Event-ID`, stop on
`session.ended`; about 80 lines, unit-tested with a fake stream), the section, the card, and the
states around them: off (platform says 404: the section is not rendered), busy (cap reached),
failed (the platform's sentence, plus "try the call instead"), and reduced motion.

**How the page knows what is on.** It asks `GET /api/public/demo/config` once when it loads
([live-demo.md → The routes](../live-demo.md#the-routes)): 404 → the live demo is off, render
none of it; `preview: null` → leave this section out; otherwise the answer carries the bot
check's site key. The site needs no flag or key of its own, so the platform's switches are the
only switches.

**What 29b needs from the page** ([live-demo.md → Preview builds](../live-demo.md#preview-builds)):
a Turnstile widget (the site key that pairs with the platform's secret, with everdoer.com in its
hostnames) whose token goes with each build, since a token works once; the refusal's `error`
sentence shown as it is, with `code` deciding what else to offer (`session_limit` and
`daily_limit` → the call; `challenge_failed` → a new token; `build_running` → keep waiting);
its own pacing of events (a card that is shown again arrives all at once); and giving up four
minutes after the 202 if neither `build.card` nor `build.failed` has come.

**Rules.** Text from events is rendered as text. No fact appears on the card that an event did
not carry. The card's price lines show where each was read ("from your /pricing page"); a
service with no stated price says so.

**Tests.** The client; the section driven by a recorded event sequence at 390 and 1280
(Playwright screenshots); axe checks on the card.

**Why it matters to an owner:** it works on the phone they are holding, and the result is a
thing they can screenshot and send to a partner.

## 29d — The call joins the session (platform)

**Goal.** When a visitor who has a session asks Everly to call, the call and the session are
linked, the call's state shows on their page, and Everly can bring a section into view.

**Reuse.** The call-back as it is (`sales-calls/everdoer-callback.ts`, `speed-to-lead.ts`,
`queue.ts → placeSalesCall`), the shared sales agent (`voice/sales-agent.ts`,
`job:retell-sales-agent`), the tool plumbing (`retell/functions.ts`: the tenant and the call come
from Retell's `call` object, never from the model's arguments), the webhook
(`/api/retell/webhook`: `call_started`, `call_analyzed`).

**Two parts.** Part 1 is everything below except the two tools and the prompt section: the
form's two fields, the link, `call.state`, the session ending with the call. It changes nothing
about the voice agent, so it ships with a migration and no Retell step. Part 2 is the two tools
and the prompt section; it needs `job:retell-sales-agent` run again (yours to run) and the
voice evals, so it is its own PR. 29e's call card needs only part 1.

**Add.**
- The call-back form may carry `{ demoSessionId, demoSessionToken }`. Only for the Everdoer
  company, and only if the token matches, the lead is linked to the session (a column on
  `demo_sessions`). A form with no session works exactly as today.
- `call.state` events `{ state: ringing | connected | ended | not_placed, reason? }` written
  where those things already happen (`placeSalesCall`'s result, the webhook). `not_placed`
  carries a sentence written for the visitor ("It's outside calling hours: Everly will call at
  9 tomorrow"), not the owner-facing message `placeSalesCall` returns.
- Two tools, on Everdoer demo calls only: `show_on_screen({ section })` with `section` an enum
  (`DEMO_SCREEN_SECTIONS`, the one list both repos agree on) → a `screen.show` event; and
  `preview_status()` → what the visitor's preview found, so Everly can talk about it ("I see your
  spring cleanup is $250"). The tool route finds the session from
  `call.metadata.salesCallId`, never from an argument.
- `buildEverdoerDemoCallPrompt` gains a short "their screen" section: when to show what, one cue
  at a time, say what you're showing, never read the page aloud, carry on normally if the tool
  says there is no page to steer (they are not on the site).
- The session ends (`call_ended`) when the call does.

**Tests.** Golden prompt; the link is refused for a wrong token and for any other company; the
tool can't be pointed at another session; `job:voice-evals` scenarios for "shows pricing when
asked what it costs" and "doesn't cue when there is no page".

**Compliance.** Unchanged, and say so in the PR: same consent wording, same do-not-call, same
hours, same cap. The page shows that calls are recorded, as Everly says it.

**Why it matters to an owner:** they hear her and see the thing she's describing at the same
moment, which is the product in ten seconds. Nothing to read.

## 29e — The call card and follow mode (site)

**Goal.** The "call me" card shows ringing, on the call (with a timer), wrapping up; "On your
screen: Plans and prices"; and "Stop following". A `screen.show` cue scrolls its section into
view, outlines the heading and shows the label.

**Rules.** Decision 8. Unknown section names are ignored. Following pauses for 8 seconds after
the visitor scrolls by hand, and stops for good on "Stop following". The outline is not the
only signal (the label says it in words).

**Build against** `npm run job:demo-session -- --emit <id> screen.show section=… label=…` before
29d exists: the job is the call's stand-in.

**Why it matters to an owner:** they keep their place. A page that moves by itself with no way
to stop it gets closed.

## 29f — Practice chats and the score (platform)

**Goal.** After a build writes the receptionist, ten practice chats run against it and the card
gets "9 of 10 passed", each chat's one-line result, and the misses turned into "for you to
confirm" questions.

**Reuse.** `voice/evals/scenarios.ts` (`RECEPTIONIST_SCENARIOS`, `baseChecks`,
`graderInstructions`): the scenarios and what a pass is. Pick the ten per trade from the
industry pack. **Add** a text runner (Claude plays the caller, the drafted prompt plays Everly
with tools answered from the card's facts, a grader marks the checklist), `build.test` events
`{ n, of, name, result, note }`, and the score on the card.

**Rules.** A scenario that needs a tool the preview can't fake is skipped, and the card says
"8 of 8", never a padded ten. A miss is shown, never hidden. The cap from 29b covers these
chats (they are most of a build's cost): measure first.

**Why it matters to an owner:** it answers "what if it says something stupid to my customer"
with evidence from their own business, before they have paid.

**As built.** `demo-sessions/practice.ts` and `ai/practice-chat.ts`; `build.test` and
`build.tests` events; the score stored in `demo_builds.tests`. Two differences from the plan
above. (1) The chats are not taken from `voice/evals/scenarios.ts`: those are written for a
Retell agent with a seeded company (real tools, a calendar, fixtures), and a preview has only
the card. The practice chats are their own list, built from the card's facts, with tools
answered from the card. (2) They are the same list for every trade, not picked per trade; that
is left for later. A third, small: there is a closing `build.tests { passed, of, questions? }`
event, so the page knows the chats are over and has the questions in one place. See
[live-demo.md](../live-demo.md#practice-chats).

## 29g — Homepage redesign (site)

**Goal.** The same dark and lime identity with the craft raised: the builder is the hero, the
call card stays within reach, the agent card is the proof, and the copy is cut to what an owner
on the tools reads. Two or three PRs: tokens and the hero; the sections; motion and polish.

**Rules.** Every claim stays in step with the site's `docs/claims-ledger.md`. Performance budget on a
mid-range phone on 4G (set it in the first PR and test it in CI). All motion respects reduced
motion. The live pieces degrade to the current static sections when the platform is off.

## 29h — From preview to purchase (both)

**Goal.** "Make this live" on the card starts checkout with the preview attached, and after
payment the quick setup opens with the preview's answers filled in (website, listing, services,
prices marked "from your site"), so the buyer confirms instead of typing.

**Reuse.** `done-for-you/checkout.ts`, `dfy/intake.ts` (`setup_intakes.answers`),
`dfy/enrich.ts`. **Verify first** how a purchase row could carry a build id without trusting
the browser with anything but that id and the session token.

---

## Open questions for the owner

1. **Site repository.** 29c, 29e, 29g and 29h's site half need `marcuslebars/crankleads-system`.
2. **Preview input.** 29b shipped website only (simplest, no Google cost). The Google listing
   picker (helps the many trades with no real website) is the follow-up inside 29b: say if you
   want it before the site work or after.
3. **The card after the visit.** Should a visitor be able to send themselves the card (text or
   email)? It would need a contact detail and consent wording, so it is out of 29c unless you
   want it.
4. **Daily caps.** 29b shipped 60 builds a day (`DEMO_BUILD_DAILY_CAP`) and a quiet cap (the
   visitor is told to ask for the call instead; a line in the web log). Say if you want a
   different number, or a text when it is reached.
5. **Screen sections.** The list Everly can show (`pricing`, `what-it-is`, `builder`,
   `how-setup-works`, …) is fixed when the new homepage's sections are (29g), so 29d/29e start
   with today's sections.
