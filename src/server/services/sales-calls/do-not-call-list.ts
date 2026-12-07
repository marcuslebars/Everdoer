/**
 * The do-not-call list in the app (docs/sales-calls.md → "The do-not-call list"): see who's on it
 * and why, add a number (a customer asked by text, email or in person), and take one off (they
 * asked to be called again, or it was added by mistake).
 *
 * Taking a number off keeps the row as the record: who, when and why. It doesn't bring back
 * consent to automated calls (revoked when the number was added): the customer has to agree again
 * (the form's call-me box, or the owner confirming they asked) before the AI calls them.
 *
 * Callers (the route) have already checked the signed-in user may act for this organization and
 * company; everything here is scoped to that organization + company.
 */
import type { Tables } from "@/server/db/database.types";
import { formatNanp } from "@/server/services/dfy/intake";
import type { AdminClient } from "@/server/services/front-desk/contracts";
import { normalizePhoneLast10 } from "@/server/services/lead-intake/matching";
import { ValidationError } from "@/server/organizations/context";

import { addDoNotCall } from "./compliance";

type Scope = { organizationId: string; companyId: string };
type Row = Tables<"do_not_call">;

export const DNC_NOTE_MAX = 200;

export interface DoNotCallEntry {
  id: string;
  phone: string;
  /** The contact with this number, if there is one. */
  contactName: string | null;
  contactId: string | null;
  /** "Asked on an AI call" / "Added by Marcus" / "Texted STOP". */
  how: string;
  note: string | null;
  addedAt: string;
  expiresAt: string;
}

export interface RemovedDoNotCallEntry {
  id: string;
  phone: string;
  contactName: string | null;
  removedAt: string;
  removedBy: string | null;
  reason: string | null;
}

export interface DoNotCallList {
  entries: DoNotCallEntry[];
  /** Recently taken off (the record), newest first. */
  removed: RemovedDoNotCallEntry[];
}

/** How a number got on the list, in a few words. PURE. */
export function howAdded(row: Pick<Row, "source" | "added_by">): string {
  if (row.source === "call") return "Asked on an AI call";
  if (row.source === "sms_stop") return "Texted STOP";
  return row.added_by ? `Added by ${row.added_by}` : "Added by you";
}

/** What's left of an internal note to show ("call call_abc" isn't for people). PURE. */
function shownNote(row: Pick<Row, "source" | "note">): string | null {
  if (!row.note) return null;
  if (row.source === "call" && /^call call_[A-Za-z0-9]+$/.test(row.note.trim())) return null;
  return row.note;
}

/**
 * The contacts with each number at this business: the newest one's id, and every name (one
 * number can belong to several contacts, e.g. "Tristen" and "Travis Lennon's Father").
 */
async function contactNames(admin: AdminClient, scope: Scope, rows: Row[]): Promise<Map<string, { id: string; name: string | null }>> {
  const byLast10 = new Map<string, { id: string; names: string[] }>();
  const last10s = [...new Set(rows.map((r) => r.phone_last10))];
  if (last10s.length === 0) return new Map();
  const { data } = await admin
    .from("contacts")
    .select("id, first_name, last_name, phone_last10, updated_at")
    .eq("organization_id", scope.organizationId)
    .eq("company_id", scope.companyId)
    .in("phone_last10", last10s)
    .order("updated_at", { ascending: false });
  for (const c of (data ?? []) as Array<{ id: string; first_name: string | null; last_name: string | null; phone_last10: string | null }>) {
    if (!c.phone_last10) continue;
    const name = [c.first_name, c.last_name].filter(Boolean).join(" ").trim();
    const entry = byLast10.get(c.phone_last10) ?? { id: c.id, names: [] };
    if (name && name !== "Lead" && !entry.names.includes(name)) entry.names.push(name);
    byLast10.set(c.phone_last10, entry);
  }
  return new Map([...byLast10].map(([k, v]) => [k, { id: v.id, name: v.names.length ? v.names.slice(0, 3).join(", ") : null }]));
}

/** The list, plus the last 20 numbers taken off. */
export async function listDoNotCall(admin: AdminClient, scope: Scope, nowMs: number = Date.now()): Promise<DoNotCallList> {
  const { data, error } = await admin
    .from("do_not_call")
    .select("*")
    .eq("organization_id", scope.organizationId)
    .eq("company_id", scope.companyId)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw error;
  const rows = (data ?? []) as Row[];
  const active = rows.filter((r) => !r.removed_at && Date.parse(r.expires_at) > nowMs);
  const removed = rows.filter((r) => r.removed_at).sort((a, b) => String(b.removed_at).localeCompare(String(a.removed_at))).slice(0, 20);
  const names = await contactNames(admin, scope, [...active, ...removed]);
  return {
    entries: active.map((r) => ({
      id: r.id,
      phone: formatNanp(`+1${r.phone_last10}`),
      contactName: names.get(r.phone_last10)?.name ?? null,
      contactId: names.get(r.phone_last10)?.id ?? r.contact_id ?? null,
      how: howAdded(r),
      note: shownNote(r),
      addedAt: r.created_at,
      expiresAt: r.expires_at,
    })),
    removed: removed.map((r) => ({
      id: r.id,
      phone: formatNanp(`+1${r.phone_last10}`),
      contactName: names.get(r.phone_last10)?.name ?? null,
      removedAt: r.removed_at as string,
      removedBy: r.removed_by,
      reason: r.removed_reason,
    })),
  };
}

/**
 * Put a number on the list by hand. Its call consents are revoked and every waiting AI call to a
 * contact with that number is cancelled. Throws ValidationError for the user.
 */
export async function addDoNotCallFromApp(admin: AdminClient, scope: Scope, input: { phone: string; note?: string | null }, actor: { label: string }, nowMs: number = Date.now()): Promise<void> {
  const last10 = normalizePhoneLast10(input.phone);
  if (!last10) throw new ValidationError("Enter a 10-digit phone number.");
  const note = input.note?.replace(/\s+/g, " ").trim().slice(0, DNC_NOTE_MAX) || null;
  const { data } = await admin.from("contacts").select("id").eq("organization_id", scope.organizationId).eq("company_id", scope.companyId).eq("phone_last10", last10);
  const contactIds = ((data ?? []) as Array<{ id: string }>).map((c) => c.id);
  await addDoNotCall(admin, { scope, phone: last10, source: "owner", contactId: contactIds[0] ?? null, note, addedBy: actor.label, nowMs });
  if (contactIds.length > 0) {
    await admin
      .from("sales_calls")
      .update({ status: "cancelled", skip_reason: "do_not_call" })
      .eq("organization_id", scope.organizationId)
      .eq("company_id", scope.companyId)
      .in("contact_id", contactIds)
      .eq("status", "scheduled");
  }
}

/**
 * Take a number off the list, with the reason. The row stays as the record. Returns false when
 * it isn't on this business's list (already off, or someone else's). Throws ValidationError
 * without a reason.
 */
export async function removeDoNotCallFromApp(admin: AdminClient, scope: Scope, id: string, reason: string, actor: { label: string }, nowMs: number = Date.now()): Promise<boolean> {
  const why = reason.replace(/\s+/g, " ").trim().slice(0, 300);
  if (why.length < 3) throw new ValidationError("Say why it's coming off the list (for example, they asked to be called again).");
  const { data, error } = await admin
    .from("do_not_call")
    .update({ removed_at: new Date(nowMs).toISOString(), removed_by: actor.label.slice(0, 120), removed_reason: why })
    .eq("organization_id", scope.organizationId)
    .eq("company_id", scope.companyId)
    .eq("id", id)
    .is("removed_at", null)
    .select("id");
  if (error) throw error;
  return ((data ?? []) as unknown[]).length > 0;
}
