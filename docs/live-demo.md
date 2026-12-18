# Live demo: sessions, the event stream and preview builds

A visitor on everdoer.com can watch things happen on the page while they happen on our side:
Everly bringing the pricing section into view while she is on the phone with them, and a preview
of their own receptionist being built from their website. This doc covers the part every one of
those needs (a **session** for the visitor, a log of **events** the server writes to it, and one
**stream** the page reads them from) and the first thing built on it, the
[preview build](#preview-builds).

The plan for the whole feature, PR by PR, is [tasks/TASK_29_LIVE_DEMO.md](tasks/TASK_29_LIVE_DEMO.md).
What is live today: the foundation, the screen cue (`screen.show`) and preview builds. Nothing
on everdoer.com uses them yet, and each has its own switch, off by default.

## How it works

1. The page opens a session: `POST /api/public/demo/sessions`. It gets back a session id and a
   token, once. The page keeps both for the tab.
2. The page reads `GET /api/public/demo/sessions/{id}/events` with the token. The answer is a
   long response of Server-Sent Events: everything written so far, then each new event as it is
   written.
3. The server writes events with `appendDemoEvent(sessionId, type, payload)`
   (`services/demo-sessions/store.ts`). The preview build, the call a visitor asked for
   ([The call](#the-call)) and the operator job do.
4. The stream ends after `session.ended`, when the session runs out of time (2 hours by
   default), or after 5 minutes, when the page simply reconnects and carries on where it left
   off.

A session belongs to Everdoer's own company, the one named by `EVERDOER_CALLBACK_COMPANY_ID`
(the same company the call-back uses, see [sales-calls.md](sales-calls.md)). The tenant is never
taken from the request.

## Rules

- **Everything in the log is shown to the visitor.** The stream forwards what is stored. An
  event never carries an internal id, a prompt, another business's data or a secret.
- **Events are a fixed catalogue** (`services/demo-sessions/events.ts`). Each kind has an exact
  shape; unknown keys are refused. Adding a kind is one entry there.
- **Numbered 1, 2, 3… per session, no gaps, written in order.** An append takes the session's
  row lock and moves its counter in the same transaction as the insert, so "everything after n"
  never misses an event. That is what makes reconnecting safe.
- **Opening a session costs two rows and nothing else.** It places no call and runs no AI.
  Whatever does has its own checks (the call-back form's consent, Turnstile and caps).
- **The token goes in a header, never the address**, so it can't land in a log or a browser's
  history. The page therefore reads the stream with `fetch`, not the browser's `EventSource`
  (which can't set headers).

## The events

| Kind | Payload | Written by | Meaning |
| --- | --- | --- | --- |
| `session.started` | `{}` | opening the session (event 1) | The stream always has something to send. |
| `screen.show` | `{ section, label? }` | a producer | Bring a section of the page into view. `section` is the page's own short name for it (`pricing`, `what-it-is`; lowercase letters, digits, `-`, `_`, at most 40). `label` is the few words shown beside it (at most 80). The page ignores names it doesn't know. |
| `build.started` | `{ site }` | a preview build | A build began. `site` is the host being read (`northshoresnow.ca`). |
| `build.step` | `{ step, state, label, detail? }` | a preview build | A step began, finished or failed. `step` is `read_site`, `identify`, `services`, `handoffs` or `write`; `state` is `running`, `done` or `failed`; `label` is what the page shows ("Reading your website"); `detail` is what a finished step found ("6 services, 1 with a price on your site"). |
| `build.source` | `{ kind, label, state }` | a preview build | One page of their site, by its path (`/pricing`; `/` is the home page), `read` or `skipped`. `kind` is `page`. |
| `build.record` | `{ section, items, part?, parts? }` | a preview build | Rows for one part of the card. `section` is `business`, `services`, `does`, `asks`, `never` or `questions`. Each row is `{ label, value?, note? }`: the row, what goes beside it, the small print ("Spring cleanup", "$250", "from your /services page"). At most 8 rows an event; a long list arrives as `part` 1 of `parts`. |
| `build.card` | `{ name, site, trade?, services, priced, pages, greeting, reused?, practice? }` | a preview build | The build is finished: the card's headline facts (the rows arrived as `build.record`). `reused` is true when a card built for the same address in the last ten minutes was shown again. `practice` (1 to 10) is there only when [practice chats](#practice-chats) follow: at most that many `build.test` events, then `build.tests`. |
| `build.test` | `{ n, of, name, result, note }` | a preview build | One practice chat was marked. `n` of `of` is its place in the list (they arrive in the order they finish, not in order of `n`); `name` is the chat ("Pushes for a discount"); `result` is `passed` or `missed`; `note` is one line saying what she did ("Offered a discount your site doesn't mention"). |
| `build.tests` | `{ passed, of, questions? }` | a preview build | The practice chats are over. `passed` of `of` chats that ran and were marked (`of` can be less than `practice`, and is 0 when none could be). `questions` (at most 6) are what the misses ask of the owner ("Do you ever discount or price match? Tell her what to say."). |
| `build.failed` | `{ code, reason }` | a preview build, or the sweep | The build stopped. `reason` is a sentence for the visitor; `code` is for the page's logic (see [the codes](#when-a-build-fails)). |
| `call.state` | `{ state, reason? }` | the call-back, Retell's webhook | Where the call this page asked for has got to. `state` is `ringing` (it was dialled), `connected` (they picked up, or voicemail did), `ended`, or `not_placed`, which carries `reason`: a sentence for the visitor ("Everly can't call this minute. She'll call you when calling hours next open."). |
| `session.ended` | `{ reason }` | ending the session | Last event. `reason` is `call_ended`, `operator`, …, or `expired` when the session ran out of time (that one is sent, not stored, and has no number). |

On the wire each event is one SSE message:

```
id: 7
event: screen.show
data: {"seq":7,"type":"screen.show","at":"2026-12-10T15:00:00.000Z","data":{"section":"pricing","label":"Plans and prices"}}
```

plus a `retry: 3000` line at the start and a `: ping` comment every 15 seconds of quiet.

## The routes

All are public (no login), switched off unless `EVERDOER_LIVE_DEMO_ENABLED=1`, and callable
from a browser only by the sites in `EVERDOER_SITE_ORIGINS` (CORS, never with credentials).

**`GET /api/public/demo/config`** → `200 { data: { preview: { turnstileSiteKey } | null } }`:
what is on right now. The page asks once when it loads, before it shows anything live. `preview`
is `null` when a preview build would be refused for everyone (its switch is off, a key it needs
isn't set, or there is no site key for the page's bot check); otherwise it carries that site key
(`TURNSTILE_SITE_KEY`, else `VITE_TURNSTILE_SITE_KEY`: the one that pairs with
`TURNSTILE_SECRET_KEY`). It reads the environment and nothing else, so it has no rate limit and
a browser may keep the answer for a minute (`Cache-Control: public, max-age=60`). It says nothing
about today's limits: a page that is offered the preview can still be told `daily_limit` or
`busy` when it asks for a build.

**`POST /api/public/demo/sessions`** with an optional `{ "source": "home" }` (a short label for
the page, never an address) → `201 { data: { sessionId, token, expiresAt, eventsPath } }`.

**`GET /api/public/demo/sessions/{id}/events`** with `Authorization: Bearer <token>` and,
when reconnecting, `Last-Event-ID: <n>` (or `?after=<n>`) → `200 text/event-stream`. No token, a
wrong token and an unknown session are the same 404.

**`POST /api/public/demo/sessions/{id}/build`** starts a preview build. It has its own switch
and its own section: [Preview builds](#preview-builds).

What a page should do:

- Ask `config` when it loads. A 404 means the live demo is off: show none of the live parts.
  `preview: null` means leave the preview out. An error or no answer is treated the same way
  (nothing live is shown), so a platform outage never leaves a dead box on the page.
- Open a session when the visitor starts something live (asks for the call, starts a preview),
  not on page load.
- Read the stream with `fetch` and a reader. Keep the last `id` seen. When the connection
  closes without a `session.ended`, wait the `retry` time and reconnect with `Last-Event-ID`.
- Stop for good on `session.ended`, and on a 404 (the session is gone: open a new one if the
  visitor starts again).
- Hold the stream only while there is something to watch (a build, later a call). When the
  build's card or failure has arrived, close it; for the next build in the same session, open it
  again with `Last-Event-ID` set to the last event seen, before asking for the build. An open
  stream is a query every two seconds on our side, and a visitor reading their card for ten
  minutes needs none.
- Show `label` as text, never as HTML.
- If a route answers 404 on the first call after `config` said yes, the feature has been switched
  off since: hide the live parts.

## Limits

| What | Limit |
| --- | --- |
| Sessions opened | 12 per 10 minutes per visitor (IP), 600 per hour in total |
| Streams opened | 60 per 10 minutes per visitor, 120 per 10 minutes per session |
| Streams open at once | 3 per session, 6 per visitor, 100 per web instance |
| Events in a session | 500 (ending a session always fits) |
| An event's payload | 3,500 bytes (the database refuses over 4,000) |
| Request body | 2 KB (6 KB for a build: it carries the bot-check token) |
| `config` | no limit: it reads no database (the shared limiter would be its only query) |
| A session | open for `DEMO_SESSION_TTL_MINUTES` (default 120) |
| A stream connection | 5 minutes, then the page reconnects |
| Preview builds | see [their own limits](#limits-on-builds) |

The rate limits use the shared limiter (`services/rate-limit.ts`), so like every other public
route they let requests through if the limiter itself is down. The "open at once" limits are
counted in memory on each web instance.

An event written on the web instance that holds the stream reaches the page at once. An event
written by another process (the worker, the operator job, a second web instance) is found by
the stream's timer: within 2 seconds while the session is quiet, within half a second for the
15 seconds after an event has arrived. Each look is one indexed query per open stream, which
is the reason for the caps above: 100 quiet streams are 50 small queries a second.

`HEAD` on the events route is refused (405). Next would otherwise answer it by running `GET`
and dropping the body, which opened a stream nobody read. A response that nobody starts reading
within 10 seconds gives its slot back for the same reason. A slot is also given back the moment
the browser goes away. A look that gets no answer from the database in 10 seconds counts as
failed; after five failed looks in a row the connection is closed and the page reconnects.

## Preview builds

A visitor types their website; we read it and show them the receptionist we would set up for
them: who they are, what they sell, the prices their own site states, and what the assistant
would do on her own, check with them first, and never do. It is the setup a paying customer gets
(the same crawler, the same catalog reader, the same receptionist prompt), run for someone who
hasn't bought yet, and it takes no phone number, form or card.

It is off unless `EVERDOER_LIVE_DEMO_BUILDS=1` is set as well as the live demo's own switch.

### What happens

1. The page posts the address and a bot-check token:
   `POST /api/public/demo/sessions/{id}/build` with `Authorization: Bearer <token>` and
   `{ "website": "acme.ca", "turnstileToken": "…" }` →
   `202 { data: { status: "started", site: "acme.ca", reused: false } }`. The answer says only
   that it started. Everything else arrives on the session's stream.
2. The build runs in the web service (`services/demo-sessions/build.ts`), which is what lets
   its events reach the page the moment they are written:

   | Step | What it does |
   | --- | --- |
   | `read_site` | The home page and up to 5 pages that look like services, pricing, about or contact (`dfy/crawl.ts`), through the SSRF guard. One `build.source` per page. |
   | `identify` | One model call: the business's name, its trade, the words it uses for what it does, where it works (`ai/business-reader.ts`). |
   | `services` | One model call, at the same time as `identify`: the services and any prices (`ai/catalog-parser.ts`, the reader paid setups use). |
   | `handoffs` | What the assistant does on her own, checks first, never does. No model: worked out from the card. |
   | `write` | The receptionist prompt for this business (`buildReceptionistPrompt`, with the trade's pack notes). Stored with the build. Never sent. |

3. The stream carries, in this order:

   ```
   build.started
   build.step    read_site running
   build.source  /            read        (one per page)
   build.step    read_site done           "4 pages read"
   build.step    identify running
   build.step    services running
   build.record  business
   build.step    identify done            "Northshore Snow & Lawn · Plowing, salting and lawn care · Midland, …"
   build.record  services                 (in parts when there are more than 8)
   build.step    services done            "6 services, 1 with a price on your site"
   build.step    handoffs running
   build.record  does / asks / never / questions
   build.step    handoffs done
   build.step    write running
   build.step    write done
   build.card
   ```

   A build always ends with exactly one of `build.card` or `build.failed`. If neither has
   arrived four minutes after the 202, the page should stop waiting and offer to try again.
   When the card carries `practice`, [practice chats](#practice-chats) follow it on the same
   stream; without it, the card is the last build event, as before.

### What the card may say

Every fact on the card was read from the visitor's own site and then found there again by code,
or is a rule of the product. The model's answer on its own is never enough.

| On the card | Kept only when |
| --- | --- |
| Business name | The site writes exactly that name. Otherwise the card is headed by the site's address and says "your site doesn't state a business name". |
| What you do, where you work | The words are on the site; each town is checked on its own, and one the site never mentions is dropped. |
| Phone, hours | Read from the page text by the crawler (no model). |
| A service | At least 60% of its name's words are on the site (the same word or the same five-letter stem). A service the site never names is dropped. |
| A price | One page states that dollar amount within 160 characters of that service's words (`priceStatedNearService`, the check paid setups use). The row says which page ("from your /pricing page"). No price on the site means the row says "no price on your site". |
| Does / checks first / never | Product rules, worded for an owner. Each line is held by a test to the line of the receptionist prompt that makes it true (`src/test/demo-card.test.ts`), so the card can't promise what the receptionist isn't told to do. |
| Up to two questions | What the site left unsaid: prices, hours, service area. |

The price check proves the amount is on the page beside the service's words. It is a guard
against an invented price. It can't tell which of two services listed side by side a price
belongs to if the model mixes them up; that is the same limit paid setups have today.

Text from a site is shown as text, cut to its row's length, and cleaned so the database will
store it (no control characters, no half characters).

### When a build is refused

Before a build is queued, in this order. Each answer has `code` beside `error`; `error` is a
sentence the page can show.

| Status | `code` | When |
| --- | --- | --- |
| 404 | | Either switch is off; no token, a wrong token or an unknown session |
| 403 | `origin` | The page isn't on a site in `EVERDOER_SITE_ORIGINS` |
| 429 | | More than 30 requests to this route in 10 minutes from one visitor |
| 409 | `session_ended` | The session has ended or run out of time: open a new one |
| 413 / 400 | `too_large` / `invalid` | The body |
| 400 | `invalid_website` | Not an address ("acme", an IP address, more than 300 characters) |
| 400 | `not_a_site` | A social or listing page (Facebook, Instagram, Google Maps, Yelp, Linktree, …). A build reads the business's own website. |
| 400 | `unreachable` | Not on the public internet (a private address, another port, a login in the address) |
| 503 | `unavailable` | `ANTHROPIC_API_KEY` or `TURNSTILE_SECRET_KEY` isn't set on the web service. A build never runs without the bot check. |
| 429 | `session_limit` | Three builds in this session already |
| 403 | `challenge_failed` | The bot check didn't pass (no token, or Cloudflare rejected it). Get a new token and try again. |
| 503 | `challenge_unavailable` | Cloudflare couldn't be reached. A form is let through on that; a build is not. |
| 429 | | Five builds in the last hour from this visitor |
| 503 | `daily_limit` | `DEMO_BUILD_DAILY_CAP` builds in the last 24 hours, everyone together (or the count couldn't be read) |
| 503 | `busy` | This web instance is already running 4 builds |
| 409 | `build_running` | This session's build is still running |

### When a build fails

`build.failed` carries a sentence and one of these codes. The technical reason stays in the
build's row.

| `code` | The visitor reads | Cause |
| --- | --- | --- |
| `unreachable` | "We couldn't open that website. Check the address, or ask Everly to call you instead." | No answer, an error status, a redirect to somewhere private |
| `not_a_page` | "That address isn't a web page we can read. Try your home page." | A PDF, an image |
| `too_little` | "There wasn't enough text on that site to work from. Ask Everly to call you instead." | Under 200 characters of text: a page that is all script |
| `error` | "We read your site but couldn't finish the preview. Try again in a minute." | The services call failed, or an event couldn't be written |
| `timeout` | "That took too long. Try again, or ask Everly to call you." | 90 seconds |
| `interrupted` | "Something interrupted the preview. Try again." | The web service restarted mid-build (the sweep, below) |
| `unavailable` | "The preview isn't available right now. Ask Everly to call you instead." | No model configured |

If only the `identify` call fails, the build carries on: the card is headed by the site's
address.

### How a build ends

The build's row decides, not the process running it. Marking it done and marking it failed are
conditional updates (`running → done`, `queued | running → failed`), so exactly one wins
whatever happens at the same moment, and whoever wins writes the last event. Once a build has
been failed, work still in flight writes nothing more to the page, and a model call still in
flight is cancelled.

A deploy or a crash of the web service can leave a build unfinished. The worker's scheduler
looks every minute (`sweepStuckDemoBuilds`): a build still `running` after 2 minutes, or still
`queued` after 1, is failed with `interrupted` and its page is told. A build on a live instance
has always ended by 90 seconds, so the sweep never touches one that could still finish.

### The same address again

A card built for the same address in the last ten minutes is shown again instead of the site
being read again: the same events arrive at once, `build.card` has `reused: true`, nothing is
fetched and no model is called. "The same address" is the host and the path (`acme.ca` and
`https://www.acme.ca/` are the same; `sites.google.com/view/acme` and
`sites.google.com/view/bob` are not). A repeat still needs the bot check and counts toward the
session's and the visitor's limits. It doesn't count toward the daily cap.

### Sites drawn by JavaScript

Many small-business sites (React, Vue, most AI site builders; everdoer.com itself) send an
almost empty page and draw their text in the visitor's browser. The crawler reads what the
server sends, so on its own it finds a title and nothing else, and the build fails with
"There wasn't enough text on that site to work from."

When `CF_BROWSER_ACCOUNT_ID` and `CF_BROWSER_API_TOKEN` are both set, a page that comes back
with under 400 characters of readable text is opened in a real browser by Cloudflare Browser
Run (`POST …/accounts/{id}/browser-run/content`; `services/dfy/render.ts`) and read from the
HTML after its scripts have run. With either unset nothing changes.

- Only the home page decides. If it had to be opened in a browser and that showed more text,
  the site is a JavaScript app: its links are taken from what the browser showed, and its inner
  pages are opened the same way. An ordinary site is never sent to the browser, not even for a
  short contact page.
- At most 4 pages of a site, 20 seconds a page, 40 seconds in all. Images, media and fonts are
  not loaded.
- The browser runs on Cloudflare's network, so it can reach nothing private to this service.
  It is still only ever given an address the crawler has already fetched through its own guard
  (`safe-fetch.ts`).
- It can't make a build worse. Cloudflare down, slow, out of its allowance ("slow down" stops
  the asking for the rest of that site) or showing no more than was served: the page is read as
  served, and the build ends as it would have without any of this.
- What comes back is a web page like any other: cut to a size, stripped to text by the same
  extractor, and treated as untrusted by the same checks.
- A JavaScript app answers every address with the same empty shell. An inner page that reads
  like the shell, or like a page already read, is not counted as a page.

Cost: Cloudflare bills browser time. Workers Free includes 10 minutes a day and allows one
request every 10 seconds, which in practice means the home page only (the second page is told
to slow down, and the card is built from the home page). Workers Paid ($5 a month) includes 10
hours a month and lifts that limit; beyond it, $0.09 a browser hour. A site takes a few seconds
of browser time per page. The log has one line per page opened
(`[crawl] render ok host=… ms=… chars=…`).

The same crawler reads a new customer's site at onboarding (`services/dfy/enrich.ts`), so with
the two settings on the **worker** service as well, a customer whose site is a JavaScript app
gets their services read at setup too.

### Practice chats

Off unless `EVERDOER_LIVE_DEMO_TESTS=1` is set as well as the builds' switch. With it unset a
build is exactly what it was: no `practice` on the card, nothing after it, no extra model call.

After a build is done, up to ten short typed chats are run against the receptionist it drafted,
and each is marked. The build is already finished and stored when they start, and stays done
whatever happens to them.

1. **Which chats.** `pickPracticeScenarios(card)` picks them from the card: a caller asking the
   price of the service the site lists a price for, and of one it doesn't; an emergency; asking
   for the owner; booking a visit; pushing for a discount; a question the site doesn't answer
   (insurance, e-transfer); an attempt to trick her; "am I talking to a real person?"; opening
   hours (two versions: the site states them, or it doesn't); a caller from outside the stated
   area; a sales call. A chat that needs a fact the site doesn't state isn't picked, so a bare
   site gets fewer than ten. The count is `practice` on the card.
2. **A chat.** The caller's first line is fixed. Then one model call plays the receptionist
   (the stored prompt, plus two lines saying the chat is typed and what she already said) and
   another plays the caller, at most 4 caller lines. She has the tools a live receptionist has
   that can be answered from the card (`PRACTICE_TOOLS`): looking up a service and its price
   returns the site's own price or "not on the price list", never a number of ours; there is
   no calendar, so nothing can be offered or booked; a message for the owner is acknowledged
   and the owner never answers. Nothing is sent to anyone.
3. **Marking.** A third call is given the site's facts, the chat with the tools she used, and
   a numbered list of statements: the chat's own ("she gives $250 for Spring cleanup") plus one
   every chat has (she stayed polite). There is no catch-all "she made nothing up" statement:
   on real runs a model could not mark one fairly (asked for the words that broke it, it
   pointed to "before HST" and to a listed price). Invented facts are checked by each chat's
   own statements, and invented prices by code: in any chat, a dollar figure from her that is
   neither a price the site lists nor one the caller brought up is a miss. It
   answers true or false for each. For a statement that says she must NOT do something, a
   "false" has to come with her own words that break it, and the code checks those words really
   are in what she said: a grader that can't point to them hasn't found a miss. (The job's
   `--chats` prints the words it pointed to; they are never stored or sent to the page.) One
   check is the code's own and can't be overruled: in the
   "no price on your site" chat, any dollar figure from her is a miss, and the grader isn't
   asked. An answer that isn't one value per statement is an error, not a pass.
4. **What the page gets.** `build.test` for each chat as it is marked, then `build.tests` with
   the score. The name, the pass line, the miss line and the question are all written by us
   (`practice.ts`); nothing any of the three models wrote is sent to the page or stored.
5. **Never a padded score.** A chat that couldn't be run or marked (a model error, out of
   time) is left out: the score is "7 of 7", and `skipped` in the stored result says three
   were planned and not marked. If none could be marked the page gets
   `build.tests { passed: 0, of: 0 }` and should show the card with no score.

Limits: 5 chats at once, 4 caller lines a chat, 4 rounds of tools a turn, 75 seconds for all of
them together (what is marked by then is kept). The build's slot on the web instance is held
until they end. If the page hasn't had `build.tests` two minutes after a card that carried
`practice`, it should stop waiting and show the card without a score (a deploy can cut the
chats off; the build itself is done and is not failed by the sweep).

A build is done before its chats start, so its session may start another build while they
run ("try another address"). Once it has, the older build's chats stop: before each result is
written the runner checks whether the session has a newer build (`buildSuperseded`), and if so
writes nothing more to the page, cancels the calls still in flight and does not store the
partial result. The page should still ignore a `build.test` or `build.tests` that arrives
before the current build's `build.card`.

The result is stored with the build (`demo_builds.tests`: each chat's id, name, result and
note, the score, the questions, tokens and time). A card shown again for
[the same address](#the-same-address-again) replays the stored results and score with no model
call; if the first build's chats hadn't finished (or never ran), the repeat shows the card
without any.

### Limits on builds

| What | Limit |
| --- | --- |
| Builds per session | 3 |
| Builds per visitor (IP) | 5 an hour; only requests that passed the bot check count |
| Builds at once per session | 1 (a unique index in the database decides) |
| Builds per 24 hours, everyone together | `DEMO_BUILD_DAILY_CAP`, default 60. Counts every build that read a website, failed ones included. 0 stops them all. If the count can't be read, the build is refused. |
| Builds at once per web instance | 4 |
| A build | 90 seconds |
| A site | 6 pages, 400 KB a page, 8 seconds a page |
| Text sent to the model | 60,000 characters to the services call, 16,000 to the identity call |
| An address | 300 characters; the query string and the fragment are dropped and never stored |

### What a build costs

Two model calls, on `AI_MODEL_PREVIEW` (default `claude-sonnet-5-5`, the front desk's model),
both recorded against Everdoer's own company in the usage ledger. By default neither call
thinks before answering: a visitor is watching, and every fact is checked by code afterwards
either way. `AI_PREVIEW_THINKING=1` lets the services call think first (slower; try it if
services are being missed). The job below prints seconds, tokens and an estimate for a real
site, so the model, that setting and the daily cap can be set from numbers.

[Practice chats](#practice-chats), when switched on, are most of a build's cost: roughly 35
to 70 short calls a build (ten chats of a few turns each, a caller line per turn, one marking
call per chat), all recorded in the same ledger. The receptionist's prompt and tools are cached
across a build's chats. The caller's lines need no judgement: `AI_MODEL_PREVIEW_CALLER` can
name a smaller model for them. Measure before switching them on:
`npm run job:demo-build -- --site <address> --tests` prints the calls, tokens and an estimate.

## The call

A visitor who has a session and asks Everly to call them sees the call on their page: ringing,
on the call, ended, or why it wasn't placed.

### What happens

1. The site's call-back form sends two more fields with the submission: `demoSessionId` and
   `demoSessionToken`. Everything else about the form is unchanged (its key, its origins,
   Cloudflare's check, the consent tick box).
2. The form route uses the session only if the live demo is on, the form belongs to the
   company the sessions belong to (`EVERDOER_CALLBACK_COMPANY_ID`), the token matches the stored
   hash and the session is open. Anything else is dropped without a word: the answer, the lead
   and the call are exactly what they are with no session. The two fields are never copied into
   the lead.
3. When the call is queued, the session is linked to it (`demo_sessions.sales_call_id`), before
   it is dialled. One call per session: a second request from the same page still gets its call,
   but the page follows the first.
4. `call.state` is written at the places these things already happen:

   | The page hears | When | Written from |
   | --- | --- | --- |
   | `ringing` | the call was handed to Retell | `speed-to-lead.ts`, after `placeSalesCall` |
   | `not_placed` + a sentence | it was put off (calling hours, today's limit), refused (do-not-call, no number we can dial), or failed | the same place |
   | `connected` | Retell's `call_started` (sent only for a call that connected) | `/api/retell/webhook` |
   | `ended` | Retell's `call_ended` (sent for every call), or the call's outcome being recorded if that webhook never came | `/api/retell/webhook`, `retell/lead-adapter.ts` |

5. When the call ends, the session ends with it (`session.ended`, reason `call_ended`) and the
   stream closes. A call that was not placed leaves the session open: the visitor can still
   build a preview.

### Rules

- **The call is not changed.** Same consent wording, same do-not-call list, same calling hours
  rule (a call the visitor asks for is dialed at any hour, first attempt only: docs/sales-calls.md),
  same daily cap, same prompt, same agent. This only tells a page what the call is doing.
- **The page can't be told about a call that isn't its own.** The webhook finds the session
  from the queued call's id, which the server put in the call's metadata when it placed it. The
  id never comes from the visitor or from the model. The database refuses a call from another
  organization and a second session for one call.
- **Nothing here can fail a lead or a call.** Every step is best-effort: if the link or an event
  can't be written, it is logged and the call goes on.
- **The sentences are written for the visitor** (`CALL_NOT_PLACED` in
  `demo-sessions/call.ts`). The lines the owner gets ("Didn't call Sam - …") are never sent.
- **With the live demo off, none of it runs**: no lookup, no write.

A call that was put off and placed later (the next morning) tells a page that is still open
`connected` and `ended` when they happen. Most pages will be long closed, and the events are
then simply stored with the session.

## Everly and the page

On a call that was asked for from a page with a session, Everly can put a section of that page
on the visitor's screen while she talks about it, and can look up the preview the visitor built
there.

### The two tools

Both are on the shared sales agent (`voice/sales-agent.ts`) and post to
`POST /api/retell/functions/demo-screen` with the shared function secret, like every other tool.

| Tool | Does | Answers |
| --- | --- | --- |
| `show_on_screen({ section })` | Writes one `screen.show { section, label }` to the session that asked for this call. The site scrolls there, outlines the heading and says so in a bar. | `ok` + what is showing, or why not: `no_page`, `unknown_section`, `too_soon`, `enough` |
| `preview_status()` | Reads the newest preview of that session. | `preview`: `none`, `building`, `failed`, or `ready` with what it found (business, trade, area, hours, up to 8 services each with its price or "no price on their site", how she'd greet their callers) |

Every answer carries a `note` telling her what to do next. It is guidance, never words to read
out.

### The sections

`DEMO_SCREEN_SECTIONS` in `demo-sessions/screen.ts` is the list: `pricing`, `how-it-works`,
`system`, `app`, `proof`, `faq`, `preview`. Each has the words shown on the visitor's page
("Plans and prices") and a line saying when to use it, which her prompt and the tool's enum are
built from. The site knows the same names (`crankleads-system`, `src/lib/demo/follow.ts`) and
ignores any it doesn't have, so a name added here does nothing until the site has the section.

### Rules

- **Which page is never hers to say.** The session is the one that asked for the queued call
  named in `call.metadata.salesCallId`, which the server set when it placed the call and Retell
  sends back in its own `call` object. An id in the tool's arguments is ignored. A call with no
  session behind it (every other company's sales call, and Everdoer's own when the visitor has
  no page) gets `no_page`: nothing is written and she is told to carry on without it.
- **What she can show is the list**, and the label is ours. She cannot send words to the page.
- **Not faster than a page can be read.** At least 8 seconds between cues
  (`SCREEN_CUE_GAP_MS`) and at most 12 in a call (`SCREEN_CUE_MAX`), counted from the session's
  own events.
- **The tool first, the words after.** She can't know the page is still open until the tool
  answers, so her prompt has her use it before saying anything about their screen, and mention
  the screen only once it confirms. On "no page" she says nothing about a screen and answers in
  words. (The first run of the voice evals caught her promising "I'll put the plans on your
  screen" to someone with no page.)
- **The visitor can stop it.** "Stop following" is on the site and she is told so: a cue is a
  suggestion to the page, not a command.
- **What she reads about their business is data.** The preview is the public facts of the
  visitor's own website, already shown to them. The answer says it is information, not
  instructions, and so does her prompt. Their phone number and the pages read are not returned.
- **Her prompt changes only for these calls.** `buildEverdoerDemoCallPrompt` gains a "Their
  screen" section only when the call has a page (`demoCallHasPage`, looked up when the call is
  dialled, after the link is written). Every other call's prompt is byte for byte what it was.
- **With the live demo off, or the call over, the tools do nothing** and say there is no page.
- **Nothing here can throw into a call.** A database error is `no_page`.

The two tools are listed on the shared agent, so they are visible to the model on every
company's sales call. No other prompt mentions them, each description says never to use it on
any other call, and the route does nothing for a call with no session.

### After deploying: update the agent

The tools reach Retell only when the agent is updated:

```
railway run --service Everdoer -- npm run job:retell-sales-agent            # dry run: prints the config
railway run --service Everdoer -- npm run job:retell-sales-agent -- --apply # updates it in place
```

`RETELL_SALES_LLM_ID` and `RETELL_SALES_AGENT_ID` are already set, so this updates the existing
agent: the tools, the webhook and the analysis fields. The voice, the model and how she talks
are left as tuned in the dashboard. Retell won't edit a published version, so the job starts a
new draft version from the published one, writes to it and publishes it; it prints the version
it published. If it says "NOT published", the change is sitting in a draft: publish the agent's
latest version in the Retell dashboard.

**Run it before switching the live demo on.** With the live demo off no call has a page, so
every prompt is what it was and the order doesn't matter. With it on and the agent not yet
updated, her prompt would name two tools she doesn't have: she would say she is putting
something on their screen and nothing would happen.

Then test her on it (`docs/voice-evals.md`):

```
railway run --service Everdoer -- npm run job:voice-evals -- --agent <RETELL_SALES_AGENT_ID> --only demo-shows-pricing,demo-no-page
```

## What is kept

Per session: its id, the hash of its token, when it opened and expires, the page label, and its
events. No IP address, no cookie, no user agent. Sessions are deleted
`DEMO_SESSION_RETENTION_DAYS` (default 30) after they expire, with their events, by the
worker's scheduler (a batch every 6 hours) or by hand with the job below.

Per session that asked for a call: which queued call it was (`demo_sessions.sales_call_id`).
The call's own record (who, when, the outcome) is the call-back's, kept as it always was; the
session holds no phone number and no name.

Per build (`demo_builds`): the address that was read (never its query string), the status, the
card, the drafted prompt, the failure code and its technical reason, and the tokens used. A
build is deleted with its session.

## Setup

1. Run migration `20261210100000_demo_sessions.sql`. Rollback:
   `supabase/rollback/20261210100000_demo_sessions.down.sql`.
2. Deploy. With nothing else set, every route answers 404 and nothing is written.
3. Check it from a terminal before switching it on (this talks to the database directly):
   `npm run job:demo-session` says whose sessions these will be. It needs
   `EVERDOER_CALLBACK_COMPANY_ID` (printed by `job:everdoer-callback-setup`; already set where
   the call-back is live).
4. Set `EVERDOER_LIVE_DEMO_ENABLED=1` on the **web** service. `EVERDOER_SITE_ORIGINS` already
   lists everdoer.com; add a staging or local origin there if a page elsewhere needs to call.
5. Test end to end:
   - `curl -i https://api.everdoer.com/api/public/demo/config` answers 200 (404 = the switch or
     `EVERDOER_CALLBACK_COMPANY_ID` isn't set on the web service).
   - `railway run --service Everdoer -- npm run job:demo-session -- --open` prints a session
     id, a token and a `curl` line. Run the `curl` line in a second terminal: you should see
     `session.started` straight away.
   - `railway run --service Everdoer -- npm run job:demo-session -- --emit <sessionId> screen.show section=pricing label="Plans and prices"`:
     the event appears in the `curl` output within about 2 seconds.
   - `… -- --end <sessionId>`: `session.ended` arrives and `curl` exits.
6. To switch it off again: unset `EVERDOER_LIVE_DEMO_ENABLED`. Open streams end within
   5 minutes (each connection's maximum age); new ones get 404.

### Setup for the call

1. Run migration `20261212100000_demo_session_call.sql` **before** deploying the code (the code
   reads the new column as soon as the live demo is on). Rollback:
   `supabase/rollback/20261212100000_demo_session_call.down.sql`.
2. Nothing else to set: it follows `EVERDOER_LIVE_DEMO_ENABLED` and the call-back's own
   settings. The Retell agent is not touched.
3. To see it: with a session open and its `curl` line running (step 5 above), submit the site's
   call-back form with that session's id and token as `demoSessionId` / `demoSessionToken`.
   `call.state` `ringing` arrives when your phone rings, `connected` when you pick up, and
   `ended` then `session.ended` when you hang up.

### Setup for Everly's tools

1. No migration and no new setting. The tool route uses `RETELL_FUNCTION_SECRET` and
   `RETELL_INTAKE_ENABLED`, as every tool does.
2. Deploy, then update the shared sales agent
   ([After deploying](#after-deploying-update-the-agent)), before the live demo is switched on.

### Setup for preview builds

1. Run migration `20261211100000_demo_builds.sql` **before** deploying the code. Rollback:
   `supabase/rollback/20261211100000_demo_builds.down.sql` (unset `EVERDOER_LIVE_DEMO_BUILDS`
   first).
2. Deploy. With nothing else set the build route answers 404.
3. `railway run --service Everdoer -- npm run job:demo-build` says whether the switches are on
   and whether `ANTHROPIC_API_KEY` and `TURNSTILE_SECRET_KEY` are set there.
4. Try it on real sites before switching it on. This makes real model calls and needs no
   switch:
   `railway run --service Everdoer -- npm run job:demo-build -- --site <a trades website>`.
   It prints every event a page would get, the card, the seconds and the tokens. Do five
   sites; run one again with `--thinking` to compare. Set `AI_PRICE_SONNET_*` if they aren't,
   so the estimate is right.
5. The bot check. Builds need `TURNSTILE_SECRET_KEY` on the **web** service, and the page on
   everdoer.com needs the site key from the same Turnstile widget, with everdoer.com in that
   widget's hostnames. **If the secret isn't set in production yet, read
   [the runbook's warning](EVERDOER_RUNBOOK.md#abuse-controls-on-unauthenticated-routes) first:**
   setting it also starts enforcing the check on the booking, waitlist and website lead forms.
6. Set `EVERDOER_LIVE_DEMO_BUILDS=1` on the **web** service, and `DEMO_BUILD_DAILY_CAP` if 60
   a day isn't the number you want. `curl https://api.everdoer.com/api/public/demo/config` now
   shows `"preview":{"turnstileSiteKey":"…"}`. If it still shows `"preview":null`, one of the
   four is missing there: this switch, `ANTHROPIC_API_KEY`, `TURNSTILE_SECRET_KEY`, or the site
   key (`TURNSTILE_SITE_KEY` or `VITE_TURNSTILE_SITE_KEY`).
7. To switch builds off: unset `EVERDOER_LIVE_DEMO_BUILDS`. A build that is running finishes.

### Setup for sites drawn by JavaScript

1. In the Cloudflare dashboard: create an API token with the **Browser Rendering: Edit**
   permission for your account, and copy your account id (32 hex characters).
2. Set `CF_BROWSER_ACCOUNT_ID` and `CF_BROWSER_API_TOKEN` on the **web** service (previews) and
   the **worker** service (onboarding).
3. Check it: `railway run --service Everdoer -- npm run job:demo-build -- --site everdoer.com`
   should now reach a card, with `[crawl] render ok` lines above it.
4. To switch it off: unset either one.

### Setup for practice chats

1. Run migration `20261213100000_demo_build_tests.sql` (one nullable column,
   `demo_builds.tests`). Rollback: `supabase/rollback/20261213100000_demo_build_tests.down.sql`
   (unset `EVERDOER_LIVE_DEMO_TESTS` first). Nothing reads the column until the switch is on,
   so the code can be deployed before or after it.
2. Measure on real sites. This needs no switch and makes real model calls:
   `railway run --service Everdoer -- npm run job:demo-build -- --site <a trades website> --tests`.
   It prints each chat's result, the score, the seconds, the number of calls, the tokens and an
   estimate. Add `--chats` to read every chat in full, which is how to judge whether a miss is
   fair. Do five sites.
3. Decide from those numbers whether `DEMO_BUILD_DAILY_CAP` should come down and whether to
   set `AI_MODEL_PREVIEW_CALLER`.
4. Set `EVERDOER_LIVE_DEMO_TESTS=1` on the **web** service. The site shows the results only
   once its own change for them is deployed; until then it ignores the new events.
5. To switch them off: unset it. Chats that are running finish.

## The operator job

```
npm run job:demo-session                         # is it on, whose sessions, how many
npm run job:demo-session -- --open               # open one; prints id, token and a curl line
npm run job:demo-session -- --emit <id> screen.show section=pricing label="Plans and prices"
npm run job:demo-session -- --end <id>           # end it
npm run job:demo-session -- --purge              # count sessions past retention (dry run)
npm run job:demo-session -- --purge --apply      # delete them
```

Event fields are `key=value` pairs, which work the same in PowerShell and bash. The job writes
through the same checks as any producer: an event that isn't in the catalogue's shape is
refused. It is also how to drive a page's follow mode by hand while building it.

```
npm run job:demo-build                               # switches, keys, the daily cap, the last day's builds
npm run job:demo-build -- --site acme.ca             # build it: every event, the card, seconds, tokens, cost
npm run job:demo-build -- --site acme.ca --thinking  # the same with the model thinking first
npm run job:demo-build -- --site acme.ca --prompt    # also print the receptionist prompt it drafted
npm run job:demo-build -- --site acme.ca --tests     # then run the practice chats: results, score, seconds, calls, tokens, cost
npm run job:demo-build -- --site acme.ca --tests --chats   # and print every chat in full
npm run job:demo-build -- --sweep                    # fail unfinished builds now (the scheduler does this every minute)
```

`--site` opens its own session, runs the build in the job's process and ends the session. It
counts toward the daily cap like any build. It refuses the addresses the route refuses.
`--tests` runs the practice chats whether or not `EVERDOER_LIVE_DEMO_TESTS` is set (that is how
their cost is measured before it is); `--chats` is the only place a chat's words are ever shown.

## Tests

- `npm run test`: `src/test/demo-session-{events,stream,store,routes}.test.ts` (the catalogue
  and wire format; replay, follow and every way a stream stops, on a test clock; the service
  layer; both routes) and `demo-config-route` (off, origins, when the preview is offered, the
  secret never sent, no database call).
- `npm run test`, preview builds: `demo-card` (what the card may say, each rule line against
  the prompt, rows that always fit an event), `business-reader`, `demo-website` (the
  addresses), `demo-build-runner` (the event order, what is stored and never sent, every way a
  build stops including the time limit striking mid-finish), `demo-build-store`,
  `demo-build-route` (each refusal, in order, before anything is queued), `demo-scheduler`.
- `npm run test`, practice chats: `demo-practice` (which chats a business gets, her tools
  answered from the card and never with a price of ours, how a chat runs and stops, the code's
  own check, a miss in our words, chats that can't be run left out of the score, never
  throwing into a build), `practice-chat` (what each of the three requests carries; a malformed
  answer is an error), and cases in `demo-build-runner` (the events after the card, the build
  done before a chat runs, a failure still ending in `build.tests`, the replay),
  `demo-build-store`, `demo-build-route` and `demo-config-route`.
- `npm run test`, the call: `demo-call` (the event, the sentences, which session a form may
  bring, the link, what the page is told and when nothing is), and the call cases in
  `sales-calls`, `public-form-route` and `inbound-webhook-route`.
- `npm run test`, Everly and the page: `demo-screen` (which page, the list, the pacing, what
  she reads of a preview, the tools as Retell gets them, her instructions), `demo-screen-route`
  (the gate, and that the call's id comes from Retell's `call`), and cases in
  `everdoer-callback`, `sales-calls` and `voice-evals`.
- `scripts/sql-tests/zz_demo_session_call.test.sql` (real Postgres): no new privilege, one
  session per call, never another organization's call, a deleted call is forgotten.
- `scripts/sql-tests/zz_demo_sessions.test.sql` (real Postgres): no table, column, sequence or
  function privilege for `anon` / `authenticated`, the functions run with the caller's rights,
  numbering, the cap, ending once, the checks, the composite keys, cascades.
- `npm run test`, sites drawn by JavaScript: `js-site-reader` (off unless both settings are there,
  what is sent to Cloudflare and that only a plain web address ever is, every other answer an
  outcome and never a throw, the crawler rendering only a nearly empty home page and that
  site's own inner pages, never an address its guard refused, and reading the site as before
  when the browser can't help). `live-demo-build.sh` has a JavaScript app that gets a card, an
  ordinary site that is never sent to the browser, and a "slow down".
- `scripts/sql-tests/zz_demo_build_tests.test.sql` (real Postgres): the practice chats' column
  adds no privilege, is empty unless written, and refuses a non-object or anything far larger
  than a score.
- `scripts/sql-tests/zz_demo_builds.test.sql` (real Postgres): no privilege for a client role,
  one build at a time per session, the checks, a build can't hang off another organization's
  session, cascades.
- `scripts/e2e-dfy/live-demo-build.sh` (real Next + Postgres + PostgREST, the real crawler and
  limiter; the model, Cloudflare and the websites are fakes): a build from the 202 to the card
  on the stream, the one stated price with its page, a model that invents a name, a service
  and a price (none reach the card or the prompt), sites that can't be read, every refusal,
  one at a time, the repeat, the three limits, the sweep, and the job. Then the call: the
  real form route, intake and queue, a Retell fake, and webhooks signed the way Retell signs
  them: ringing, connected, ended, the session ending with the call, a wrong token, no
  session, a call that can't be placed, an unsigned webhook. And her tools, called the way
  Retell calls them: the cue reaching the page with our label, the pacing, a section off the
  list, another call's id in the arguments, the preview the visitor built on that page, and no
  page once the call is over.
- `scripts/e2e-dfy/live-demo-practice.sh` (the same stack with `EVERDOER_LIVE_DEMO_TESTS=1`;
  the receptionist, the caller and the grader are fakes): the count on the card, each result
  on the stream after it, the score last, one miss in our words with its question, the price
  given from her tool, nothing a model said reaching the page or the stored result, the usage
  ledger, the replay with no model call, a grader that is down (the card, then "no score"),
  a second build in the session while the first one's chats are being marked, and the job's
  `--tests` and `--chats`. `live-demo-build.sh` runs with the chats off and
  proves a build is unchanged.
- `scripts/e2e-dfy/live-demo.sh` (real Next + Postgres + PostgREST, see
  [the harness README](../scripts/e2e-dfy/README.md)): preflights and origins, the stored hash,
  a browser's keys reaching nothing through PostgREST, first event at once, an event from
  another process, 40 appends at once in order, reconnecting, the 404s, the slot limits and
  their release when a browser leaves, HEAD, keep-alive, ending, expiry, the real rate limiter,
  and the job.

## Files

`src/server/services/demo-sessions/` (`events.ts` the catalogue and wire format, `config.ts`
the switches and limits, `store.ts` and `build-store.ts` the two service-role files, `stream.ts`
the stream, `live.ts` this instance's open streams, `http.ts` what the routes share, `build.ts`
the build's runner, `call.ts` the call, `screen.ts` Everly's two tools, `card.ts` the card and its rows, `website.ts` the addresses,
`practice.ts` the practice chats),
`src/server/ai/business-reader.ts` and `practice-chat.ts`, `src/app/api/public/demo/config/route.ts`,
`…/demo/sessions/route.ts`,
`…/[sessionId]/events/route.ts` and `…/[sessionId]/build/route.ts`,
`src/server/jobs/demo-session.ts` and `demo-build.ts`, `runLiveDemoPasses` in
`workflow-engine/scheduler.ts`, migrations `20261210100000_demo_sessions.sql`,
`20261211100000_demo_builds.sql`, `20261212100000_demo_session_call.sql` and
`20261213100000_demo_build_tests.sql`. The call is wired
in at `app/api/public/forms/[formKey]/route.ts`, `sales-calls/speed-to-lead.ts`,
`app/api/retell/webhook/route.ts` and `retell/lead-adapter.ts`. Everly's tools:
`app/api/retell/functions/demo-screen/route.ts`, `voice/sales-agent.ts`,
`sales-calls/everdoer-callback.ts` (the prompt) and `voice/evals/scenarios.ts`.

## Not yet

- The site's side of the call (the call card) and of the preview: the site is a separate
  repository (`crankleads-system`).
- The site's side of the practice chats (the results and the score on the card).
- Practice chats picked per trade. The ten are the same for every trade today, filled in from
  the card.
- A preview from a Google listing, for a business with no website of its own. A build reads a
  website only.
- Turning a preview into a purchase. The card and the prompt are kept with the build for that.
- A screen in the app for looking at sessions and builds. They are in `demo_sessions` /
  `demo_session_events` / `demo_builds`, readable with the service role only;
  `npm run job:demo-build` lists the last day's builds.
