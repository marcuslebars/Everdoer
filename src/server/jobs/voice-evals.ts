/**
 * Run the voice agent test suite against a Retell agent (docs/voice-evals.md).
 *
 *   npm run job:voice-evals -- --agent agent_abc                       # its own model, every scenario
 *   npm run job:voice-evals -- --agent agent_abc --models gpt-4.1,tell-1   # compare models (copies, never the live agent)
 *   npm run job:voice-evals -- --agent agent_abc --only price,urgent       # just these scenarios
 *   npm run job:voice-evals -- --list                                       # the scenarios
 *
 * Needs RETELL_API_KEY (run it with `railway run --service Everdoer -- …`). Writes the report to
 * voice-evals/<date>-<agent>.md (and .json) in the folder you run it from. Retell bills the
 * simulated calls per message (cents per scenario).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  createRetellTestClient,
  reportMarkdown,
  runVoiceEvals,
} from "@/server/services/voice/evals/run";
import {
  RECEPTIONIST_SCENARIOS,
  SALES_SCENARIOS,
} from "@/server/services/voice/evals/scenarios";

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
  if (process.argv.includes("--list")) {
    for (const s of [...RECEPTIONIST_SCENARIOS, ...SALES_SCENARIOS])
      console.log(`${s.kind.padEnd(12)} ${s.id.padEnd(20)} ${s.title}`);
    return 0;
  }
  const apiKey = process.env.RETELL_API_KEY?.trim();
  const agentId = arg("--agent");
  if (!apiKey) {
    console.error(
      "[voice-evals] RETELL_API_KEY is required (run with: railway run --service Everdoer -- npm run job:voice-evals -- …).",
    );
    return 1;
  }
  if (!agentId) {
    console.error(
      "[voice-evals] Say which agent with --agent agent_… (see docs/voice-evals.md for Marina's and the sales agent's).",
    );
    return 1;
  }
  const timeoutMin = Number(arg("--timeout-min") ?? "20");
  const report = await runVoiceEvals(createRetellTestClient(apiKey), {
    agentId,
    models: list(arg("--models")),
    only: list(arg("--only")),
    callerModel: arg("--caller-model") ?? undefined,
    allowUnmocked: process.argv.includes("--allow-unmocked"),
    timeoutMs:
      Number.isFinite(timeoutMin) && timeoutMin > 0
        ? timeoutMin * 60_000
        : undefined,
    log: (line) => console.log(line),
  });
  const md = reportMarkdown(report);
  console.log(`\n${md}`);
  const dir = join(process.cwd(), "voice-evals");
  mkdirSync(dir, { recursive: true });
  const base = join(
    dir,
    `${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}-${agentId}`,
  );
  writeFileSync(`${base}.md`, md);
  writeFileSync(`${base}.json`, JSON.stringify(report, null, 2));
  console.log(`Saved ${base}.md`);
  return report.results.some((r) => r.error) ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(
      "[voice-evals] FAILED:",
      err instanceof Error ? ((err as { detail?: string }).detail ?? err.message) : err,
    );
    process.exit(1);
  });
