/**
 * The do-not-call list in the app (docs/sales-calls.md → "The do-not-call list"): what it shows,
 * adding a number by hand (consent revoked, waiting calls cancelled), and taking one off (kept as
 * a record, callable only with fresh consent; adding it back clears the removal).
 */
import { beforeEach, describe, expect, it } from "vitest";

import { findCallConsent, isDoNotCall } from "@/server/services/sales-calls/compliance";
import { addDoNotCallFromApp, howAdded, listDoNotCall, removeDoNotCallFromApp } from "@/server/services/sales-calls/do-not-call-list";
import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

const ORG = "org-1";
const CO = "co-1";
const scope = { organizationId: ORG, companyId: CO };
const NOW = Date.parse("2026-12-06T21:00:00Z");
let db: FakeDb;

beforeEach(() => {
  db = createFakeDb(
    {
      contacts: [
        { id: "ct-1", organization_id: ORG, company_id: CO, first_name: "Sam", last_name: "Lee", phone: "+17055550123", phone_last10: "7055550123", updated_at: "2026-11-01T00:00:00Z" },
        { id: "ct-other", organization_id: ORG, company_id: "co-2", first_name: "Other", last_name: null, phone: "+17055550123", phone_last10: "7055550123", updated_at: "2026-11-01T00:00:00Z" },
      ],
      do_not_call: [
        { id: "d-call", organization_id: ORG, company_id: CO, phone_last10: "7055550199", contact_id: null, source: "call", note: "call call_6bbccfe4990eb1e668d3d91ba59", created_at: "2026-11-27T01:08:38Z", expires_at: "2029-12-11T00:00:00Z", removed_at: null },
        { id: "d-old", organization_id: ORG, company_id: CO, phone_last10: "7055550111", contact_id: null, source: "call", note: null, created_at: "2023-01-01T00:00:00Z", expires_at: "2026-01-15T00:00:00Z", removed_at: null },
        { id: "d-elsewhere", organization_id: ORG, company_id: "co-2", phone_last10: "7055550188", contact_id: null, source: "owner", note: null, created_at: "2026-11-01T00:00:00Z", expires_at: "2029-11-15T00:00:00Z", removed_at: null },
      ],
      call_consents: [{ id: "cc-1", organization_id: ORG, company_id: CO, contact_id: "ct-1", phone_last10: "7055550123", source: "form_optin", evidence: "Yes", revoked_at: null }],
      sales_calls: [
        { id: "sc-1", organization_id: ORG, company_id: CO, contact_id: "ct-1", status: "scheduled", reason: "quote_follow_up" },
        { id: "sc-2", organization_id: ORG, company_id: "co-2", contact_id: "ct-other", status: "scheduled", reason: "owner_request" },
      ],
    },
    { do_not_call: [["company_id", "phone_last10"]] },
  );
});

describe("the do-not-call list", () => {
  it("shows this business's current numbers, without expired ones or internal call ids", async () => {
    const list = await listDoNotCall(db.client, scope, NOW);
    expect(list.entries).toEqual([
      { id: "d-call", phone: "(705) 555-0199", contactName: null, contactId: null, how: "Asked on an AI call", note: null, addedAt: "2026-11-27T01:08:38Z", expiresAt: "2029-12-11T00:00:00Z" },
    ]);
    expect(list.removed).toEqual([]);
    expect(howAdded({ source: "owner", added_by: "Marcus Lebars" })).toBe("Added by Marcus Lebars");
    expect(howAdded({ source: "sms_stop", added_by: null })).toBe("Texted STOP");
  });

  it("adding a number by hand: listed with who added it, consent revoked, this business's waiting calls cancelled", async () => {
    await addDoNotCallFromApp(db.client, scope, { phone: "705-555-0123", note: "  Asked by text   not to be called " }, { label: "Marcus Lebars" }, NOW);
    expect(await isDoNotCall(db.client, scope, "+17055550123", NOW)).toBe(true);
    const entry = (await listDoNotCall(db.client, scope, NOW)).entries.find((e) => e.phone === "(705) 555-0123")!;
    expect(entry).toMatchObject({ contactName: "Sam Lee", contactId: "ct-1", how: "Added by Marcus Lebars", note: "Asked by text not to be called" });
    expect(db.tables.call_consents[0].revoked_at).toBeTruthy();
    expect(db.tables.sales_calls.find((r) => r.id === "sc-1")).toMatchObject({ status: "cancelled", skip_reason: "do_not_call" });
    expect(db.tables.sales_calls.find((r) => r.id === "sc-2")).toMatchObject({ status: "scheduled" });
    await expect(addDoNotCallFromApp(db.client, scope, { phone: "555-12" }, { label: "Marcus" }, NOW)).rejects.toThrow(/10-digit/);
  });

  it("taking one off needs a reason, keeps the record, and doesn't bring back consent", async () => {
    await expect(removeDoNotCallFromApp(db.client, scope, "d-call", " ", { label: "Marcus" }, NOW)).rejects.toThrow(/say why/i);
    expect(await removeDoNotCallFromApp(db.client, scope, "d-call", "They asked us to call again", { label: "Marcus Lebars" }, NOW)).toBe(true);
    expect(await isDoNotCall(db.client, scope, "+17055550199", NOW)).toBe(false);
    const list = await listDoNotCall(db.client, scope, NOW);
    expect(list.entries).toEqual([]);
    expect(list.removed).toEqual([{ id: "d-call", phone: "(705) 555-0199", contactName: null, removedAt: new Date(NOW).toISOString(), removedBy: "Marcus Lebars", reason: "They asked us to call again" }]);
    // Already off, or another business's entry: nothing to do.
    expect(await removeDoNotCallFromApp(db.client, scope, "d-call", "again", { label: "Marcus" }, NOW)).toBe(false);
    expect(await removeDoNotCallFromApp(db.client, scope, "d-elsewhere", "not mine", { label: "Marcus" }, NOW)).toBe(false);
    // Taking Sam off after adding him leaves his consent revoked: he has to agree to calls again.
    await addDoNotCallFromApp(db.client, scope, { phone: "7055550123" }, { label: "Marcus" }, NOW);
    const sam = (await listDoNotCall(db.client, scope, NOW)).entries.find((e) => e.contactId === "ct-1")!;
    await removeDoNotCallFromApp(db.client, scope, sam.id, "Added by mistake", { label: "Marcus" }, NOW);
    expect(await findCallConsent(db.client, scope, { id: "ct-1", phone: "+17055550123" })).toBeNull();
  });

  it("names every contact with the number (one number, several contacts)", async () => {
    db.tables.contacts.push({ id: "ct-2", organization_id: ORG, company_id: CO, first_name: "Tristen", last_name: null, phone: "+17055550199", phone_last10: "7055550199", updated_at: "2026-12-06T00:00:00Z" });
    db.tables.contacts.push({ id: "ct-3", organization_id: ORG, company_id: CO, first_name: "Travis Lennon's Father", last_name: null, phone: "+17055550199", phone_last10: "7055550199", updated_at: "2026-11-27T00:00:00Z" });
    const [entry] = (await listDoNotCall(db.client, scope, NOW)).entries;
    expect(entry).toMatchObject({ contactName: "Tristen, Travis Lennon's Father", contactId: "ct-2" });
  });

  it("adding a number back clears its removal", async () => {
    await removeDoNotCallFromApp(db.client, scope, "d-call", "Mistake", { label: "Marcus" }, NOW);
    await addDoNotCallFromApp(db.client, scope, { phone: "(705) 555-0199" }, { label: "Marcus" }, NOW + 1000);
    expect(await isDoNotCall(db.client, scope, "+17055550199", NOW + 2000)).toBe(true);
    expect(db.tables.do_not_call.find((r) => r.phone_last10 === "7055550199")).toMatchObject({ removed_at: null, removed_by: null, removed_reason: null, source: "owner" });
  });
});
