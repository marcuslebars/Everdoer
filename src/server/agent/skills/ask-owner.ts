/**
 * Asking the owner during a live call (docs/front-desk-ai.md → "Asking the owner during a call").
 *
 *   ask_owner         — texts the owner the caller's question ("can you do Saturday?") and waits
 *                       a few seconds for a reply, so the agent can answer while the caller holds.
 *   check_owner_reply — waits a little longer for that reply, later in the call.
 *
 * The owner answers by texting back; owner-channel/entry.ts hands that text to
 * recordOwnerAnswer before anything else reads it. The question carries the caller's name and
 * number, so an unanswered question is already a message: the owner can call them back.
 *
 * Trusted inputs only: the business and the caller come from the call (SkillContext), the
 * owner's number from the company row. The model supplies the question, nothing else.
 */
import type { Tables } from "@/server/db/database.types";
import { normalizePhoneLast10 } from "@/server/services/lead-intake/matching";
import { consumeLimit } from "@/server/services/owner-channel/common";
import { deliverMessage, resolveOwnerContacts } from "@/server/services/workflow-engine/messaging";

import { str, type AdminClient, type Skill, type SkillContext } from "./types";

/** How long ask_owner waits for a reply before handing back to the agent. */
export const ASK_OWNER_WAIT_MS = 10_000;
/** How long check_owner_reply waits. */
export const CHECK_REPLY_WAIT_MS = 15_000;
/** An owner reply counts as the answer for this long after the question (or until the call ends). */
export const QUESTION_TTL_MS = 15 * 60_000;
export const MAX_OWNER_QUESTIONS_PER_CALL = 3;
const POLL_MS = 1_500;

/** Swappable in tests. */
export const askOwnerClock = {
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

type QuestionRow = Tables<"voice_owner_questions">;

function pretty(phone: string | null): string {
  const d = (phone ?? "").replace(/\D/g, "").slice(-10);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : "a private number";
}

/** The text the owner gets. PURE. */
export function ownerQuestionBody(input: { companyName: string; callerName: string | null; callerPhone: string | null; question: string }): string {
  const who = `${input.callerName ? `${input.callerName} · ` : ""}${pretty(input.callerPhone)}`;
  return `❓ Caller on the line now for ${input.companyName}: ${who} asks "${input.question}". Text back your answer and I'll tell them while they hold. (Or call them back.)`;
}

async function ownerFirstName(admin: AdminClient, organizationId: string): Promise<string | null> {
  try {
    const { data } = await admin.from("organization_memberships").select("profile_id").eq("organization_id", organizationId).eq("role", "owner").limit(1);
    const profileId = ((data ?? []) as Array<{ profile_id: string }>)[0]?.profile_id;
    if (!profileId) return null;
    const { data: profile } = await admin.from("profiles").select("full_name").eq("id", profileId).maybeSingle();
    return (profile as { full_name: string | null } | null)?.full_name?.trim().split(/\s+/)[0] || null;
  } catch {
    return null;
  }
}

async function readQuestion(admin: AdminClient, id: string): Promise<QuestionRow | null> {
  const { data } = await admin.from("voice_owner_questions").select("*").eq("id", id).maybeSingle();
  return (data ?? null) as QuestionRow | null;
}

/** Polls for the owner's answer until it arrives or `waitMs` passes. */
async function waitForAnswer(admin: AdminClient, id: string, waitMs: number): Promise<QuestionRow | null> {
  const until = askOwnerClock.now() + waitMs;
  for (;;) {
    const row = await readQuestion(admin, id);
    if (row?.status === "answered" && row.answer) return row;
    if (askOwnerClock.now() + POLL_MS > until) return row;
    await askOwnerClock.sleep(POLL_MS);
  }
}

function answered(row: QuestionRow, owner: string): Record<string, unknown> & { ok: boolean } {
  return {
    ok: true,
    answered: true,
    owner_reply: row.answer,
    how_to_answer: `Tell the caller what ${owner} said, in your own words and kindly. Don't add or promise anything ${owner} didn't say; if it needs booking or a price, use your tools as usual.`,
  };
}

export const askOwner: Skill = {
  name: "ask_owner",
  description:
    "Ask the owner a quick question by text RIGHT NOW while the caller holds — when the caller asks something only the owner can answer (\"can he fit me in Saturday?\", \"does he do this kind of job?\", \"can he do it for less?\"). Waits a few seconds for the reply. One short question at a time; not for emergencies (alert_owner) or plain messages (message_owner).",
  parameters: {
    type: "object",
    properties: {
      question: { type: "string", description: "The caller's question for the owner, in one short sentence with the key details (what, where, when)." },
      caller_name: { type: "string", description: "The caller's name, if they gave it." },
    },
    required: ["question"],
  },
  channels: ["voice"],
  voice: { speakDuring: "Tell the caller you're texting the owner now and it'll take a few seconds.", timeoutMs: ASK_OWNER_WAIT_MS + 10_000 },
  async run(ctx, input) {
    const question = str(input.question, 300);
    if (!question) return { ok: false, reason: "no_question", say: "What would you like me to ask?" };
    const callKey = ctx.callId ?? ctx.caller.phone ?? "unknown";
    if (!(await consumeLimit(ctx.admin, `voice_ask_owner:${callKey}`, MAX_OWNER_QUESTIONS_PER_CALL, 3_600))) {
      return { ok: true, sent: false, reason: "limit", say: "I've already sent a few questions over — let me take a message and they'll call you back with the details." };
    }
    const { data } = await ctx.admin
      .from("companies")
      .select("id, name, owner_email, owner_phone_e164")
      .eq("organization_id", ctx.scope.organizationId)
      .eq("id", ctx.scope.companyId)
      .maybeSingle();
    const company = data as Pick<Tables<"companies">, "id" | "name" | "owner_email" | "owner_phone_e164"> | null;
    const context = { organizationId: ctx.scope.organizationId, actorProfileId: null, supabase: ctx.admin };
    const ownerPhone = company ? (await resolveOwnerContacts(context, company)).phone : null;
    const last10 = normalizePhoneLast10(ownerPhone);
    if (!company || !ownerPhone || !last10) {
      return { ok: false, reason: "no_owner_phone", say: "I can't reach the owner by text right now. Let me take a message so they can call you back." };
    }
    const owner = (await ownerFirstName(ctx.admin, ctx.scope.organizationId)) ?? "the owner";
    const callerName = str(input.caller_name, 80) ?? ctx.caller.name;
    const { data: row, error } = await ctx.admin
      .from("voice_owner_questions")
      .insert({
        organization_id: ctx.scope.organizationId,
        company_id: ctx.scope.companyId,
        call_id: (ctx.callId ?? `nocall:${ctx.caller.phone ?? "unknown"}`).slice(0, 200),
        owner_phone_last10: last10,
        caller_phone: ctx.caller.phone?.slice(0, 30) ?? null,
        caller_name: callerName,
        question,
        status: "waiting",
        expires_at: new Date(ctx.nowMs + QUESTION_TTL_MS).toISOString(),
      })
      .select("id")
      .single();
    if (error || !row) throw new Error(`voice_owner_questions insert failed: ${error?.message ?? "no row"}`);
    const id = (row as { id: string }).id;

    const sent = await deliverMessage({
      context,
      channel: "sms",
      to: ownerPhone,
      body: ownerQuestionBody({ companyName: company.name, callerName, callerPhone: ctx.caller.phone, question }),
      companyId: company.id,
      contactId: null,
      consentContact: null,
    });
    if (sent.status !== "sent") {
      await ctx.admin.from("voice_owner_questions").update({ status: "not_sent" }).eq("id", id);
      return { ok: false, reason: "not_sent", say: `I couldn't get through to ${owner} just now. Let me take a message so they can call you back.` };
    }

    const reply = await waitForAnswer(ctx.admin, id, ASK_OWNER_WAIT_MS);
    if (reply?.status === "answered" && reply.answer) return answered(reply, owner);
    return {
      ok: true,
      answered: false,
      what_next: `No reply yet. Keep helping the caller (or ask if they can hold a moment), then call check_owner_reply. If ${owner} still hasn't answered, tell the caller ${owner} has their question and number and will get back to them.`,
      say: `I've texted ${owner} your question — they usually reply quickly. Can you hold a moment while I check?`,
    };
  },
};

export const checkOwnerReply: Skill = {
  name: "check_owner_reply",
  description: "After ask_owner had no reply yet: wait a little longer for the owner's answer to the caller's question.",
  parameters: { type: "object", properties: {} },
  channels: ["voice"],
  voice: { speakDuring: "Say you're checking whether the owner has replied.", timeoutMs: CHECK_REPLY_WAIT_MS + 8_000 },
  async run(ctx) {
    const owner = (await ownerFirstName(ctx.admin, ctx.scope.organizationId)) ?? "the owner";
    const { data } = await ctx.admin
      .from("voice_owner_questions")
      .select("*")
      .eq("organization_id", ctx.scope.organizationId)
      .eq("company_id", ctx.scope.companyId)
      .eq("call_id", (ctx.callId ?? `nocall:${ctx.caller.phone ?? "unknown"}`).slice(0, 200))
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const question = (data ?? null) as QuestionRow | null;
    if (!question || question.status === "not_sent") {
      return { ok: false, reason: "no_question", say: "I don't have a question waiting with the owner. Would you like me to ask, or take a message?" };
    }
    const reply = question.status === "answered" && question.answer ? question : await waitForAnswer(ctx.admin, question.id, CHECK_REPLY_WAIT_MS);
    if (reply?.status === "answered" && reply.answer) return answered(reply, owner);
    return {
      ok: true,
      answered: false,
      say: `No reply yet — ${owner} must be tied up on a job. They have your question and your number, so they'll get back to you as soon as they can.`,
    };
  },
};

/**
 * An owner's text that answers a question a caller asked: the newest waiting question for this
 * phone at one of their businesses, still within QUESTION_TTL_MS. "answered" when the call is
 * still on (the agent relays it); "ended" when the caller already hung up (the answer is kept on
 * the question). Null: no question waiting, so the text takes its usual path.
 */
export async function recordOwnerAnswer(
  admin: AdminClient,
  input: { fromPhone: string; body: string; companyIds: string[]; nowMs: number },
): Promise<{ outcome: "answered" | "ended"; question: QuestionRow } | null> {
  const last10 = normalizePhoneLast10(input.fromPhone);
  const answer = input.body.trim().slice(0, 600);
  if (!last10 || !answer || input.companyIds.length === 0) return null;
  const { data } = await admin
    .from("voice_owner_questions")
    .select("*")
    .eq("owner_phone_last10", last10)
    .eq("status", "waiting")
    .in("company_id", input.companyIds)
    .gt("expires_at", new Date(input.nowMs).toISOString())
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const question = (data ?? null) as QuestionRow | null;
  if (!question) return null;
  // A finished call has a post-call record.
  const { data: ended } = await admin.from("retell_calls").select("id").eq("call_id", question.call_id).limit(1).maybeSingle();
  const status = ended ? "expired" : "answered";
  const { data: updated } = await admin
    .from("voice_owner_questions")
    .update({ status, answer, answered_at: new Date(input.nowMs).toISOString() })
    .eq("id", question.id)
    .eq("status", "waiting")
    .select("*")
    .maybeSingle();
  if (!updated) return null;
  return { outcome: ended ? "ended" : "answered", question: updated as QuestionRow };
}

/** The owner's confirmation text after their answer was captured. PURE. */
export function ownerAnswerAck(result: { outcome: "answered" | "ended"; question: Pick<QuestionRow, "caller_name" | "caller_phone"> }): string {
  const first = result.question.caller_name?.split(/\s+/)[0] || null;
  if (result.outcome === "answered") return `Got it — telling ${first ?? "the caller"} now.`;
  return `${first ?? "That caller"} already hung up, so I couldn't pass that on. Their number: ${pretty(result.question.caller_phone)}.`;
}
