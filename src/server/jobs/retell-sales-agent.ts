/**
 * Create or update the ONE shared Retell sales-call agent (docs/sales-calls.md → Setup).
 *
 * Needs RETELL_API_KEY, RETELL_FUNCTION_SECRET and APP_BASE_URL. Re-run any time the tools or
 * analysis fields change: with RETELL_SALES_LLM_ID + RETELL_SALES_AGENT_ID set it UPDATES them in
 * place.
 *
 *   npm run job:retell-sales-agent              # print the config (dry run, the default)
 *   npm run job:retell-sales-agent -- --apply   # create / update it in Retell
 *   npm run job:retell-sales-agent -- --show    # print the model and voice the live agent runs on
 *   npm run job:retell-sales-agent -- --apply --model grok-voice-3.0 [--voice xai-Liora]
 *
 * The model and the voice are left as they are in Retell unless --model / --voice (or
 * RETELL_SALES_AGENT_MODEL / RETELL_SALES_AGENT_VOICE_ID) name one. A speech-to-speech model
 * (grok-voice-3.0, gpt-realtime…) speaks only with its own voices: without --voice it gets
 * xai-Liora.
 *
 * After the first --apply, set the printed RETELL_SALES_AGENT_ID (and RETELL_SALES_LLM_ID) on the
 * web AND worker services (the worker places speed-to-lead calls).
 */
import { createRetellClient } from "@/server/services/retell/provision";
import { buildSalesAgentConfig, describeLiveSalesAgent, ensureSalesAgent } from "@/server/services/voice/sales-agent";

/** `--name value`, or null. */
function flag(name: string): string | null {
  const i = process.argv.indexOf(`--${name}`);
  const value = i >= 0 ? process.argv[i + 1] : undefined;
  return value && !value.startsWith("--") ? value.trim() : null;
}

async function main(): Promise<number> {
  const apply = process.argv.includes("--apply");
  const baseUrl = process.env.APP_BASE_URL?.trim();
  const secret = process.env.RETELL_FUNCTION_SECRET?.trim();
  const apiKey = process.env.RETELL_API_KEY?.trim();
  if (!baseUrl || !secret) {
    console.error("[retell-sales-agent] APP_BASE_URL and RETELL_FUNCTION_SECRET are required.");
    return 1;
  }
  const model = flag("model") ?? (process.env.RETELL_SALES_AGENT_MODEL?.trim() || null);
  const voiceId = flag("voice") ?? (process.env.RETELL_SALES_AGENT_VOICE_ID?.trim() || null);
  const input = { baseUrl, functionSecret: secret, model, voiceId };
  const ids = { llmId: process.env.RETELL_SALES_LLM_ID?.trim() || null, agentId: process.env.RETELL_SALES_AGENT_ID?.trim() || null };
  /** The live agent's model and voice, read back from Retell. */
  const show = async (key: string): Promise<void> => {
    if (!ids.agentId) return;
    const client = createRetellClient(key);
    if (!client.getAgent || !client.getLlm) return;
    const agent = await client.getAgent(ids.agentId);
    const engine = (agent.response_engine ?? {}) as { llm_id?: unknown };
    const llmId = typeof engine.llm_id === "string" ? engine.llm_id : ids.llmId;
    const llm = llmId ? await client.getLlm(llmId) : {};
    for (const line of describeLiveSalesAgent({ llm, agent })) console.log(line);
  };
  if (process.argv.includes("--show")) {
    if (!apiKey || !ids.agentId) {
      console.error("[retell-sales-agent] --show needs RETELL_API_KEY and RETELL_SALES_AGENT_ID.");
      return 1;
    }
    await show(apiKey);
    return 0;
  }
  if (!apply) {
    const config = buildSalesAgentConfig(input);
    const redacted = JSON.stringify({ llm: config.llm, agent: config.agent("<llm_id>") }, null, 2).split(secret).join("<RETELL_FUNCTION_SECRET>");
    console.log(redacted);
    console.log("\n(dry run — pass --apply to create/update it in Retell)");
    return 0;
  }
  if (!apiKey) {
    console.error("[retell-sales-agent] RETELL_API_KEY is required for --apply.");
    return 1;
  }
  const result = await ensureSalesAgent(createRetellClient(apiKey), {
    ...input,
    existing: ids,
  });
  console.log(`RETELL_SALES_LLM_ID=${result.llmId}${result.created.llm ? "   (new)" : ""}`);
  console.log(`RETELL_SALES_AGENT_ID=${result.agentId}${result.created.agent ? "   (new)" : ""}`);
  if (result.llmId !== (process.env.RETELL_SALES_LLM_ID?.trim() || result.llmId)) {
    console.log(`Note: the agent runs on ${result.llmId}, not the RETELL_SALES_LLM_ID that is set. The agent's own LLM was updated; set RETELL_SALES_LLM_ID to it.`);
  }
  const v = result.version === null ? "" : ` (version ${result.version})`;
  if (result.publish === "published") console.log(`Updated and published${v}. Calls get it from now on.`);
  else if (result.publish === "already_published") console.log(`Updated${v}; Retell reports it as published.`);
  else if (result.publish !== "not_needed") {
    console.error(`[retell-sales-agent] Updated${v} but NOT published: ${result.publish.failed}`);
    console.error("[retell-sales-agent] Calls still get the previous version until it is published (Retell dashboard → the agent → Publish).");
    return 1;
  }
  await show(apiKey).catch((err) => console.error(`[retell-sales-agent] Could not read the agent back: ${err instanceof Error ? err.message : err}`));
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error("[retell-sales-agent] FAILED:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
