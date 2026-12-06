/**
 * Mid-call actions (docs/front-desk-ai.md → "Asking the owner during a call", "Texting the
 * caller"): ask_owner / check_owner_reply relay the owner's text reply while the caller holds,
 * the owner channel captures that reply first, and text_caller texts the business's own details.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deliverMessage = vi.fn((..._a: unknown[]) => Promise.resolve({ status: "sent", body: "" }));
const resolveOwnerContacts = vi.fn((..._a: unknown[]) => Promise.resolve({ phone: "+17055550100" as string | null, email: null }));
const runOwnerCommandAgent = vi.fn((..._a: unknown[]) => Promise.resolve({ reply: "On it.", confirmationId: null, actions: [], rounds: 1 }));
let db: FakeDb;

vi.mock("@/server/supabase/admin", () => ({ createSupabaseAdminClient: () => db.client }));
vi.mock("@/server/services/workflow-engine/messaging", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/workflow-engine/messaging")>()),
  deliverMessage: (...a: unknown[]) => deliverMessage(...a),
  resolveOwnerContacts: (...a: unknown[]) => resolveOwnerContacts(...a),
  resolveCompanySmsFrom: vi.fn(async () => null),
}));
vi.mock("@/server/services/usage", () => ({ recordUsageSafe: vi.fn(), recordAiUsageSafe: vi.fn() }));
vi.mock("@/server/services/owner-channel/agent", () => ({ runOwnerCommandAgent: (...a: unknown[]) => runOwnerCommandAgent(...a) }));

import { askOwnerClock, ownerAnswerAck, ownerQuestionBody, recordOwnerAnswer } from "@/server/agent/skills/ask-owner";
import { runSkill } from "@/server/agent/skills/registry";
import { callerTextBody } from "@/server/agent/skills/text-caller";
import type { SkillContext } from "@/server/agent/skills/types";
import { handleOwnerInboundSms } from "@/server/services/owner-channel/entry";
import type { BusinessFacts } from "@/server/services/sms-agent/facts";
import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

const ORG = "org-1";
const CO = "co-1";
const OWNER = "+17055550100";
const NOW = Date.parse("2026-12-06T15:00:00Z");

function seed() {
  db = createFakeDb(
    {
      companies: [{ id: CO, organization_id: ORG, name: "A1 Marine Care", timezone: "America/Toronto", owner_phone_e164: OWNER, owner_phone_verified_at: "2026-10-01T00:00:00Z", owner_email: null, ai_settings: {}, stage: "active" }],
      organizations: [{ id: ORG, platform_brand: null }],
      organization_memberships: [{ organization_id: ORG, profile_id: "p-1", role: "owner" }],
      profiles: [{ id: "p-1", full_name: "Marcus Lebars" }],
      contacts: [
        { id: "ct-1", organization_id: ORG, company_id: CO, first_name: "Dana", last_name: "Lee", phone: "+17055550123", phone_last10: "7055550123", sms_opt_out_at: null, updated_at: "2026-10-01T00:00:00Z" },
        { id: "ct-out", organization_id: ORG, company_id: CO, first_name: "Opt", last_name: "Out", phone: "+17055550199", phone_last10: "7055550199", sms_opt_out_at: "2026-01-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z" },
      ],
      voice_owner_questions: [],
      retell_calls: [],
      owner_approvals: [],
      owner_command_log: [],
      platform_sms_opt_outs: [],
    },
    { owner_command_log: [["provider_ref"]] },
  );
}

function facts(over: Partial<BusinessFacts> = {}): BusinessFacts {
  return {
    organizationId: ORG, companyId: CO, businessName: "A1 Marine Care", trade: null, ownerFirstName: "Marcus", timeZone: "America/Toronto",
    hoursText: "Mon–Sat 8–6", serviceArea: null, businessAddress: "88 Bay St, Midland ON", website: "a1marinecare.ca", businessPhone: null, priceList: [],
    bookingMode: "none", bookingPolicy: null, onlineBooking: { enabled: false } as BusinessFacts["onlineBooking"], bookingUrl: null,
    cancellationPolicy: null, quoteTerms: null, qualifyingQuestions: [], urgentKeywords: [], ...over,
  };
}

function ctx(over: Partial<SkillContext> = {}): SkillContext {
  return { admin: db.client, channel: "voice", scope: { organizationId: ORG, companyId: CO }, caller: { contactId: "ct-1", phone: "+17055550123", name: "Dana Lee" }, nowMs: NOW, callId: "call-1", facts: facts(), ...over };
}

let clock = NOW;
const realClock = { ...askOwnerClock };
/** Fake time for the polling loop; `onSleep` runs on each wait (e.g. the owner replying). */
function fakeWaits(onSleep: (n: number) => void = () => {}) {
  let n = 0;
  askOwnerClock.now = () => clock;
  askOwnerClock.sleep = async (ms: number) => {
    clock += ms;
    onSleep(++n);
  };
}

const ownerText = (body: string, sid: string) => handleOwnerInboundSms(db.client, { from: OWNER, to: "+17055550000", body, media: [], providerRef: sid, viaPlatformNumber: false, companyId: CO });

beforeEach(() => {
  seed();
  clock = NOW;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  deliverMessage.mockClear();
  resolveOwnerContacts.mockClear();
  runOwnerCommandAgent.mockClear();
});

afterEach(() => {
  Object.assign(askOwnerClock, realClock);
  vi.useRealTimers();
});

describe("ask_owner", () => {
  it("texts the owner the caller's question and relays a quick reply", async () => {
    fakeWaits((n) => {
      // The owner texts back during the second wait.
      if (n === 2) void ownerText("yes, saturday morning works", "SM1");
    });
    const result = await runSkill(ctx(), "ask_owner", { question: "Can you wrap a 24 ft bowrider this Saturday in Midland?" });
    expect(deliverMessage.mock.calls[0][0]).toMatchObject({ channel: "sms", to: OWNER });
    expect((deliverMessage.mock.calls[0][0] as { body: string }).body).toBe(
      ownerQuestionBody({ companyName: "A1 Marine Care", callerName: "Dana Lee", callerPhone: "+17055550123", question: "Can you wrap a 24 ft bowrider this Saturday in Midland?" }),
    );
    // Let the owner's text finish (it runs alongside the poll), then the poll sees it.
    await vi.waitFor(() => expect(db.tables.voice_owner_questions[0].status).toBe("answered"));
    expect(result).toMatchObject({ ok: true, answered: true, owner_reply: "yes, saturday morning works" });
    expect(String(result.how_to_answer)).toContain("Marcus");
    expect(db.tables.voice_owner_questions[0]).toMatchObject({ call_id: "call-1", owner_phone_last10: "7055550100", caller_name: "Dana Lee" });
    // The owner got a short confirmation, and the text didn't go to the owner's assistant.
    await vi.waitFor(() => expect((deliverMessage.mock.calls.at(-1)![0] as { body: string }).body).toBe("Got it — telling Dana now."));
    expect(runOwnerCommandAgent).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(db.tables.owner_command_log.at(-1)).toMatchObject({ intent: "call_question_answered" }));
  });

  it("hands back after a few seconds with no reply; check_owner_reply picks the answer up later", async () => {
    fakeWaits();
    const first = await runSkill(ctx(), "ask_owner", { question: "Do you do bottom painting?" });
    expect(first).toMatchObject({ ok: true, answered: false });
    expect(String(first.say)).toContain("I've texted Marcus");
    expect(clock - NOW).toBeLessThanOrEqual(10_000);

    await ownerText("no, just wrap and winterizing", "SM2");
    const later = await runSkill(ctx(), "check_owner_reply", {});
    expect(later).toMatchObject({ ok: true, answered: true, owner_reply: "no, just wrap and winterizing" });
  });

  it("check_owner_reply gives up kindly: the owner already has the question and number", async () => {
    fakeWaits();
    await runSkill(ctx(), "ask_owner", { question: "Can he come today?" });
    const later = await runSkill(ctx(), "check_owner_reply", {});
    expect(later).toMatchObject({ ok: true, answered: false });
    expect(String(later.say)).toContain("have your question and your number");
  });

  it("can't ask without an owner phone, and says so (the agent takes a message)", async () => {
    resolveOwnerContacts.mockResolvedValueOnce({ phone: null, email: null });
    const result = await runSkill(ctx(), "ask_owner", { question: "Saturday?" });
    expect(result).toMatchObject({ ok: false, reason: "no_owner_phone" });
    expect(deliverMessage).not.toHaveBeenCalled();
  });

  it("marks a question whose text didn't send, and stops at three questions a call", async () => {
    fakeWaits();
    deliverMessage.mockResolvedValueOnce({ status: "failed", body: "" });
    expect(await runSkill(ctx(), "ask_owner", { question: "One?" })).toMatchObject({ ok: false, reason: "not_sent" });
    expect(db.tables.voice_owner_questions[0].status).toBe("not_sent");
    let used = 0;
    db.onRpc((_n, args) => {
      expect(args.p_key).toBe("voice_ask_owner:call-1");
      return { data: ++used <= 3, error: null };
    });
    for (let i = 0; i < 3; i++) await runSkill(ctx(), "ask_owner", { question: `Q${i}?` });
    expect(await runSkill(ctx(), "ask_owner", { question: "Four?" })).toMatchObject({ ok: true, sent: false, reason: "limit" });
  });
});

describe("the owner's reply", () => {
  const waiting = (over: Record<string, unknown> = {}) => ({
    id: "q-1", organization_id: ORG, company_id: CO, call_id: "call-1", owner_phone_last10: "7055550100", caller_phone: "+17055550123", caller_name: "Dana Lee",
    question: "Saturday?", status: "waiting", answer: null, answered_at: null, expires_at: new Date(NOW + 60_000).toISOString(), created_at: new Date(NOW - 30_000).toISOString(), ...over,
  });

  it("after the caller hung up is kept, and the owner is told (with their number)", async () => {
    db.tables.voice_owner_questions.push(waiting());
    db.tables.retell_calls.push({ id: "rc-1", call_id: "call-1" });
    const r = await recordOwnerAnswer(db.client, { fromPhone: OWNER, body: "yes", companyIds: [CO], nowMs: NOW });
    expect(r?.outcome).toBe("ended");
    expect(db.tables.voice_owner_questions[0]).toMatchObject({ status: "expired", answer: "yes" });
    expect(ownerAnswerAck(r!)).toBe("Dana already hung up, so I couldn't pass that on. Their number: (705) 555-0123.");
  });

  it("only counts for this owner's businesses, before it expires; codes keep their meaning", async () => {
    db.tables.voice_owner_questions.push(waiting({ expires_at: new Date(NOW - 1).toISOString() }));
    expect(await recordOwnerAnswer(db.client, { fromPhone: OWNER, body: "yes", companyIds: [CO], nowMs: NOW })).toBeNull();
    db.tables.voice_owner_questions.push(waiting({ id: "q-2" }));
    expect(await recordOwnerAnswer(db.client, { fromPhone: OWNER, body: "yes", companyIds: ["co-other"], nowMs: NOW })).toBeNull();
    expect(await recordOwnerAnswer(db.client, { fromPhone: "+14165550000", body: "yes", companyIds: [CO], nowMs: NOW })).toBeNull();
    // "Y 12" is an approval code, not an answer: it goes down the approval path.
    await ownerText("Y 12", "SM3");
    expect(db.tables.voice_owner_questions.find((q) => q.id === "q-2")!.status).toBe("waiting");
  });
});

describe("text_caller", () => {
  it("texts only the business's own details to the caller on file", async () => {
    const result = await runSkill(ctx(), "text_caller", { items: ["address", "website", "booking_link"] });
    expect(result).toMatchObject({ ok: true, sent: true, sent_items: ["address", "website"], missing: ["booking_link"] });
    expect(String(result.say)).toBe("Done — I've texted you our address and website. I don't have our booking page to send.");
    const sent = deliverMessage.mock.calls[0][0] as { to: string; body: string; contactId: string; consentContact: unknown };
    expect(sent).toMatchObject({ to: "+17055550123", contactId: "ct-1", consentContact: null });
    expect(sent.body).toBe(
      "A1 Marine Care, as promised on the phone:\nOur address: 88 Bay St, Midland ON — map: https://maps.google.com/?q=88%20Bay%20St%2C%20Midland%20ON\nOur website: https://a1marinecare.ca",
    );
  });

  it("texts a new caller at their caller ID, never an opted-out or private number", async () => {
    expect(await runSkill(ctx({ caller: { contactId: null, phone: "+14165550000", name: null } }), "text_caller", { items: ["hours"] })).toMatchObject({ ok: true, sent: true });
    expect((deliverMessage.mock.calls[0][0] as { to: string }).to).toBe("+14165550000");
    deliverMessage.mockClear();
    expect(await runSkill(ctx({ caller: { contactId: "ct-out", phone: "+17055550199", name: null } }), "text_caller", { items: ["hours"] })).toMatchObject({ ok: false, reason: "opted_out" });
    expect(await runSkill(ctx({ caller: { contactId: null, phone: null, name: null } }), "text_caller", { items: ["hours"] })).toMatchObject({ ok: false, reason: "no_number" });
    expect(deliverMessage).not.toHaveBeenCalled();
  });

  it("ignores anything but the four details, and says when none are set up", async () => {
    expect(await runSkill(ctx(), "text_caller", { items: ["https://evil.example"] })).toMatchObject({ ok: false, reason: "nothing_picked" });
    expect(callerTextBody(["booking_link"], facts({ bookingUrl: "https://app.everdoer.com/book/co-1" })).body).toContain("Book online: https://app.everdoer.com/book/co-1");
    const none = await runSkill(ctx({ facts: facts({ hoursText: null }) }), "text_caller", { items: ["hours"] });
    expect(none).toMatchObject({ ok: false, reason: "not_set_up" });
    expect(deliverMessage).not.toHaveBeenCalled();
  });
});
