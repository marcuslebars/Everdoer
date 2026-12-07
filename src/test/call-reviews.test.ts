/**
 * Reviewing every real AI call (docs/call-reviews.md): which calls get reviewed, the verdict,
 * what Your AI shows, marking one reviewed, and the Monday text.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const sendOwnerSms = vi.fn((..._a: unknown[]) => Promise.resolve({ status: "sent" as const }));
vi.mock("@/server/services/owner-channel/common", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/owner-channel/common")>()),
  sendOwnerSms: (...a: unknown[]) => sendOwnerSms(...a),
}));
vi.mock("@/server/services/usage", () => ({ recordAiUsageSafe: vi.fn(), recordUsageSafe: vi.fn() }));

import { callReviewSchema, REVIEW_JSON_SCHEMA, type CallReview } from "@/server/ai/call-reviewer";
import {
  businessFactsText,
  callReviewTranscript,
  dismissCallReview,
  listCallReviews,
  scheduleCallReviews,
  sendWeeklyCallReviewTexts,
  transcriptForReview,
  verdictFor,
  weeklyReviewText,
} from "@/server/services/call-reviews/review";
import type { BusinessFacts } from "@/server/services/sms-agent/facts";
import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

const ORG = "org-1";
const CO = "co-1";
const scope = { organizationId: ORG, companyId: CO };
// Monday Dec 7 2026, 9:30 EST.
const MON_930 = Date.parse("2026-12-07T14:30:00Z");

const transcriptWithTools = [
  { role: "agent", content: "Thanks for calling A1 Marine Care, this is Marina." },
  { role: "user", content: "How much to wrap a 24 foot boat?" },
  { role: "tool_call_invocation", name: "quote_shrink_wrap", arguments: '{"length_ft":24}' },
  { role: "tool_call_result", content: '{"total":"$480"}' },
  { role: "agent", content: "That's $480 before HST." },
];

function call(id: string, over: Record<string, unknown> = {}) {
  return {
    id: `row-${id}`, call_id: id, organization_id: ORG, company_id: CO, contact_id: "ct-1", direction: "inbound", event: "call_analyzed", duration_ms: 90_000,
    caller_phone_last10: "7055550123", start_timestamp: "2026-12-05T15:00:00Z", created_at: "2026-12-05T15:02:00Z", transcript: null,
    raw_payload: { call: { transcript_with_tool_calls: transcriptWithTools } }, ...over,
  };
}

let db: FakeDb;
function seed(calls: Array<Record<string, unknown>> = [call("c1")], company: Record<string, unknown> = {}) {
  db = createFakeDb(
    {
      companies: [{ id: CO, organization_id: ORG, name: "A1 Marine Care", timezone: "America/Toronto", owner_phone_e164: "+17055550100", ai_settings: {}, agent_persona: { name: "Marina" }, ...company }],
      organizations: [{ id: ORG, platform_brand: null }],
      contacts: [{ id: "ct-1", organization_id: ORG, company_id: CO, first_name: "Dana", last_name: "Lee" }],
      retell_calls: calls,
      call_reviews: [],
    },
    { call_reviews: [["organization_id", "call_id"]] },
  );
}

const facts = { businessName: "A1 Marine Care", ownerFirstName: "Marcus", hoursText: "Mon–Sat 8–6", serviceArea: "Midland and area", businessAddress: null, priceList: [{ label: "Shrink wrap", priceText: "$20 per foot" }], cancellationPolicy: null, quoteTerms: null } as unknown as BusinessFacts;
const goodReview: CallReview = { outcome: "quoted", score: 5, summary: "Dana asked for a wrap price and got a quote.", issues: [], fix: null };
const badReview: CallReview = { outcome: "quoted", score: 2, summary: "Dana asked for a price.", issues: [{ kind: "made_up", what: "Quoted $300 with no quote tool result.", quote: "It's $300" }], fix: "Tell Marina to use the quote tool before giving any price." };
const usage = { responseId: "msg_1", model: "claude-sonnet-5-5", usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 } };

beforeEach(() => {
  seed();
  sendOwnerSms.mockClear();
});

describe("the verdict", () => {
  it("bad for a 1–2 or a made-up / wrong / privacy issue; needs a look for any other issue or a 3", () => {
    expect(verdictFor({ score: 5, issues: [] })).toBe("good");
    expect(verdictFor({ score: 3, issues: [] })).toBe("needs_attention");
    expect(verdictFor({ score: 4, issues: [{ kind: "stuck_or_looping", what: "x", quote: null }] })).toBe("needs_attention");
    expect(verdictFor({ score: 4, issues: [{ kind: "made_up", what: "x", quote: null }] })).toBe("bad");
    expect(verdictFor({ score: 2, issues: [] })).toBe("bad");
  });

  it("reads the call with its tool calls, and the business's facts", () => {
    expect(transcriptForReview(call("c1"))).toEqual([
      "Agent: Thanks for calling A1 Marine Care, this is Marina.",
      "Caller: How much to wrap a 24 foot boat?",
      '[tool quote_shrink_wrap({"length_ft":24})]',
      '[→ {"total":"$480"}]',
      "Agent: That's $480 before HST.",
    ]);
    expect(transcriptForReview({ raw_payload: null, transcript: "Agent: Hi\nUser: Bye\n" })).toEqual(["Agent: Hi", "User: Bye"]);
    expect(businessFactsText(facts)).toBe("Owner: Marcus\nHours: Mon–Sat 8–6\nService area: Midland and area\nServices and prices:\n- Shrink wrap: $20 per foot");
  });
});

describe("reviewing calls", () => {
  const deps = (review: CallReview = goodReview) => ({ review: vi.fn(async () => ({ review, usage })), loadFacts: vi.fn(async () => facts) });

  it("reviews a finished call once, with the transcript and facts, and saves the result", async () => {
    const d = deps(badReview);
    expect(await scheduleCallReviews(db.client, MON_930, { force: true, deps: d })).toEqual({ reviewed: 1 });
    expect(d.review).toHaveBeenCalledWith(expect.objectContaining({ businessName: "A1 Marine Care", direction: "inbound", businessFacts: expect.stringContaining("Shrink wrap: $20 per foot") }));
    expect(db.tables.call_reviews[0]).toMatchObject({ call_id: "c1", status: "done", score: 2, verdict: "bad", outcome: "quoted", fix: badReview.fix, model: "claude-sonnet-5-5" });
    expect(await scheduleCallReviews(db.client, MON_930 + 60_000, { force: true, deps: d })).toEqual({ reviewed: 0 });
    expect(d.review).toHaveBeenCalledTimes(1);
  });

  it("skips the owner's test calls, short calls, old calls and businesses that turned it off", async () => {
    seed([call("owner", { caller_phone_last10: "7055550100" }), call("short", { duration_ms: 8_000 }), call("old", { created_at: "2026-11-20T15:00:00Z" })]);
    const d = deps();
    expect(await scheduleCallReviews(db.client, MON_930, { force: true, deps: d })).toEqual({ reviewed: 0 });
    seed([call("c1")], { ai_settings: { callReviews: false } });
    expect(await scheduleCallReviews(db.client, MON_930, { force: true, deps: d })).toEqual({ reviewed: 0 });
    expect(d.review).not.toHaveBeenCalled();
  });

  it("a failed review is tried once more, then left; no transcript is skipped", async () => {
    seed([call("c1"), call("empty", { raw_payload: {}, transcript: null })]);
    const d = { review: vi.fn(async () => { throw new Error("overloaded"); }), loadFacts: vi.fn(async () => facts) };
    await scheduleCallReviews(db.client, MON_930, { force: true, deps: d });
    expect(db.tables.call_reviews.find((r) => r.call_id === "c1")).toMatchObject({ status: "failed", error: "overloaded" });
    expect(db.tables.call_reviews.find((r) => r.call_id === "empty")).toMatchObject({ status: "skipped" });

    await scheduleCallReviews(db.client, MON_930 + 180_000, { force: true, deps: d });
    expect(d.review).toHaveBeenCalledTimes(2);
    expect(db.tables.call_reviews.filter((r) => r.call_id === "c1")).toHaveLength(1);
    expect(db.tables.call_reviews.find((r) => r.call_id === "c1")).toMatchObject({ status: "failed", error: "Retried: overloaded" });

    await scheduleCallReviews(db.client, MON_930 + 360_000, { force: true, deps: d });
    expect(d.review).toHaveBeenCalledTimes(2);
  });

  it("a review that failed can succeed on the retry", async () => {
    seed([call("c1")]);
    const failing = { review: vi.fn(async () => { throw new Error("400 bad schema"); }), loadFacts: vi.fn(async () => facts) };
    await scheduleCallReviews(db.client, MON_930, { force: true, deps: failing });
    const d = deps();
    expect(await scheduleCallReviews(db.client, MON_930 + 180_000, { force: true, deps: d })).toEqual({ reviewed: 1 });
    expect(db.tables.call_reviews.find((r) => r.call_id === "c1")).toMatchObject({ status: "done", error: null });
  });
});

describe("what Your AI shows", () => {
  const review = (id: string, over: Record<string, unknown> = {}) => ({
    id, organization_id: ORG, company_id: CO, call_id: `call-${id}`, contact_id: "ct-1", caller_phone_last10: "7055550123", call_started_at: "2026-12-05T15:00:00Z",
    status: "done", score: 5, verdict: "good", outcome: "quoted", summary: "Fine.", issues: [], fix: null, notified_at: null, dismissed_at: null, created_at: "2026-12-05T15:05:00Z", ...over,
  });

  beforeEach(() => {
    db.tables.call_reviews.push(
      review("r1"),
      review("r2", { score: 2, verdict: "bad", summary: "Quoted a made-up price.", issues: [{ kind: "made_up", what: "Said $300.", quote: "It's $300" }], fix: "Use the quote tool.", call_id: "c1" }),
      review("r3", { score: 4, verdict: "needs_attention", contact_id: null, caller_phone_last10: "4165550000", issues: [{ kind: "stuck_or_looping", what: "Repeated the hours." }] }),
      review("r-old", { verdict: "bad", score: 1, created_at: "2026-10-01T00:00:00Z" }),
      review("r-other", { company_id: "co-2", verdict: "bad", score: 1 }),
    );
  });

  it("the week's score and the calls that need a look, with names and fixes", async () => {
    const view = await listCallReviews(db.client, scope, MON_930);
    expect(view.week).toEqual({ reviewed: 3, average: 3.7, flagged: 2 });
    expect(view.flagged.map((f) => f.id).sort()).toEqual(["r2", "r3"]);
    expect(view.flagged.find((f) => f.id === "r2")).toMatchObject({ caller: "Dana Lee", score: 2, verdict: "bad", fix: "Use the quote tool.", issues: [{ kind: "made_up", what: "Said $300.", quote: "It's $300" }] });
    expect(view.flagged.find((f) => f.id === "r3")).toMatchObject({ caller: "(416) 555-0000" });
  });

  it("marking one reviewed takes it off; only this business's; the transcript is this business's call", async () => {
    expect(await dismissCallReview(db.client, scope, "r2", { label: "Marcus" }, MON_930)).toBe(true);
    expect(await dismissCallReview(db.client, scope, "r2", { label: "Marcus" }, MON_930)).toBe(false);
    expect(await dismissCallReview(db.client, scope, "r-other", { label: "Marcus" }, MON_930)).toBe(false);
    expect((await listCallReviews(db.client, scope, MON_930)).flagged.map((f) => f.id)).toEqual(["r3"]);
    expect(await callReviewTranscript(db.client, scope, "r2")).toContain("Agent: That's $480 before HST.");
    expect(await callReviewTranscript(db.client, scope, "r-other")).toBeNull();
  });

  it("Monday morning: one text with what needs a look, then not again", async () => {
    expect(await sendWeeklyCallReviewTexts(db.client, MON_930, { force: true })).toEqual({ sent: 1 });
    const body = (sendOwnerSms.mock.calls[0][1] as { body: string }).body;
    expect(body).toMatch(/^Marina's week at A1 Marine Care: 3 calls reviewed, average 3\.7\/5\. 2 to look at: /);
    expect(body).toContain("Dana Lee: Said $300.");
    expect(body).toContain("Open Your AI → Calls to review.");
    expect(await sendWeeklyCallReviewTexts(db.client, MON_930 + 3_600_000, { force: true })).toEqual({ sent: 0 });
  });

  it("not on other days or hours", async () => {
    expect(await sendWeeklyCallReviewTexts(db.client, Date.parse("2026-12-08T14:30:00Z"), { force: true })).toEqual({ sent: 0 });
    expect(await sendWeeklyCallReviewTexts(db.client, Date.parse("2026-12-07T12:30:00Z"), { force: true })).toEqual({ sent: 0 });
    expect(sendOwnerSms).not.toHaveBeenCalled();
  });

  it("the Monday text keeps to three calls", () => {
    expect(weeklyReviewText({ assistant: "Marina", company: "A1", reviewed: 10, average: 4.2, flagged: [1, 2, 3, 4].map((n) => ({ caller: `C${n}`, what: `w${n}` })) })).toBe(
      "Marina's week at A1: 10 calls reviewed, average 4.2/5. 4 to look at: C1: w1; C2: w2; C3: w3 (+1 more). Open Your AI → Calls to review.",
    );
  });
});

describe("the review schema sent to Claude", () => {
  it("uses no keywords structured outputs reject (min/max, maxItems)", () => {
    const text = JSON.stringify(REVIEW_JSON_SCHEMA);
    for (const word of ["minimum", "maximum", "maxItems", "minItems", "maxLength", "minLength"]) expect(text).not.toContain(`"${word}"`);
  });

  it("clamps instead of failing when the model overshoots", () => {
    const parsed = callReviewSchema.parse({
      outcome: "quoted",
      score: 9,
      summary: "x".repeat(500),
      issues: Array.from({ length: 8 }, () => ({ kind: "other", what: "w", quote: null })),
      fix: null,
    });
    expect(parsed.score).toBe(5);
    expect(parsed.summary).toHaveLength(400);
    expect(parsed.issues).toHaveLength(6);
    expect(callReviewSchema.parse({ outcome: "other", score: 0, summary: "s", issues: [], fix: null }).score).toBe(1);
  });
});
