/**
 * Copy how one Retell agent sounds and behaves onto another (docs/voice-evals.md → "Copying
 * settings"): the model and the conversation feel (responsiveness, interruptions, backchannel,
 * background noise…), and with `voice` the voice itself and how it's tuned. Used to give Marina
 * the shared outbound agent's settings, which are tuned by hand in the Retell dashboard.
 *
 * Never copied: what makes an agent itself (name, prompt, tools, webhook, post-call analysis,
 * phone-number bindings, language, keywords, call limits). planCopy() is PURE; the job
 * (src/server/jobs/retell-copy-settings.ts) reads both agents, prints the plan, and with --apply
 * writes it and publishes the new version.
 */
import type { RetellClient } from "@/server/services/retell/provision";
import { isSpeechToSpeechModel } from "@/server/services/voice/retell-models";

type Json = Record<string, unknown>;

/** How the conversation feels: copied by default. */
export const FEEL_AGENT_FIELDS = [
  "responsiveness",
  "interruption_sensitivity",
  "enable_backchannel",
  "backchannel_frequency",
  "backchannel_words",
  "reminder_trigger_ms",
  "reminder_max_count",
  "ambient_sound",
  "ambient_sound_volume",
  "normalize_for_speech",
  "denoising_mode",
  "stt_mode",
  "vocab_specialization",
  "begin_message_delay_ms",
  "enable_dynamic_voice_speed",
  "enable_dynamic_responsiveness",
  "enable_colloquial_model",
  "enable_expressive_mode",
  "expressive_emotion_tags",
] as const;

/** The voice and its tuning: copied only with `voice`. */
export const VOICE_AGENT_FIELDS = [
  "voice_id",
  "voice_model",
  "fallback_voice_ids",
  "voice_temperature",
  "voice_speed",
  "volume",
] as const;

/** The model: copied by default. */
export const FEEL_LLM_FIELDS = [
  "model",
  "s2s_model",
  "model_config",
  "model_temperature",
  "model_high_priority",
  "tool_call_strict_mode",
] as const;

/** Fields that make an agent itself, or are Retell's own bookkeeping: never copied, never listed. */
const IDENTITY_FIELDS = new Set([
  "agent_id",
  "agent_name",
  "version",
  "version_title",
  "version_description",
  "base_version",
  "assigned_tags",
  "is_published",
  "last_modification_timestamp",
  "channel",
  "response_engine",
  "webhook_url",
  "webhook_events",
  "webhook_timeout_ms",
  "post_call_analysis_data",
  "post_call_analysis_model",
  "analysis_successful_prompt",
  "analysis_summary_prompt",
  "language",
  "boosted_keywords",
  "pronunciation_dictionary",
  "voicemail_option",
  "voicemail_detection_timeout_ms",
  "voicemail_message",
  "enable_voicemail_detection",
  "max_call_duration_ms",
  "end_call_after_silence_ms",
  "ring_duration_ms",
  "data_storage_setting",
  "opt_in_signed_url",
  "opt_out_sensitive_data_storage",
  "pii_config",
  "user_dtmf_options",
  "allow_user_dtmf",
  "is_transfer_llm",
  "begin_message",
]);

export interface FeelChange {
  where: "agent" | "llm";
  field: string;
  from: unknown;
  to: unknown;
}

export interface CopyPlan {
  agentPatch: Json;
  llmPatch: Json;
  changes: FeelChange[];
  /** Fields the source has set that this doesn't copy (pass them with `also` to copy them too). */
  notCopied: string[];
}

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The model an LLM is on, whichever field holds it. PURE. */
export function llmModel(llm: Json): string | null {
  const cfg = (llm.model_config ?? {}) as { primary?: { model?: unknown } };
  const m = cfg.primary?.model ?? llm.s2s_model ?? llm.model;
  return typeof m === "string" && m.trim() ? m : null;
}

export function isSpeechToSpeechLlm(llm: Json): boolean {
  return (
    (llm.model_config as { type?: unknown } | undefined)?.type === "s2s" ||
    Boolean(llm.s2s_model) ||
    isSpeechToSpeechModel(llmModel(llm))
  );
}

/**
 * What to change on the target so it sounds and behaves like the source. A field the source
 * leaves unset is left alone on the target, except the model fields: moving off a
 * speech-to-speech model clears the target's speech-to-speech settings. PURE; throws when the
 * source is speech-to-speech and `voice` is off (those models only speak in their own voices).
 */
export function planCopy(
  source: { agent: Json; llm: Json },
  target: { agent: Json; llm: Json },
  opts: { voice?: boolean; also?: string[] } = {},
): CopyPlan {
  if (isSpeechToSpeechLlm(source.llm) && !opts.voice) {
    throw new Error(
      `The source agent uses a speech-to-speech model (${llmModel(source.llm)}), which only speaks in its own voices. Run again with --voice to copy the voice too.`,
    );
  }
  const also = (opts.also ?? []).filter((f) => !IDENTITY_FIELDS.has(f));
  const agentFields: string[] = [
    ...FEEL_AGENT_FIELDS,
    ...(opts.voice ? VOICE_AGENT_FIELDS : []),
    ...also,
  ];
  const changes: FeelChange[] = [];
  const agentPatch: Json = {};
  for (const f of agentFields) {
    if (!(f in source.agent) || source.agent[f] === undefined) continue;
    if (same(source.agent[f], target.agent[f])) continue;
    agentPatch[f] = source.agent[f];
    changes.push({
      where: "agent",
      field: f,
      from: target.agent[f] ?? null,
      to: source.agent[f],
    });
  }
  const llmPatch: Json = {};
  const toS2s = isSpeechToSpeechLlm(source.llm);
  const sourceHasConfig = source.llm.model_config != null;
  for (const f of FEEL_LLM_FIELDS) {
    // Retell sets the model in model_config now; the old top-level field only goes when the source has nothing else.
    if (f === "model" && sourceHasConfig) continue;
    let to = source.llm[f];
    if (to === undefined) {
      // Leaving speech-to-speech: clear its settings so the text model takes over.
      if (
        !toS2s &&
        (f === "s2s_model" || f === "model_config") &&
        target.llm[f] != null
      )
        to = null;
      else continue;
    }
    if (same(to, target.llm[f])) continue;
    llmPatch[f] = to;
    changes.push({ where: "llm", field: f, from: target.llm[f] ?? null, to });
  }
  const copied = new Set<string>([...agentFields, ...FEEL_LLM_FIELDS]);
  const notCopied = Object.keys(source.agent)
    .filter(
      (f) =>
        !copied.has(f) &&
        !IDENTITY_FIELDS.has(f) &&
        !(VOICE_AGENT_FIELDS as readonly string[]).includes(f) &&
        source.agent[f] != null,
    )
    .sort();
  return { agentPatch, llmPatch, changes, notCopied };
}

/** The agent's Retell LLM id, or null when it runs on something else (a conversation flow, custom LLM). PURE. */
export function agentLlmId(agent: Json): string | null {
  const engine = (agent.response_engine ?? {}) as {
    type?: unknown;
    llm_id?: unknown;
  };
  return engine.type === "retell-llm" && typeof engine.llm_id === "string"
    ? engine.llm_id
    : null;
}

/** "responsiveness: 0.8 → 1" lines for the job. PURE. */
export function describePlan(plan: CopyPlan): string[] {
  const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
  const lines = plan.changes.length
    ? plan.changes.map(
        (c) =>
          `  ${c.where === "llm" ? "model" : "agent"}  ${c.field}: ${show(c.from)} → ${show(c.to)}`,
      )
    : ["  Nothing to change: it already matches."];
  if (plan.notCopied.length)
    lines.push(
      `  Not copied (add with --also ${plan.notCopied.join(",")}): ${plan.notCopied.join(", ")}`,
    );
  return lines;
}

export interface ReadAgent {
  agent: Json;
  llm: Json;
  llmId: string;
}

export async function readAgentWithLlm(
  client: RetellClient,
  agentId: string,
): Promise<ReadAgent> {
  if (!client.getAgent || !client.getLlm)
    throw new Error("This Retell client can't read agents back.");
  const agent = await client.getAgent(agentId);
  const llmId = agentLlmId(agent);
  if (!llmId)
    throw new Error(
      `Agent ${agentId} doesn't run on a Retell LLM (it uses ${JSON.stringify((agent.response_engine as Json | undefined)?.type ?? "something else")}), so its model can't be copied.`,
    );
  return { agent, llm: await client.getLlm(llmId), llmId };
}

/**
 * Write the plan to the target and publish the result, so callers get it (Retell's updates land
 * on a draft). Returns what happened to the publish; the update itself throws on failure.
 */
export async function applyCopy(
  client: RetellClient,
  targetAgentId: string,
  target: ReadAgent,
  plan: Pick<CopyPlan, "llmPatch" | "agentPatch">,
): Promise<
  "published" | "already_published" | "unknown_version" | { failed: string }
> {
  // A published version (and its LLM) can't be edited: start a new draft from it, like the dashboard does.
  let llmId = target.llmId;
  let llmVersion: number | undefined;
  if (
    target.agent.is_published === true &&
    client.createAgentVersion &&
    client.getAgent &&
    typeof target.agent.version === "number"
  ) {
    await client.createAgentVersion(targetAgentId, target.agent.version);
    const draft = await client.getAgent(targetAgentId);
    const engine = (draft.response_engine ?? {}) as {
      llm_id?: unknown;
      version?: unknown;
    };
    if (typeof engine.llm_id === "string") llmId = engine.llm_id;
    if (typeof engine.version === "number") llmVersion = engine.version;
  }
  if (Object.keys(plan.llmPatch).length)
    await client.updateLlm(llmId, plan.llmPatch, llmVersion);
  if (Object.keys(plan.agentPatch).length)
    await client.updateAgent(targetAgentId, plan.agentPatch);
  if (!client.getAgent || !client.publishAgentVersion) return "unknown_version";
  const after = await client.getAgent(targetAgentId);
  if (after.is_published === true) return "already_published";
  if (typeof after.version !== "number") return "unknown_version";
  try {
    await client.publishAgentVersion(targetAgentId, after.version);
    return "published";
  } catch (err) {
    return { failed: err instanceof Error ? err.message : String(err) };
  }
}
