// A business still being set up hears about its setup only: done-for-you/setting-up.ts and the
// routine sweeps that use it (the morning briefing's own test is in staff-office-manager.test.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeDb } from "@/test/helpers/fake-supabase";

const winBack = vi.fn(async (..._a: unknown[]) => ({ drafted: 0 }));
const reviews = vi.fn(async (..._a: unknown[]) => ({ drafted: 0 }));
const posts = vi.fn(async (..._a: unknown[]) => ({ drafted: 0 }));
const marketingCompanies = vi.fn();
const nudges = vi.fn(async (..._a: unknown[]) => undefined);
const hst = vi.fn(async (..._a: unknown[]) => undefined);
const taxCompanies = vi.fn();

vi.mock("@/server/services/staff/marketer/campaigns", async (original) => ({ ...(await original<object>()), sweepMonthlyWinBack: (...a: unknown[]) => winBack(...a) }));
vi.mock("@/server/services/staff/marketer/reviews", async (original) => ({ ...(await original<object>()), sweepGoogleReviews: (...a: unknown[]) => reviews(...a) }));
vi.mock("@/server/services/staff/marketer/posts", async (original) => ({ ...(await original<object>()), sweepGooglePosts: (...a: unknown[]) => posts(...a) }));
vi.mock("@/server/services/staff/marketer/settings", async (original) => ({ ...(await original<object>()), listMarketingCompanies: () => marketingCompanies() }));
vi.mock("@/server/services/staff/tax-clerk/nudges", async (original) => ({ ...(await original<object>()), sweepNudges: (...a: unknown[]) => nudges(...a) }));
vi.mock("@/server/services/staff/tax-clerk/reminders", async (original) => ({ ...(await original<object>()), sweepHstReminders: (...a: unknown[]) => hst(...a) }));
vi.mock("@/server/services/staff/tax-clerk/settings", async (original) => ({ ...(await original<object>()), loadTaxClerkCompanies: () => taxCompanies() }));

import { organizationsSettingUp, resetSettingUpCache, SETTING_UP_MAX_DAYS, withoutSettingUp } from "@/server/services/done-for-you/setting-up";
import { marketerRole } from "@/server/services/staff/marketer";
import { resetTaxClerkCompanyCache, TAX_CLERK_SWEEPS } from "@/server/services/staff/tax-clerk";

const NOW = Date.parse("2026-12-26T15:00:00Z");
const daysAgo = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
const NEW = "org-new";
const RUNNING = "org-running";

function seed(purchases: Array<Record<string, unknown>>) {
  return createFakeDb({ crankleads_purchases: purchases });
}

const purchases = () => [
  { id: "p-new", organization_id: NEW, status: "provisioned", live_at: null, provisioned_at: daysAgo(0.01) },
  { id: "p-live", organization_id: RUNNING, status: "provisioned", live_at: daysAgo(3), provisioned_at: daysAgo(5) },
  { id: "p-stale", organization_id: "org-stale", status: "provisioned", live_at: null, provisioned_at: daysAgo(SETTING_UP_MAX_DAYS + 1) },
  { id: "p-unpaid", organization_id: null, status: "checkout_created", live_at: null, provisioned_at: null },
  { id: "p-failed", organization_id: "org-failed", status: "failed", live_at: null, provisioned_at: null },
];

beforeEach(() => {
  resetSettingUpCache();
  resetTaxClerkCompanyCache();
  for (const fn of [winBack, reviews, posts, nudges, hst, marketingCompanies, taxCompanies]) fn.mockClear();
});

describe("who is still setting up", () => {
  it("a provisioned purchase that is not live, for at most 14 days; nobody else", async () => {
    const db = seed(purchases());
    expect([...(await organizationsSettingUp(db.client, NOW))]).toEqual([NEW]);
    const companies = [{ organizationId: NEW, companyId: "c1" }, { organizationId: RUNNING, companyId: "c2" }, { organizationId: "org-house", companyId: "c3" }];
    expect((await withoutSettingUp(db.client, NOW, companies)).map((c) => c.companyId)).toEqual(["c2", "c3"]);
  });

  it("going live lifts the hold within a minute (one read a minute)", async () => {
    const db = seed(purchases());
    expect((await organizationsSettingUp(db.client, NOW)).has(NEW)).toBe(true);
    (db.tables.crankleads_purchases as Array<Record<string, unknown>>)[0].live_at = new Date(NOW).toISOString();
    expect((await organizationsSettingUp(db.client, NOW + 30_000)).has(NEW)).toBe(true);
    expect((await organizationsSettingUp(db.client, NOW + 61_000)).has(NEW)).toBe(false);
  });

  it("fails open: when the purchases cannot be read, nobody is held, and the next pass asks again", async () => {
    const db = seed(purchases());
    const broken = { from: () => { throw new Error("db down"); } } as unknown as typeof db.client;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const companies = [{ organizationId: NEW }];
    expect(await withoutSettingUp(broken, NOW, companies)).toEqual(companies);
    expect(await withoutSettingUp(db.client, NOW, companies)).toEqual([]);
    quiet.mockRestore();
  });
});

describe("the routine sweeps skip a business still being set up", () => {
  it("marketer: no win-back, review or Google post drafts", async () => {
    const db = seed(purchases());
    marketingCompanies.mockResolvedValue([{ organizationId: NEW, companyId: "c-new" }, { organizationId: RUNNING, companyId: "c-run" }]);
    const hourly = marketerRole.sweeps.find((s) => s.name === "marketer_hourly")!;
    await hourly.run(db.client, NOW);
    for (const sweep of [winBack, reviews, posts]) {
      expect(sweep).toHaveBeenCalledTimes(1);
      expect((sweep.mock.calls[0][2] as Array<{ companyId: string }>).map((c) => c.companyId)).toEqual(["c-run"]);
    }
  });

  it("tax clerk: no tips or nudges; HST deadline reminders are not held", async () => {
    const db = seed(purchases());
    const on = { receipts: { enabled: true }, hst: { reminders: true, registrant: true } };
    taxCompanies.mockResolvedValue([
      { organizationId: NEW, companyId: "c-new", ownerPhone: "+17055550101", settings: on },
      { organizationId: RUNNING, companyId: "c-run", ownerPhone: "+17055550102", settings: on },
    ]);
    await TAX_CLERK_SWEEPS.find((s) => s.name === "tax_clerk:nudges")!.run(db.client, NOW);
    expect((nudges.mock.calls[0][2] as Array<{ companyId: string }>).map((c) => c.companyId)).toEqual(["c-run"]);
    await TAX_CLERK_SWEEPS.find((s) => s.name === "tax_clerk:hst")!.run(db.client, NOW);
    expect((hst.mock.calls[0][2] as unknown[]).length).toBe(2);
  });
});
