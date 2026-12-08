import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

// Outreach settings route: GET (members; nothing for a company off the pilot list) and PATCH
// (owners/admins of a pilot company, strict, merging ONLY ai_settings.outreach).
const h = vi.hoisted(() => ({ db: null as FakeDb | null, role: "owner" }));
vi.mock("@/server/supabase/admin", () => ({ createSupabaseAdminClient: () => h.db?.client }));
vi.mock("@/server/supabase/server", () => ({ createSupabaseServerClient: () => h.db?.client }));
vi.mock("@/server/organizations/context", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/server/organizations/context")>();
  return {
    ...original,
    requireOrganizationContext: async (_s: unknown, organizationId: string) => ({ organizationId, user: { id: "user-1" }, membership: { role: h.role } }),
  };
});

import { GET, PATCH } from "@/app/api/organizations/[organizationId]/companies/[companyId]/ai-settings/outreach/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const COMPANY = "22222222-2222-4222-8222-222222222222";
const OTHER_COMPANY = "55555555-5555-4555-8555-555555555555";
const ctx = { params: { organizationId: ORG, companyId: COMPANY } };

function seed(): FakeDb {
  return createFakeDb({
    companies: [
      { id: COMPANY, organization_id: ORG, name: "Northshore Roofing", stage: "active", ai_settings: { sms_agent: { autonomy: "ask_first" } }, updated_at: "2026-10-01T00:00:00Z" },
      { id: OTHER_COMPANY, organization_id: "99999999-9999-4999-8999-999999999999", name: "Elsewhere", stage: "active", ai_settings: {}, updated_at: "2026-10-01T00:00:00Z" },
    ],
    organizations: [{ id: ORG, platform_brand: "crankleads" }],
  });
}

const json = (res: Response) => res.json() as Promise<{ data?: Record<string, unknown>; error?: string }>;
const req = (method: string, body?: unknown) => new Request("http://x.test/", { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

beforeEach(() => {
  h.db = seed();
  h.role = "owner";
});
afterEach(() => vi.unstubAllEnvs());

describe("outreach settings route", () => {
  it("GET: a company off the pilot list gets available:false, whatever is stored", async () => {
    h.db!.tables.companies[0].ai_settings = { outreach: { enabled: true } };
    h.role = "member";
    const res = await GET(req("GET"), ctx);
    expect(res.status).toBe(200);
    expect((await json(res)).data).toEqual({ companyId: COMPANY, available: false, settings: { enabled: false }, canManage: false });
  });

  it("GET: a pilot company gets its switch; canManage follows the role", async () => {
    vi.stubEnv("OUTREACH_PILOT_COMPANY_IDS", COMPANY);
    expect((await json(await GET(req("GET"), ctx))).data).toEqual({ companyId: COMPANY, available: true, settings: { enabled: false }, canManage: true });
    h.role = "admin";
    expect((await json(await GET(req("GET"), ctx))).data).toMatchObject({ canManage: true });
    h.role = "member";
    expect((await json(await GET(req("GET"), ctx))).data).toMatchObject({ available: true, canManage: false });
  });

  it("PATCH: owners/admins of a pilot company only, strict, merges only ai_settings.outreach", async () => {
    const before = structuredClone(h.db!.tables.companies[0].ai_settings);
    // Not on the list: refused, nothing written.
    h.role = "admin";
    expect((await PATCH(req("PATCH", { enabled: true }), ctx)).status).toBe(403);
    expect(h.db!.tables.companies[0].ai_settings).toEqual(before);

    vi.stubEnv("OUTREACH_PILOT_COMPANY_IDS", COMPANY);
    h.role = "member";
    expect((await PATCH(req("PATCH", { enabled: true }), ctx)).status).toBe(403);
    h.role = "admin";
    expect((await PATCH(req("PATCH", {}), ctx)).status).toBe(400);
    expect((await PATCH(req("PATCH", { enabled: "yes" }), ctx)).status).toBe(400);
    expect((await PATCH(req("PATCH", { enabled: true, sneaky: 1 }), ctx)).status).toBe(400);
    expect(h.db!.tables.companies[0].ai_settings).toEqual(before);

    h.role = "owner";
    const on = await PATCH(req("PATCH", { enabled: true }), ctx);
    expect(on.status).toBe(200);
    expect((await json(on)).data).toEqual({ companyId: COMPANY, available: true, settings: { enabled: true }, canManage: true });
    expect(h.db!.tables.companies[0].ai_settings).toEqual({ sms_agent: { autonomy: "ask_first" }, outreach: { enabled: true } });
    expect((await PATCH(req("PATCH", { enabled: false }), ctx)).status).toBe(200);
    expect(h.db!.tables.companies[0].ai_settings).toEqual({ sms_agent: { autonomy: "ask_first" }, outreach: { enabled: false } });
  });

  it("another org's company is refused", async () => {
    vi.stubEnv("OUTREACH_PILOT_COMPANY_IDS", `${COMPANY},${OTHER_COMPANY}`);
    const other = { params: { organizationId: ORG, companyId: OTHER_COMPANY } };
    expect((await GET(req("GET"), other)).status).toBeGreaterThanOrEqual(400);
    expect((await PATCH(req("PATCH", { enabled: true }), other)).status).toBeGreaterThanOrEqual(400);
    expect(h.db!.tables.companies[1].ai_settings).toEqual({});
  });
});
