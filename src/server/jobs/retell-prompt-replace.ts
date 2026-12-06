/**
 * Find-and-replace in a hand-tuned Retell agent's prompt (docs/voice-evals.md → "Editing a
 * prompt"): the main prompt, every state prompt and the opening line. Dry run first (shows each
 * changed line); --apply writes it to a new draft and publishes it.
 *
 *   npm run job:retell-prompt-replace -- --to agent_abc --callback-promise --replace as soon as he can
 *   npm run job:retell-prompt-replace -- --to agent_abc --find within the hour --replace as soon as he can --apply
 *
 * --callback-promise finds any callback-time promise ("within the hour", "within an hour", "in
 * under an hour"…). --find takes a plain phrase (any case). Phrases need no quotes.
 *
 * Needs RETELL_API_KEY (run with `railway run --service Everdoer -- …`).
 */
import { createRetellClient } from "@/server/services/retell/provision";
import { applyCopy, readAgentWithLlm } from "@/server/services/voice/agent-feel";
import { CALLBACK_PROMISE, planPromptReplace } from "@/server/services/voice/agent-prompt-edit";

/** Every argument after a flag up to the next flag. `join` puts them back together. */
function arg(name: string, join: string): string | null {
  const i = process.argv.indexOf(name);
  if (i < 0) return null;
  const parts: string[] = [];
  for (let j = i + 1; j < process.argv.length && !process.argv[j].startsWith("--"); j++) parts.push(process.argv[j]);
  return parts.length ? parts.join(join).trim() : null;
}

async function main(): Promise<number> {
  const apply = process.argv.includes("--apply");
  const apiKey = process.env.RETELL_API_KEY?.trim();
  const targets = (arg("--to", ",") ?? "").split(/[\s,]+/).filter(Boolean);
  const find = process.argv.includes("--callback-promise") ? CALLBACK_PROMISE : arg("--find", " ");
  const replace = arg("--replace", " ");
  if (!apiKey) {
    console.error("[retell-prompt-replace] RETELL_API_KEY is required (run with: railway run --service Everdoer -- npm run job:retell-prompt-replace -- …).");
    return 1;
  }
  if (!targets.length || !find || replace == null) {
    console.error("[retell-prompt-replace] Use: --to agent_… (--find <phrase> | --callback-promise) --replace <phrase> [--apply]");
    return 1;
  }
  const client = createRetellClient(apiKey);
  let failed = 0;
  for (const to of targets) {
    const target = await readAgentWithLlm(client, to);
    const plan = planPromptReplace(target.llm, { find, replace });
    console.log(`\n${String(target.agent.agent_name ?? to)} (${to})`);
    if (!plan.edits.length) {
      console.log("  Nothing to change: no match.");
      continue;
    }
    for (const e of plan.edits) {
      console.log(`  [${e.where}]`);
      console.log(`    - ${e.before}`);
      console.log(`    + ${e.after}`);
    }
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
    console.error("[retell-prompt-replace] FAILED:", err instanceof Error ? ((err as { detail?: string }).detail ?? err.message) : err);
    process.exit(1);
  });
