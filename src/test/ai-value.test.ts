/**
 * "What your AI did" (docs/ai-value.md): the definitions in services/ai-value/report.ts, pinned
 * with fixture rows, plus the scoped reads.
 */
import { describe, expect, it } from "vitest";

import { computeAiValue, getAiValue, isAfterHours, isAiQuote, type AiValueInputs, type QuoteRow } from "@/server/services/ai-value/report";
import { aiValueSentence } from "@/lib/ai-value-format";
import { createFakeDb } from "@/test/helpers/fake-supabase";

const TZ = "America/Toronto";
// Period: Nov 6 – Dec 6 2026 (EST, UTC-5).
const TO = Date.parse("2026-12-06T17:00:00Z");
const FROM = TO - 30 * 86_400_000;
const period = { days: 30 as const, fromMs: FROM, toMs: TO };

const quote = (over: Partial<QuoteRow>): QuoteRow => ({
  id: "q",
  created_at: "2026-11-20T15:00:00Z",
  source: "phone",
  auto_generated: false,
  total_cents: 100_000,
  approved_total_cents: null,
  approved_at: null,
  deposit_paid_at: null,
  deposit_cents: 20_000,
  approved_deposit_cents: null,
  status: "sent",
  ...over,
});

const inputs = (over: Partial<AiValueInputs> = {}): AiValueInputs => ({
  timeZone: TZ,
  ownerPhoneLast10: "7055550100",
  calls: [
    // Tue Nov 24 10:00 local: business hours.
    { start_timestamp: "2026-11-24T15:00:00Z", created_at: "2026-11-24T15:05:00Z", duration_ms: 120_000, is_urgent: false, caller_phone_last10: "7055550123" },
    // Tue Nov 24 19:30 local: after hours, an emergency.
    { start_timestamp: "2026-11-25T00:30:00Z", created_at: "2026-11-25T00:35:00Z", duration_ms: 180_000, is_urgent: true, caller_phone_last10: "7055550124" },
    // Sat Nov 28 11:00 local: weekend.
    { start_timestamp: "2026-11-28T16:00:00Z", created_at: "2026-11-28T16:03:00Z", duration_ms: 60_000, is_urgent: false, caller_phone_last10: "7055550125" },
    // The owner testing: left out.
    { start_timestamp: "2026-11-26T15:00:00Z", created_at: "2026-11-26T15:02:00Z", duration_ms: 600_000, is_urgent: true, caller_phone_last10: "7055550100" },
  ],
  texts: [{ contact_id: "a" }, { contact_id: "a" }, { contact_id: "b" }, { contact_id: null }],
  quotes: [
    quote({ id: "q1" }),
    quote({ id: "q2", created_at: "2026-10-20T15:00:00Z", approved_at: "2026-11-21T15:00:00Z", approved_total_cents: 90_000, deposit_paid_at: "2026-11-21T15:10:00Z", approved_deposit_cents: 18_000, status: "deposit_paid" }),
    quote({ id: "q3", source: null, auto_generated: true, total_cents: 50_000 }),
    quote({ id: "q-staff", source: null, auto_generated: false, approved_at: "2026-11-22T15:00:00Z" }),
  ],
  bookings: [
    { created_at: "2026-11-21T15:20:00Z", status: "scheduled", price_cents: 90_000, quote_id: "q2" },
    { created_at: "2026-11-23T15:00:00Z", status: "scheduled", price_cents: 35_000, quote_id: null },
    { created_at: "2026-11-23T16:00:00Z", status: "cancelled", price_cents: 99_000, quote_id: null },
  ],
  salesCalls: [
    { placed_at: "2026-11-27T15:00:00Z", outcome: { reached: true, salesOutcome: "booked" } },
    { placed_at: "2026-11-27T16:00:00Z", outcome: { reached: false } },
    { placed_at: null, outcome: null },
  ],
  questions: [{ status: "answered" }, { status: "waiting" }, { status: "expired" }],
  ...over,
});

describe("what your AI did", () => {
  it("adds up its calls, quotes, jobs, texts, follow-ups and the work it won", () => {
    expect(computeAiValue(inputs(), period)).toEqual({
      days: 30,
      from: new Date(FROM).toISOString(),
      to: new Date(TO).toISOString(),
      calls: { answered: 3, afterHours: 2, minutes: 6, emergencies: 1 },
      texts: { sent: 4, conversations: 2 },
      // q1 and q3 made in the period (q2 was made in October; the staff quote isn't the AI's).
      quotes: { sent: 2, sentCents: 150_000, approved: 1, approvedCents: 90_000, deposits: 1, depositCents: 18_000 },
      jobsBooked: { count: 2, cents: 125_000 },
      outbound: { placed: 2, reached: 1, booked: 1 },
      ownerQuestions: { asked: 3, answered: 2 },
      // q2 approved ($900) + the booking with no quote ($350); the booking from q2 isn't counted twice.
      workWonCents: 125_000,
      phoneMinutes: 6,
    });
  });

  it("after hours: before 8, from 6 pm, or a weekend, in the business's time zone", () => {
    expect(isAfterHours("2026-12-01T12:59:00Z", TZ)).toBe(true); // 7:59 Tue
    expect(isAfterHours("2026-12-01T13:00:00Z", TZ)).toBe(false); // 8:00
    expect(isAfterHours("2026-12-01T22:59:00Z", TZ)).toBe(false); // 17:59
    expect(isAfterHours("2026-12-01T23:00:00Z", TZ)).toBe(true); // 18:00
    expect(isAfterHours("2026-12-05T17:00:00Z", TZ)).toBe(true); // Saturday noon
    expect(isAiQuote({ source: "sms_agent", auto_generated: false })).toBe(true);
    expect(isAiQuote({ source: "self_serve", auto_generated: false })).toBe(false);
  });

  it("an empty period says so, and a busy one reads as one sentence", () => {
    const empty = computeAiValue(inputs({ calls: [], texts: [], quotes: [], bookings: [], salesCalls: [], questions: [] }), period);
    expect(empty.workWonCents).toBe(0);
    expect(aiValueSentence(empty)).toBe("Nothing yet in the last 30 days.");
    expect(aiValueSentence(computeAiValue(inputs(), period), "Marina")).toBe("In the last 30 days Marina answered 3 calls (2 after hours), sent 2 quotes and booked 2 jobs, winning $1,250 of work.");
  });

  it("reads only this business's records", async () => {
    const db = createFakeDb({
      companies: [{ id: "co-1", organization_id: "org-1", timezone: TZ, owner_phone_e164: "+17055550100" }],
      retell_calls: [
        { organization_id: "org-1", company_id: "co-1", direction: "inbound", start_timestamp: "2026-11-24T15:00:00Z", created_at: "2026-11-24T15:00:00Z", duration_ms: 60_000, is_urgent: false, caller_phone_last10: "7055550123" },
        { organization_id: "org-1", company_id: "co-2", direction: "inbound", start_timestamp: "2026-11-24T15:00:00Z", created_at: "2026-11-24T15:00:00Z", duration_ms: 60_000, is_urgent: false, caller_phone_last10: "7055550123" },
        { organization_id: "org-1", company_id: "co-1", direction: "outbound", start_timestamp: "2026-11-24T15:00:00Z", created_at: "2026-11-24T15:00:00Z", duration_ms: 60_000, is_urgent: false, caller_phone_last10: null },
      ],
      message_log: [
        { organization_id: "org-1", company_id: "co-1", direction: "outbound", status: "sent", sent_by: "sms_agent", contact_id: "a", created_at: "2026-11-24T15:00:00Z" },
        { organization_id: "org-1", company_id: "co-1", direction: "outbound", status: "sent", sent_by: null, contact_id: "a", created_at: "2026-11-24T15:00:00Z" },
      ],
      quotes: [{ ...quote({ id: "q1" }), organization_id: "org-1", company_id: "co-1" }, { ...quote({ id: "q9" }), organization_id: "org-2", company_id: "co-9" }],
      bookings: [{ organization_id: "org-1", company_id: "co-1", source: "marina", created_at: "2026-11-23T15:00:00Z", status: "scheduled", price_cents: 35_000, quote_id: null }],
      sales_calls: [],
      voice_owner_questions: [],
    });
    const v = await getAiValue(db.client, { organizationId: "org-1", companyId: "co-1" }, 30, TO);
    expect(v).toMatchObject({ calls: { answered: 1 }, texts: { sent: 1 }, quotes: { sent: 1 }, jobsBooked: { count: 1 }, workWonCents: 35_000 });
  });
});
