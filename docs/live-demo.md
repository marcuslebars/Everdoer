# Live demo: sessions and the event stream

A visitor on everdoer.com can watch things happen on the page while they happen on our side:
Everly bringing the pricing section into view while she is on the phone with them, and later a
preview of their own receptionist being built from their website. This doc covers the part every
one of those needs: a **session** for the visitor, a log of **events** the server writes to it,
and one **stream** the page reads them from.

The plan for the whole feature, PR by PR, is [tasks/TASK_29_LIVE_DEMO.md](tasks/TASK_29_LIVE_DEMO.md).
What is live today is this foundation and one kind of event, the screen cue (`screen.show`).
Nothing on everdoer.com uses it yet.

## How it works

1. The page opens a session: `POST /api/public/demo/sessions`. It gets back a session id and a
   token, once. The page keeps both for the tab.
2. The page reads `GET /api/public/demo/sessions/{id}/events` with the token. The answer is a
   long response of Server-Sent Events: everything written so far, then each new event as it is
   written.
3. The server writes events with `appendDemoEvent(sessionId, type, payload)`
   (`services/demo-sessions/store.ts`). Today only the operator job does; the call and the
   preview build will.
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
| `session.ended` | `{ reason }` | ending the session | Last event. `reason` is `call_ended`, `operator`, …, or `expired` when the session ran out of time (that one is sent, not stored, and has no number). |

On the wire each event is one SSE message:

```
id: 7
event: screen.show
data: {"seq":7,"type":"screen.show","at":"2026-12-10T15:00:00.000Z","data":{"section":"pricing","label":"Plans and prices"}}
```

plus a `retry: 3000` line at the start and a `: ping` comment every 15 seconds of quiet.

## The routes

Both are public (no login), switched off unless `EVERDOER_LIVE_DEMO_ENABLED=1`, and callable
from a browser only by the sites in `EVERDOER_SITE_ORIGINS` (CORS, never with credentials).

**`POST /api/public/demo/sessions`** with an optional `{ "source": "home" }` (a short label for
the page, never an address) → `201 { data: { sessionId, token, expiresAt, eventsPath } }`.

**`GET /api/public/demo/sessions/{id}/events`** with `Authorization: Bearer <token>` and,
when reconnecting, `Last-Event-ID: <n>` (or `?after=<n>`) → `200 text/event-stream`. No token, a
wrong token and an unknown session are the same 404.

What a page should do:

- Open a session when the visitor starts something live (asks for the call, starts a preview),
  not on page load.
- Read the stream with `fetch` and a reader. Keep the last `id` seen. When the connection
  closes without a `session.ended`, wait the `retry` time and reconnect with `Last-Event-ID`.
- Stop for good on `session.ended`, and on a 404 (the session is gone: open a new one if the
  visitor starts again).
- Show `label` as text, never as HTML.
- If either route answers 404 on the first call, the feature is off: hide the live parts.

## Limits

| What | Limit |
| --- | --- |
| Sessions opened | 12 per 10 minutes per visitor (IP), 600 per hour in total |
| Streams opened | 60 per 10 minutes per visitor, 120 per 10 minutes per session |
| Streams open at once | 3 per session, 6 per visitor, 100 per web instance |
| Events in a session | 500 (ending a session always fits) |
| An event's payload | 3,500 bytes (the database refuses over 4,000) |
| Request body | 2 KB |
| A session | open for `DEMO_SESSION_TTL_MINUTES` (default 120) |
| A stream connection | 5 minutes, then the page reconnects |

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

## What is kept

Per session: its id, the hash of its token, when it opened and expires, the page label, and its
events. No IP address, no cookie, no user agent. Sessions are deleted
`DEMO_SESSION_RETENTION_DAYS` (default 30) after they expire, with their events, by the
worker's scheduler (a batch every 6 hours) or by hand with the job below.

## Setup

1. Run migration `20261210100000_demo_sessions.sql`. Rollback:
   `supabase/rollback/20261210100000_demo_sessions.down.sql`.
2. Deploy. With nothing else set, both routes answer 404 and nothing is written.
3. Check it from a terminal before switching it on (this talks to the database directly):
   `npm run job:demo-session` says whose sessions these will be. It needs
   `EVERDOER_CALLBACK_COMPANY_ID` (printed by `job:everdoer-callback-setup`; already set where
   the call-back is live).
4. Set `EVERDOER_LIVE_DEMO_ENABLED=1` on the **web** service. `EVERDOER_SITE_ORIGINS` already
   lists everdoer.com; add a staging or local origin there if a page elsewhere needs to call.
5. Test end to end:
   - `railway run --service Everdoer -- npm run job:demo-session -- --open` prints a session
     id, a token and a `curl` line. Run the `curl` line in a second terminal: you should see
     `session.started` straight away.
   - `railway run --service Everdoer -- npm run job:demo-session -- --emit <sessionId> screen.show section=pricing label="Plans and prices"`:
     the event appears in the `curl` output within about 2 seconds.
   - `… -- --end <sessionId>`: `session.ended` arrives and `curl` exits.
6. To switch it off again: unset `EVERDOER_LIVE_DEMO_ENABLED`. Open streams end within
   5 minutes (each connection's maximum age); new ones get 404.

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

## Tests

- `npm run test`: `src/test/demo-session-{events,stream,store,routes}.test.ts` (the catalogue
  and wire format; replay, follow and every way a stream stops, on a test clock; the service
  layer; both routes).
- `scripts/sql-tests/zz_demo_sessions.test.sql` (real Postgres): no table, column, sequence or
  function privilege for `anon` / `authenticated`, the functions run with the caller's rights,
  numbering, the cap, ending once, the checks, the composite keys, cascades.
- `scripts/e2e-dfy/live-demo.sh` (real Next + Postgres + PostgREST, see
  [the harness README](../scripts/e2e-dfy/README.md)): preflights and origins, the stored hash,
  a browser's keys reaching nothing through PostgREST, first event at once, an event from
  another process, 40 appends at once in order, reconnecting, the 404s, the slot limits and
  their release when a browser leaves, HEAD, keep-alive, ending, expiry, the real rate limiter,
  and the job.

## Files

`src/server/services/demo-sessions/` (`events.ts` the catalogue and wire format, `config.ts`
the switch and limits, `store.ts` the only service-role file, `stream.ts` the stream, `live.ts`
this instance's open streams, `http.ts` what the routes share),
`src/app/api/public/demo/sessions/route.ts` and `…/[sessionId]/events/route.ts`,
`src/server/jobs/demo-session.ts`, the purge call in `workflow-engine/scheduler.ts`, migration
`20261210100000_demo_sessions.sql`.

## Not yet

- Anything on everdoer.com that uses it (the site is a separate repository).
- Events from Everly's call, the preview build and the practice chats: see the plan.
- A screen in the app for looking at sessions. They are in `demo_sessions` /
  `demo_session_events`, readable with the service role only.
