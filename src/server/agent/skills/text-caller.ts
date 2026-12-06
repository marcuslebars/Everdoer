/**
 * text_caller — "can you text me that?" during a call: the business's booking page, website,
 * address (with a map link) or hours, texted to the caller while they're on the line.
 *
 * Only the business's own details, never words or links from the model or the caller: the
 * model picks WHICH detail. It goes to the number on file for a known caller, else to the
 * caller ID. It answers the caller's own request on the phone (CASL's "sent in response to a
 * request"), so it isn't gated on marketing consent — but a number opted out on any contact of
 * this business is never texted.
 */
import { normalizePhoneLast10 } from "@/server/services/lead-intake/matching";
import { consumeLimit } from "@/server/services/owner-channel/common";
import { loadBusinessFacts, type BusinessFacts } from "@/server/services/sms-agent/facts";
import { deliverMessage } from "@/server/services/workflow-engine/messaging";

import type { Skill } from "./types";

export const TEXT_CALLER_ITEMS = ["booking_link", "website", "address", "hours"] as const;
export type TextCallerItem = (typeof TEXT_CALLER_ITEMS)[number];
export const MAX_CALLER_TEXTS_PER_CALL = 3;

const LABEL: Record<TextCallerItem, string> = { booking_link: "booking page", website: "website", address: "address", hours: "hours" };

/** The line for one detail, or null when the business doesn't have it. PURE. */
export function callerTextLine(item: TextCallerItem, facts: Pick<BusinessFacts, "bookingUrl" | "website" | "businessAddress" | "hoursText">): string | null {
  switch (item) {
    case "booking_link":
      return facts.bookingUrl ? `Book online: ${facts.bookingUrl}` : null;
    case "website":
      return facts.website ? `Our website: ${/^https?:\/\//i.test(facts.website) ? facts.website : `https://${facts.website}`}` : null;
    case "address":
      return facts.businessAddress ? `Our address: ${facts.businessAddress} — map: https://maps.google.com/?q=${encodeURIComponent(facts.businessAddress)}` : null;
    case "hours":
      return facts.hoursText ? `Our hours: ${facts.hoursText}` : null;
  }
}

/** The text for the asked-for details, and which ones it couldn't include. PURE. */
export function callerTextBody(items: TextCallerItem[], facts: Pick<BusinessFacts, "businessName" | "bookingUrl" | "website" | "businessAddress" | "hoursText">): { body: string | null; missing: TextCallerItem[] } {
  const lines: string[] = [];
  const missing: TextCallerItem[] = [];
  for (const item of items) {
    const line = callerTextLine(item, facts);
    if (line) lines.push(line);
    else missing.push(item);
  }
  return { body: lines.length ? `${facts.businessName}, as promised on the phone:\n${lines.join("\n")}` : null, missing };
}

function itemsFrom(input: Record<string, unknown>): TextCallerItem[] {
  const raw = Array.isArray(input.items) ? input.items : [input.items ?? input.item];
  const picked = raw.filter((v): v is TextCallerItem => typeof v === "string" && (TEXT_CALLER_ITEMS as readonly string[]).includes(v));
  return [...new Set(picked)];
}

function spokenList(items: TextCallerItem[]): string {
  const words = items.map((i) => LABEL[i]);
  return words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

export const textCaller: Skill = {
  name: "text_caller",
  description:
    "Text the caller the business's booking page, website, address (with a map link) or hours while they're on the phone — when they ask you to text it, or it's easier than spelling it out. Only these details; never make up a link.",
  parameters: {
    type: "object",
    properties: {
      items: { type: "array", items: { type: "string", enum: [...TEXT_CALLER_ITEMS] }, description: "Which details to text." },
    },
    required: ["items"],
  },
  channels: ["voice"],
  voice: { speakDuring: "Say you're texting it now.", timeoutMs: 10_000 },
  async run(ctx, input) {
    const items = itemsFrom(input);
    if (items.length === 0) return { ok: false, reason: "nothing_picked", say: "What would you like me to text you — our booking page, website, address or hours?" };
    if (!(await consumeLimit(ctx.admin, `voice_text_caller:${ctx.callId ?? ctx.caller.phone ?? "unknown"}`, MAX_CALLER_TEXTS_PER_CALL, 3_600))) {
      return { ok: true, sent: false, reason: "limit", say: "I've already sent you a few texts on this call — they should be on your phone." };
    }
    const facts = ctx.facts ?? (await loadBusinessFacts(ctx.admin, ctx.scope.companyId));
    const { body, missing } = callerTextBody(items, facts);
    if (!body) return { ok: false, reason: "not_set_up", missing, say: `I don't have our ${spokenList(missing)} to send, sorry — but I can help you with it right now.` };

    // A known caller: the number on file and its consent. Otherwise the caller ID, unless that
    // number is opted out on any contact of this business.
    let to = ctx.caller.phone;
    let contactId: string | null = null;
    const last10 = normalizePhoneLast10(ctx.caller.phone);
    if (last10) {
      const { data } = await ctx.admin
        .from("contacts")
        .select("id, phone, sms_opt_out_at")
        .eq("organization_id", ctx.scope.organizationId)
        .eq("company_id", ctx.scope.companyId)
        .eq("phone_last10", last10)
        .order("updated_at", { ascending: false })
        .limit(5);
      const rows = (data ?? []) as Array<{ id: string; phone: string | null; sms_opt_out_at: string | null }>;
      if (rows.some((r) => r.sms_opt_out_at)) return { ok: false, reason: "opted_out", say: "Your number is opted out of our texts, so I can't text it — but I can read it to you." };
      const onFile = rows.find((r) => r.id === ctx.caller.contactId) ?? rows[0];
      if (onFile) {
        to = onFile.phone ?? to;
        contactId = onFile.id;
      }
    }
    if (!to || !last10) return { ok: false, reason: "no_number", say: "Your number came through as private, so I can't text you — but I can read it out." };

    const result = await deliverMessage({
      context: { organizationId: ctx.scope.organizationId, actorProfileId: null, supabase: ctx.admin },
      channel: "sms",
      to,
      body,
      companyId: ctx.scope.companyId,
      contactId,
      consentContact: null,
    });
    if (result.status !== "sent") return { ok: false, reason: result.reason ?? result.status, say: "That text didn't go through — let me read it to you instead." };
    const sentItems = items.filter((i) => !missing.includes(i));
    return {
      ok: true,
      sent: true,
      sent_items: sentItems,
      missing,
      say: `Done — I've texted you our ${spokenList(sentItems)}.${missing.length ? ` I don't have our ${spokenList(missing)} to send.` : ""}`,
    };
  },
};
