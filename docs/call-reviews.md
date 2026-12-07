# Reviewing every real call

After each finished AI call, Claude reads the transcript (with the tool calls and what they
returned) against what the business has told the AI, and grades it like the voice tests do. The
owner sees the calls that need a look in **Your AI → Calls to review** and gets one text on Monday
morning when there were any.

## What's reviewed (`services/call-reviews/review.ts → scheduleCallReviews`)

The scheduler, at most every 2 minutes, takes up to 3 calls per tick:

- `retell_calls` analyzed in the last 3 days, 15 s or longer, inbound or outbound;
- not the owner's own test calls (the caller is `companies.owner_phone_e164`);
- not already reviewed: each call is claimed with a `pending` row (unique per organization +
  call), so two workers never review the same call;
- at most 60 a day per business. A business can turn reviews off with
  `companies.ai_settings.callReviews = false`.

Calls with no transcript are `skipped`; a failed review is `failed` (with the error) and not
retried.

## The review (`ai/call-reviewer.ts`)

Model: `AI_MODEL_CALL_REVIEWS` (default the front-desk model; token usage is recorded like every
AI surface). The reviewer gets the business's facts (owner, hours, service area, address, price
list, policies: `businessFactsText`) and the transcript, and returns:

- **outcome**: booked, quoted, rescheduled, message taken, question answered, emergency, spam or
  wrong number, hung up, voicemail, other;
- **score** 1–5;
- **issues**: made up, wrong info, missed request, no follow-through, stuck or looping, rude or
  robotic, privacy (each with what happened and the AI's words);
- **fix**: one concrete change to the instructions or setup, or none.

It's told not to flag a fact it isn't sure is made up, and that hang-ups, spam, voicemail, taking a
message when the owner must decide, and tone tags aren't issues. The **verdict** is worked out in
code (`verdictFor`): bad for a 1–2 or a made-up / wrong-info / privacy issue; needs attention for
any other issue or a 3; otherwise good.

## What the owner sees

- **Your AI → Calls to review** (`components/your-ai/CallReviewsCard.tsx`): this week's count and
  average score, and the calls from the last 30 days that need a look (not yet marked reviewed),
  each with the score, what went wrong, the fix, and the call to read. Owners and admins can mark
  one reviewed. `GET/PATCH /api/organizations/[orgId]/companies/[companyId]/call-reviews`
  (`?transcript=<reviewId>` for one call), membership and company-in-org checked first.
- **The Monday text** (`sendWeeklyCallReviewTexts`, 8–11 am in the business's time zone): "Marina's
  week at A1 Marine Care: 34 calls reviewed, average 4.6/5. 2 to look at: Dana Lee: quoted a price
  not on your list; … Open Your AI → Calls to review." Only when calls needed a look; they're marked
  `notified_at`, so it's sent once.

Table `call_reviews` (migration `20261209100000_call_reviews.sql`, rollback in
`supabase/rollback/`): server-only writes; org members may read.
