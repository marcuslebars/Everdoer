/**
 * Create or update the ONE shared Retell sales-call agent (docs/sales-calls.md → Setup).
 *
 * Needs RETELL_API_KEY, RETELL_FUNCTION_SECRET and APP_BASE_URL. Re-run any time the tools or
 * analysis fields change: with RETELL_SALES_LLM_ID + RETELL_SALES_AGENT_ID set it UPDATES them in
 * place.
 *
 *   npm run job:retell-sales-agent              # print the config (dry run, the default)
 *   npm run job:retell-sales-agent -- --apply   # create / update it in Retell
 *
 * After the first --apply, set the printed RETELL_SALES_AGENT_ID (and RETELL_SALES_LLM_ID) on the
 * web AND worker services (the worker places speed-to-lead calls).
 */
import { createRetellClient } from "@/server/services/retell/provision";
import { buildSalesAgentConfig, ensureSalesAgent } from "@/server/services/voice/sales-agent";

async function main(): Promise<number> {
  const apply = process.argv.includes("--apply");
  const baseUrl = process.env.APP_BASE_URL?.trim();
  const secret = process.env.RETELL_FUNCTION_SECRET?.trim();
  const apiKey = process.env.RETELL_API_KEY?.trim();
  if (!baseUrl || !secret) {
    console.error("[retell-sales-agent] APP_BASE_URL and RETELL_FUNCTION_SECRET are required.");
    return 1;
  }
  const input = { baseUrl, functionSecret: secret };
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
    existing: { llmId: process.env.RETELL_SALES_LLM_ID?.trim() || null, agentId: process.env.RETELL_SALES_AGENT_ID?.trim() || null },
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
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error("[retell-sales-agent] FAILED:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
