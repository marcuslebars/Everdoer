import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AGENT_TOOLS } from "@/server/services/sms-agent/tools";
import { OWNER_TOOLS } from "@/server/services/owner-channel/tools";
import { registryProblems, staffRoles } from "@/server/services/staff/registry";
import { isPilotCompany, mergeOutreachSettings, pilotCompanyIds, prospectorActiveFor, readOutreachSettings } from "@/server/services/staff/prospector/settings";
import { STAFF_DEFAULT_TIER } from "@/server/services/staff/tiers";
import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

const ORG = "11111111-1111-4111-8111-111111111111";
const COMPANY = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";

afterEach(() => vi.unstubAllEnvs());

function seed(overrides: Record<string, unknown> = {}): FakeDb {
  return createFakeDb({
    companies: [{ id: COMPANY, organization_id: ORG, name: "Northshore Roofing", stage: "active", ai_settings: { outreach: { enabled: true } }, ...overrides }],
    organizations: [{ id: ORG, platform_brand: "crankleads" }],
  });
}

describe("Outreach settings", () => {
  it("is on ONLY when stored as true", () => {
    for (const v of [{}, null, "x", { outreach: "on" }, { outreach: { enabled: "true" } }, { outreach: { enabled: 1 } }, { outreach: {} }]) {
      expect(readOutreachSettings(v)).toEqual({ enabled: false });
    }
    expect(readOutreachSettings({ outreach: { enabled: true } })).toEqual({ enabled: true });
  });

  it("is not in the tier table, so nothing can default it on", () => {
    expect(Object.keys(STAFF_DEFAULT_TIER)).not.toContain("prospector");
  });

  it("merges only its own section", () => {
    const before = { sms_agent: { autonomy: "ask_first" }, marketing: { win_back: { enabled: true } }, outreach: { enabled: false, kept: 1 } };
    expect(mergeOutreachSettings(before, { enabled: true })).toEqual({ ...before, outreach: { enabled: true, kept: 1 } });
    expect(mergeOutreachSettings(before, {})).toEqual(before);
    expect(mergeOutreachSettings(null, { enabled: true })).toEqual({ outreach: { enabled: true } });
  });
});

describe("the pilot allowlist", () => {
  it("is empty when unset; trims, lower-cases, and drops * and non-uuids", () => {
    expect(pilotCompanyIds({}).size).toBe(0);
    expect(pilotCompanyIds({ OUTREACH_PILOT_COMPANY_IDS: "" }).size).toBe(0);
    expect(pilotCompanyIds({ OUTREACH_PILOT_COMPANY_IDS: "*" }).size).toBe(0);
    const ids = pilotCompanyIds({ OUTREACH_PILOT_COMPANY_IDS: ` ${COMPANY.toUpperCase()} , not-a-uuid,, *` });
    expect([...ids]).toEqual([COMPANY]);
    expect(isPilotCompany(COMPANY.toUpperCase(), { OUTREACH_PILOT_COMPANY_IDS: COMPANY })).toBe(true);
  });

  it("is read on every call", () => {
    vi.stubEnv("OUTREACH_PILOT_COMPANY_IDS", COMPANY);
    expect(isPilotCompany(COMPANY)).toBe(true);
    vi.stubEnv("OUTREACH_PILOT_COMPANY_IDS", "");
    expect(isPilotCompany(COMPANY)).toBe(false);
  });
});

describe("prospectorActiveFor", () => {
  const scope = { organizationId: ORG, companyId: COMPANY };

  it("needs the allowlist, an active company and the stored switch", async () => {
    vi.stubEnv("OUTREACH_PILOT_COMPANY_IDS", COMPANY);
    expect(await prospectorActiveFor(seed().client, scope)).toBe(true);
    expect(await prospectorActiveFor(seed({ ai_settings: {} }).client, scope)).toBe(false);
    expect(await prospectorActiveFor(seed({ ai_settings: { outreach: { enabled: false } } }).client, scope)).toBe(false);
    for (const stage of ["paused", "archived", "cancelled"]) expect(await prospectorActiveFor(seed({ stage }).client, scope)).toBe(false);
    expect(await prospectorActiveFor(seed().client, { organizationId: OTHER_ORG, companyId: COMPANY })).toBe(false);
  });

  it("is off, with no query at all, for a company that is not listed", async () => {
    const db = seed();
    expect(await prospectorActiveFor(db.client, scope)).toBe(false);
    vi.stubEnv("OUTREACH_PILOT_COMPANY_IDS", "33333333-3333-4333-8333-333333333333");
    expect(await prospectorActiveFor(db.client, scope)).toBe(false);
    expect(db.queries).toEqual([]);
  });

  it("never throws", async () => {
    vi.stubEnv("OUTREACH_PILOT_COMPANY_IDS", COMPANY);
    const db = seed();
    db.failNext("companies", "select");
    expect(await prospectorActiveFor(db.client, scope)).toBe(false);
    expect(await prospectorActiveFor({} as never, scope)).toBe(false);
  });
});

describe("the prospector role in the registry", () => {
  it("is registered once, before fleet (which stays last), with nothing attached yet", () => {
    const roles = staffRoles();
    expect(roles.filter((r) => r.role === "prospector")).toHaveLength(1);
    expect(roles.at(-1)?.role).toBe("fleet");
    const role = roles.at(-2)!;
    expect(role.role).toBe("prospector");
    expect(Object.keys(role.approvalExecutors)).toEqual([]);
    expect([role.agentTools, role.agentPromptNotes, role.ownerTools, role.ownerPromptNotes, role.sweeps]).toEqual([[], [], [], [], []]);
    expect(role.ownerMedia).toBeUndefined();
    expect(registryProblems(AGENT_TOOLS.map((t) => t.name), OWNER_TOOLS.map((t) => t.name))).toEqual([]);
  });

  it("never imports the Resend sender (cold email is not sent through Resend)", () => {
    const dir = join(__dirname, "..", "server", "services", "staff", "prospector");
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
      expect(readFileSync(join(dir, file), "utf8"), file).not.toMatch(/server\/outbound\/email|outbound\/email["']/);
    }
  });
});
