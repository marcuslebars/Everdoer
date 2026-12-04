/**
 * Copy one Retell agent's model and conversation feel onto other agents (docs/voice-evals.md →
 * "Copying settings"). The source defaults to the shared outbound sales agent
 * (RETELL_SALES_AGENT_ID), whose settings are tuned by hand in the Retell dashboard.
 *
 *   npm run job:retell-copy-settings -- --to agent_abc                  # dry run: what would change
 *   npm run job:retell-copy-settings -- --to agent_abc --voice          # …and the voice too
 *   npm run job:retell-copy-settings -- --to agent_abc,agent_def --apply  # write it and publish
 *   npm run job:retell-copy-settings -- --from agent_xyz --to agent_abc  # a different source
 *   npm run job:retell-copy-settings -- --to agent_abc --also some_field  # copy an extra field
 *
 * Needs RETELL_API_KEY (run it with `railway run --service Everdoer -- …`).
 */
import { createRetellClient } from "@/server/services/retell/provision";
import {
  applyCopy,
  describePlan,
  llmModel,
  planCopy,
  readAgentWithLlm,
} from "@/server/services/voice/agent-feel";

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

function list(value: string | null): string[] {
  return (value ?? "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

async function main(): Promise<number> {
  const apply = process.argv.includes("--apply");
  const voice = process.argv.includes("--voice");
  const apiKey = process.env.RETELL_API_KEY?.trim();
  const from =
    arg("--from") ?? process.env.RETELL_SALES_AGENT_ID?.trim() ?? null;
  const targets = list(arg("--to"));
  const also = list(arg("--also"));
  if (!apiKey) {
    console.error(
      "[retell-copy-settings] RETELL_API_KEY is required (run with: railway run --service Everdoer -- npm run job:retell-copy-settings -- …).",
    );
    return 1;
  }
  if (!from || !targets.length) {
    console.error(
      "[retell-copy-settings] Say which agents to change with --to agent_… (comma-separated). The source is --from agent_…, else RETELL_SALES_AGENT_ID.",
    );
    return 1;
  }
  const client = createRetellClient(apiKey);
  const source = await readAgentWithLlm(client, from);
  console.log(
    `From: ${String(source.agent.agent_name ?? from)} (${from}), model ${llmModel(source.llm) ?? "unknown"}, voice ${String(source.agent.voice_id ?? "unknown")}`,
  );
  let failed = 0;
  for (const to of targets) {
    if (to === from) continue;
    const target = await readAgentWithLlm(client, to);
    console.log(
      `\nTo:   ${String(target.agent.agent_name ?? to)} (${to}), model ${llmModel(target.llm) ?? "unknown"}, voice ${String(target.agent.voice_id ?? "unknown")}`,
    );
    const plan = planCopy(source, target, { voice, also });
    for (const line of describePlan(plan)) console.log(line);
    if (!apply || !plan.changes.length) continue;
    const published = await applyCopy(client, to, target, plan);
    if (typeof published === "object") {
      failed++;
      console.log(
        `  Updated, but publishing failed: ${published.failed}. Publish it in the Retell dashboard.`,
      );
    } else {
      console.log(
        published === "published"
          ? "  Updated and published: callers get it now."
          : published === "already_published"
            ? "  Updated (already live)."
            : "  Updated. Check it's published in the Retell dashboard.",
      );
    }
  }
  if (!apply)
    console.log(
      "\n(dry run — pass --apply to write these changes and publish them)",
    );
  return failed ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(
      "[retell-copy-settings] FAILED:",
      err instanceof Error ? ((err as { detail?: string }).detail ?? err.message) : err,
    );
    process.exit(1);
  });
