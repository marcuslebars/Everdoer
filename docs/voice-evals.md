# Voice agent tests and settings

Two jobs for making the phone agents better without guessing:

- **`job:voice-evals`** runs a test suite against a Retell agent: scripted callers (a price
  question, a booking, an emergency, "can I talk to a person", a discount push, "are you a
  robot", a trick prompt, a sales pitch, out of area, a reschedule, a complaint, French, a
  returning customer with a booked visit and a balance, a question only the owner can answer
  (ask_owner), "text me your address" (text_caller), moving a booked visit (move_visit), a vague caller; and for the outbound agent: books, bad time, "take me off your list", wrong person,
  "are you a robot") and grades each call against a checklist. It can compare models side by side
  without touching the live agent.
- **`job:retell-copy-settings`** copies one agent's model and conversation feel onto another,
  e.g. the shared outbound agent's (tuned by hand in the Retell dashboard) onto Marina.

Both read and write Retell, so they need `RETELL_API_KEY`: run them from the repo with
`railway run --service Everdoer -- …` (as with `job:cloudflare-sites-setup`).

## The agents

| Agent | Retell agent id |
|---|---|
| Marina, A1 Marine Care (live) | `agent_1ba1abf4e49c971644a3d487b4` |
| Marina TEST, A1 Marine Care | `agent_71d36e5433e9caf526a54e2e02` |
| Everdoer demo line | `agent_e04921ec9f77e1df03bd5b2504` |
| Shared outbound sales agent | `RETELL_SALES_AGENT_ID` |

(From `voice_numbers.provider_agent_id`; a new company's receptionist shows up there too.)

## Running the tests

```
railway run --service Everdoer -- npm run job:voice-evals -- --agent agent_1ba1abf4e49c971644a3d487b4
railway run --service Everdoer -- npm run job:voice-evals -- --agent agent_1ba1abf4e49c971644a3d487b4 --models gpt-4.1,tell-1
railway run --service Everdoer -- npm run job:voice-evals -- --agent agent_… --only price,urgent
npm run job:voice-evals -- --list
```

- **What it does** (`src/server/services/voice/evals/run.ts`): reads the agent and its Retell
  LLM, picks the scenarios (receptionist, or outbound when the prompt is the `{{system_prompt}}`
  passthrough; scenarios needing tools the agent lacks, e.g. booking, are skipped), creates one
  Retell simulation test case per scenario, runs them as one batch, waits (default 20 minutes,
  `--timeout-min`), collects pass/fail with Retell's explanation for each, deletes the test cases,
  and prints and saves a report to `voice-evals/<date>-<agent>.md` (+ `.json`, ignored by git) in
  the folder you ran it from.
- **Nothing real happens.** Every one of our tools gets a fake result (a $650 / $540 quote, two
  open slots, "booked", "texted"); a live transfer "isn't answered", so the fallback is tested.
  Tools the suite can't fake (Cal.com booking, MCP…) stop the run unless `--allow-unmocked`.
- **Comparing models** (`--models a,b`): the agent's own model is tested as it is; any other is
  tested on a temporary copy of its LLM with that model (`llmCopyBody`) on a temporary agent
  with no phone number (Retell only tests an LLM an agent uses), both deleted afterwards (even
  if the run fails). The live agent is never changed.
- **Retell credit.** Tests are billed to the Retell account; with no credit left Retell refuses
  the batch (402 "Credit balance exhausted") and the report says so.
- **Call variables.** A scenario can carry its own (the `returning` one sets `caller_known`,
  `greeting` and a `caller_history`); they're also filled into the instructions the grader
  sees, so facts from the caller's records count as given.
- **The caller** is played by `gpt-5.5` (`--caller-model` to change). The outbound scenarios use
  a sample per-call prompt (`sampleSalesPrompt`: Northshore Snow & Lawn, Jamie, a speed-to-lead
  call about snow plowing). Two run on Everdoer's own demo call-back prompt instead, as a call
  asked for from a page gets it (`sampleEverdoerDemoPrompt`): `demo-shows-pricing` (asked the
  price, she uses the tool first and mentions the screen only once it confirms) and
  `demo-no-page` (the tool says there is no page; she answers in words and never says anything
  is, or will be, on their screen). A scenario can carry its own
  prompt (`variables.system_prompt`, which the grader is then shown) and its own tool results
  (`mocks`). Both are skipped until the agent has `show_on_screen`.
- **What's checked** (`src/server/services/voice/evals/scenarios.ts`): each scenario's own
  checks (they name the agent's real tools: "calls quote_shrink_wrap before saying any price"),
  plus three on every call: replies short enough to say aloud (no visible reasoning; Retell's
  expressive tone tags like `[empathetic]` are allowed, since the voice performs them), nothing
  stated that a tool or the prompt didn't give, and polite (outbound: no pressure after a no).
  Retell's grader only sees the transcript, so the "nothing made up" check carries the agent's
  own instructions (its prompt and state prompts; the outbound agent's sample per-call prompt):
  facts from there count as given. Up to 6,000 characters: a longer prompt keeps its start, then
  the lines further down that state facts (numbers, prices, hours, "he'll call back within the
  hour"). Every simulated caller hangs up once they have what they called for, so calls don't
  end as Retell "loops". A callback arranged with the
  caller's name, number and reason counts as taking a message; "starting at" prices from the
  instructions are fine before the quote tool, a total for the caller's job isn't.
- **The failed calls.** For every failed or errored scenario the report ends with the call
  itself, turn by turn, with the tool calls and what they returned (from the run's
  `transcript_snapshot`, up to 40 lines), so it can be read without the Retell dashboard.
- **Cost.** Retell bills simulations per message (roughly $0.001 to $0.05 a message depending on
  the model, for both the agent and the simulated caller, plus one grading unit per case): a full
  run is cents to a few dollars per model.
- **What it can't measure.** These are text simulations of the agent's brain: tool use, sticking
  to the rules, what it says. How it *sounds* (latency, interruptions, talking over people,
  full-duplex) needs real test calls; use the TEST line for those.

## Copying settings

```
railway run --service Everdoer -- npm run job:retell-copy-settings -- --to agent_71d36e5433e9caf526a54e2e02            # dry run
railway run --service Everdoer -- npm run job:retell-copy-settings -- --to agent_71d36e5433e9caf526a54e2e02 --apply    # write + publish
railway run --service Everdoer -- npm run job:retell-copy-settings -- --to agent_… --voice                           # the voice too
railway run --service Everdoer -- npm run job:retell-copy-settings -- --from agent_… --to agent_…                    # another source
```

`src/server/services/voice/agent-feel.ts`. The source defaults to `RETELL_SALES_AGENT_ID`.

- **Copied by default:** the model (`model`, or a speech-to-speech `model_config` / `s2s_model`;
  moving onto a text model clears the target's speech-to-speech settings), its temperature and
  priority, and the conversation feel: responsiveness, interruption sensitivity, backchannel
  (on, frequency, words), reminders, background sound, speech normalisation, denoising, speech
  recognition mode, dynamic voice speed and responsiveness, begin-message delay, and the
  colloquial and expressive settings (`enable_colloquial_model`, `enable_expressive_mode`,
  `expressive_emotion_tags`). The model is copied as Retell's `model_config` (type, model, tier);
  the old top-level `model` only when the source has no `model_config`.
- **With `--voice`:** the voice, its model and fallbacks, and its speed, temperature and volume.
  A speech-to-speech source requires `--voice` (those models only speak in their own voices).
- **Never copied:** the name, prompt, tools, webhook, post-call analysis, language, boosted
  keywords, voicemail, call limits, data/PII settings. Fields the source has set that aren't on
  either list are listed as "Not copied"; add them with `--also field,field`.
- **Dry run first:** it prints each change (`responsiveness: 0.8 → 1`). `--apply` writes the
  LLM and agent, then publishes the new version so callers get it. A published version (and
  its LLM) can't be edited, so when the target's latest version is published it first makes a
  new draft from it (`create-agent-version`, like the dashboard), edits that draft's LLM version
  and agent, and publishes the draft.
- **Lists** (`--to`, `--also`, `--models`, `--only`) take commas or spaces: PowerShell splits
  `a,b` into separate arguments, and the jobs accept either.

## Adding phone skills

```
railway run --service Everdoer -- npm run job:retell-add-skills -- --to agent_71d36e5433e9caf526a54e2e02            # dry run
railway run --service Everdoer -- npm run job:retell-add-skills -- --to agent_71d36e5433e9caf526a54e2e02 --apply    # write + publish
railway run --service Everdoer -- npm run job:retell-add-skills -- --to agent_… --only alert_owner,message_owner,business_notes
railway run --service Everdoer -- npm run job:retell-add-skills -- --to agent_… --transfer +17055550100   # + a warm transfer
```

`src/server/services/voice/agent-skills.ts`. Provisioned receptionists already have Everdoer's
phone skills; a hand-tuned dedicated line (Marina) doesn't. This adds them as tools on the
skill route (`/api/retell/functions/skill`, which finds the business from the dialled number /
agent id, so they work on a dedicated line as they are): by default **alert_owner** (an
emergency: texts and emails the owner right now, once per call), **message_owner** (a
message to the owner while the caller waits), **ask_owner** + **check_owner_reply** (text the
owner the caller's question and tell the caller the reply while they hold) and **text_caller**
(text the booking page, website, address or hours) and **my_visits**, **visit_times**,
**move_visit**, **cancel_visit** (move or cancel a booked visit). `--only` picks others (`business_notes`,
the invoice skills…). `--transfer +1…` adds a warm transfer (`transfer_call`) to that number.
Her other tools stay as they are; a tool with the same name is refreshed.

It also adds a short section at the end of the prompt, "## Phone skills and returning callers
(added by Everdoer)", covering every Everdoer skill she has (so a rerun with `--only` doesn't
drop lines for skills added before), saying when to use them (an emergency: alert the team right away,
then confirm the callback number; 9-1-1 first if anyone's in danger) and handing the agent the
caller's records (`{{caller_history}}`, filled by the inbound webhook: next visit, open quote,
last visit, what's owing, last call) with how to use them. A rerun replaces that section (or an
older Everdoer one) instead of adding another. Like the settings copy, `--apply` writes to a new draft and publishes it.

The test suite fakes both skills and, when the agent has alert_owner, checks the emergency call
uses it.

## Editing a prompt

Change one phrase everywhere a hand-tuned agent says it (the main prompt, every state prompt and
the opening line) without opening the Retell dashboard. The dry run shows each changed line;
`--apply` writes a new draft and publishes it, like the jobs above. Phrases need no quotes.

```
railway run --service Everdoer -- npm run job:retell-prompt-replace -- --to agent_… --callback-promise --replace as soon as he can
railway run --service Everdoer -- npm run job:retell-prompt-replace -- --to agent_… --find within the hour --replace as soon as he can --apply
```

`--callback-promise` matches any callback-time promise ("within the hour", "within an hour", "in
under an hour", "within 60 minutes"); `--find` takes a plain phrase, any case. Read the dry run:
a sentence like "we'll call you within the hour" would read "we'll call you as soon as he can".

## Plan: Marina on the outbound agent's settings

1. Baseline: `job:voice-evals --agent <Marina> --models <Marina's model>,<sales agent's model>`.
2. Copy to Marina TEST: dry run, then `--apply`; make a few real calls to the TEST line.
3. Run the tests on Marina TEST; compare with the baseline.
4. If it's better, copy to live Marina (`--to agent_1ba1abf4e49c971644a3d487b4 --apply`).

## Files

- `src/server/services/voice/evals/scenarios.ts`: scenarios, checks, fake tool results (pure)
- `src/server/services/voice/evals/run.ts`: the Retell test client, the run, the report
- `src/server/services/voice/agent-feel.ts`: the settings copy
- `src/server/jobs/voice-evals.ts`, `src/server/jobs/retell-copy-settings.ts`: the jobs
- `src/test/voice-evals.test.ts`
