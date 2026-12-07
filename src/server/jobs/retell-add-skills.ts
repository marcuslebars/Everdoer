/**
 * Add Everdoer's phone skills to a hand-tuned Retell agent (docs/voice-evals.md → "Adding phone
 * skills"): by default alert_owner (emergencies), message_owner, ask_owner + check_owner_reply
 * (ask the owner a caller's question mid-call), text_caller and the visit skills (move or cancel
 * a booked visit), plus a short prompt section on
 * when to use them. Dry run first; --apply writes it to a new draft and publishes it.
 *
 *   npm run job:retell-add-skills -- --to agent_abc                    # dry run
 *   npm run job:retell-add-skills -- --to agent_abc --apply            # write + publish
 *   npm run job:retell-add-skills -- --to agent_abc --only alert_owner,message_owner,business_notes
 *   npm run job:retell-add-skills -- --to agent_abc --transfer +17055550100   # + a warm transfer
 *
 * Needs RETELL_API_KEY, RETELL_FUNCTION_SECRET and APP_BASE_URL (run with `railway run --service Everdoer -- …`).
 */
import { createRetellClient } from "@/server/services/retell/provision";
import { applyCopy, readAgentWithLlm } from "@/server/services/voice/agent-feel";
import { planAddSkills, skillsPromptSection } from "@/server/services/voice/agent-skills";

/**
 * The value after a flag. PowerShell turns `a,b` into separate arguments (npm then passes
 * "a b"), so a flag takes every argument up to the next flag, joined with commas.
 */
function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  if (i < 0) return null;
  const parts: string[] = [];
  for (let j = i + 1; j < process.argv.length && !process.argv[j].startsWith("--"); j++) parts.push(process.argv[j]);
  return parts.length ? parts.join(",") : null;
}

const list = (v: string | null) =>
  (v ?? "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

async function main(): Promise<number> {
  const apply = process.argv.includes("--apply");
  const apiKey = process.env.RETELL_API_KEY?.trim();
  const baseUrl = process.env.APP_BASE_URL?.trim();
  const secret = process.env.RETELL_FUNCTION_SECRET?.trim();
  const targets = list(arg("--to"));
  const only = list(arg("--only"));
  const transferTo = arg("--transfer");
  if (!apiKey || !baseUrl || !secret) {
    console.error("[retell-add-skills] RETELL_API_KEY, APP_BASE_URL and RETELL_FUNCTION_SECRET are required (run with: railway run --service Everdoer -- npm run job:retell-add-skills -- …).");
    return 1;
  }
  if (!targets.length) {
    console.error("[retell-add-skills] Say which agents with --to agent_… (comma-separated).");
    return 1;
  }
  const client = createRetellClient(apiKey);
  let failed = 0;
  for (const to of targets) {
    const target = await readAgentWithLlm(client, to);
    const plan = planAddSkills(target.llm, { baseUrl, functionSecret: secret, only, transferTo });
    console.log(`\n${String(target.agent.agent_name ?? to)} (${to})`);
    console.log(`  Add: ${plan.added.join(", ") || "nothing new"}${plan.refreshed.length ? ` · Refresh: ${plan.refreshed.join(", ")}` : ""}`);
    console.log(plan.promptChanged ? "  Prompt: adds (or updates) this section at the end:" : "  Prompt: already has this section.");
    if (plan.promptChanged) for (const line of skillsPromptSection(plan.skills).split("\n")) console.log(`    ${line}`);
    if (!apply) continue;
    const published = await applyCopy(client, to, target, plan);
    if (typeof published === "object") {
      failed++;
      console.log(`  Updated, but publishing failed: ${published.failed}. Publish it in the Retell dashboard.`);
    } else {
      console.log(published === "published" ? "  Updated and published: callers get it now." : published === "already_published" ? "  Updated (already live)." : "  Updated. Check it's published in the Retell dashboard.");
    }
  }
  if (!apply) console.log("\n(dry run — pass --apply to write these changes and publish them)");
  return failed ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error("[retell-add-skills] FAILED:", err instanceof Error ? ((err as { detail?: string }).detail ?? err.message) : err);
    process.exit(1);
  });
