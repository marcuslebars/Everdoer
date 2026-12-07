/**
 * Moving or cancelling a visit on the phone (agent/skills/visits.ts, docs/front-desk-ai.md →
 * "Moving or cancelling a visit"): only the caller's own visits, only offered times, the business's
 * visit settings, and a confirmation text to the number on file.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeDb, type FakeDb } from "./fake-supabase";

let db: FakeDb;
const notified: Array<{ title: string; body: string }> = [];
const tasks: Array<{ title: string }> = [];
const texts: Array<{ to: string; body: string; contactId: string | null }> = [];

vi.mock("@/server/supabase/admin", () => ({ createSupabaseAdminClient: () => db.client }));
vi.mock("@/server/services/push/notify", () => ({ notifyVisitChange: vi.fn(async (i: { title: string; body: string }) => void notified.push(i)) }));
vi.mock("@/server/services/tasks", () => ({ createTask: vi.fn(async (_c: unknown, i: { title: string }) => (tasks.push(i), {})) }));
vi.mock("@/server/services/activity-events", () => ({ createActivityEvent: vi.fn(async () => ({})) }));
vi.mock("@/server/services/bookings", () => ({
  rescheduleBooking: vi.fn(async (_c: unknown, i: { bookingId: string; scheduledFor: string; windowKey?: string }) => {
    const row = db.tables.bookings.find((b) => b.id === i.bookingId)!;
    row.scheduled_for = i.scheduledFor;
    if (i.windowKey !== undefined) row.window_key = i.windowKey;
    return row;
  }),
  updateBookingStatus: vi.fn(async (_c: unknown, i: { bookingId: string; status: string }) => {
    const row = db.tables.bookings.find((b) => b.id === i.bookingId)!;
    row.status = i.status;
    return row;
  }),
}));
vi.mock("@/server/services/workflow-engine/messaging", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/services/workflow-engine/messaging")>()),
  deliverMessage: vi.fn(async (i: { to: string; body: string; contactId: string | null }) => (texts.push(i), { status: "sent", body: i.body })),
}));

const { runSkill } = await import("@/server/agent/skills/registry");
type Ctx = import("@/server/agent/skills/types").SkillContext;

const ORG = "org-1";
const CO = "co-1";
const TOKEN = "a".repeat(32);
// Monday Oct 5 2026, 10:00 EDT.
const NOW = Date.parse("2026-10-05T14:00:00Z");

function seed(over: { booking?: Record<string, unknown>; company?: Record<string, unknown> } = {}) {
  db = createFakeDb({
    companies: [{ id: CO, organization_id: ORG, name: "A1 Marine Care", brand_from_name: null, brand_reply_phone: "+17055550000", quote_public_base_url: "https://quotes.a1marinecare.ca", timezone: "America/Toronto", visit_settings: {}, booking_policy: null, online_booking_settings: null, ...over.company }],
    contacts: [
      { id: "c1", organization_id: ORG, company_id: CO, first_name: "Pat", last_name: "Smith", phone: "+17055550123", phone_last10: "7055550123" },
      { id: "c2", organization_id: ORG, company_id: CO, first_name: "Someone", last_name: "Else", phone: "+17055550999", phone_last10: "7055550999" },
    ],
    bookings: [
      // Thursday Oct 8, 10:00 EDT.
      { id: "b1", organization_id: ORG, company_id: CO, contact_id: "c1", title: "Shrink wrap", status: "confirmed", scheduled_for: "2026-10-08T14:00:00.000Z", duration_minutes: 60, window_key: null, en_route_at: null, started_at: null, customer_confirmed_at: null, manage_token: TOKEN, ...over.booking },
      { id: "b-other", organization_id: ORG, company_id: CO, contact_id: "c2", title: "Detailing", status: "confirmed", scheduled_for: "2026-10-09T14:00:00.000Z", duration_minutes: 60, window_key: null, en_route_at: null, started_at: null, customer_confirmed_at: null, manage_token: "b".repeat(32) },
    ],
    booking_assignments: [],
    workflows: [],
  });
}

const ctx = (over: Partial<Ctx> = {}): Ctx => ({ admin: db.client as unknown as Ctx["admin"], channel: "voice", scope: { organizationId: ORG, companyId: CO }, caller: { contactId: "c1", phone: "+17055550123", name: "Pat" }, nowMs: NOW, callId: "call-1", ...over });

beforeEach(() => {
  seed();
  notified.length = 0;
  tasks.length = 0;
  texts.length = 0;
});

describe("moving or cancelling a visit on the phone", () => {
  it("finds the caller's own visit, and says whether it can be moved", async () => {
    const result = await runSkill(ctx(), "my_visits", {});
    expect(result).toMatchObject({ ok: true, visits: [{ visit_id: "b1", what: "Shrink wrap", when: "Thursday, October 8 at 10:00 a.m.", can_move: true, can_cancel: true, if_not: null }] });
    // A caller with no visits, or a private number.
    expect(await runSkill(ctx({ caller: { contactId: null, phone: "+14165550000", name: null } }), "my_visits", {})).toMatchObject({ ok: true, visits: [] });
    expect(await runSkill(ctx({ caller: { contactId: null, phone: null, name: null } }), "my_visits", {})).toMatchObject({ ok: true, visits: [] });
  });

  it("offers open times and moves it to the one picked; the customer gets a text with their link", async () => {
    const times = await runSkill(ctx(), "visit_times", { visit_id: "b1" });
    expect(times.ok).toBe(true);
    const offered = times.times as Array<{ starts_at: string; window_key: string | null; label: string }>;
    expect(offered.length).toBeGreaterThan(0);
    const pick = offered[1];
    const moved = await runSkill(ctx(), "move_visit", { visit_id: "b1", starts_at: pick.starts_at, window_key: pick.window_key ?? undefined });
    expect(moved).toMatchObject({ ok: true, moved: true });
    expect(db.tables.bookings.find((b) => b.id === "b1")!.scheduled_for).toBe(new Date(pick.starts_at).toISOString());
    expect(notified[0].title).toBe("Pat Smith moved their visit");
    expect(texts[0]).toMatchObject({ to: "+17055550123", contactId: "c1" });
    expect(texts[0].body).toContain(`https://quotes.a1marinecare.ca/v/${TOKEN}`);
    expect(texts[0].body).toMatch(/^A1 Marine Care: your Shrink wrap is moved to /);
    // on_or_after narrows the times.
    const later = await runSkill(ctx(), "visit_times", { visit_id: "b1", on_or_after: "2026-10-14" });
    expect((later.times as Array<{ starts_at: string }>).every((t) => Date.parse(t.starts_at) >= Date.parse("2026-10-14T00:00:00-04:00"))).toBe(true);
  });

  it("never touches another customer's visit, and only takes offered times", async () => {
    for (const name of ["visit_times", "move_visit", "cancel_visit"]) {
      expect(await runSkill(ctx(), name, { visit_id: "b-other", starts_at: "2026-10-12T14:00:00Z" })).toMatchObject({ ok: false, reason: "not_found" });
    }
    expect(db.tables.bookings.find((b) => b.id === "b-other")!.status).toBe("confirmed");
    const bad = await runSkill(ctx(), "move_visit", { visit_id: "b1", starts_at: "2026-10-06T03:00:00Z" });
    expect(bad).toMatchObject({ ok: false, reason: "conflict" });
    expect(texts).toHaveLength(0);
  });

  it("cancels once asked, with a task for the owner and a text to the customer", async () => {
    const result = await runSkill(ctx(), "cancel_visit", { visit_id: "b1", reason: "Sold the boat" });
    expect(result).toMatchObject({ ok: true, cancelled: true });
    expect(db.tables.bookings.find((b) => b.id === "b1")!.status).toBe("cancelled");
    expect(tasks[0].title).toContain("Pat Smith cancelled");
    expect(texts[0].body).toBe("A1 Marine Care: your Shrink wrap on Thursday, October 8 is cancelled. Reply here any time to book again.");
  });

  it("inside the cut-off it can't be changed, and says why", async () => {
    seed({ booking: { scheduled_for: new Date(NOW + 5 * 3_600_000).toISOString() } });
    const result = await runSkill(ctx(), "my_visits", {});
    expect(result).toMatchObject({ visits: [{ can_move: false, can_cancel: false, if_not: "Changes within 24 hours of the visit need a quick call or text." }] });
    expect(await runSkill(ctx(), "cancel_visit", { visit_id: "b1" })).toMatchObject({ ok: false, reason: "conflict" });
    expect(db.tables.bookings.find((b) => b.id === "b1")!.status).toBe("confirmed");
  });
});
