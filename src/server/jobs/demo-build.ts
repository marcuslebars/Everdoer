/**
 * Operator tool for preview builds (docs/live-demo.md, "Preview builds"): run one against a real
 * website from a terminal and see exactly what a visitor's page would be sent, how long it took
 * and what it cost. Use it to try a site before a demo, to compare the model settings, and to
 * see what builds have been doing.
 *
 *   npm run job:demo-build                               # switches, the daily cap, the last day's builds
 *   npm run job:demo-build -- --site acme.ca             # build it: every event, the card, seconds, tokens, cost
 *   npm run job:demo-build -- --site acme.ca --thinking  # the same with the model thinking first (compare the two)
 *   npm run job:demo-build -- --site acme.ca --prompt    # also print the receptionist prompt it drafted
 *   npm run job:demo-build -- --site acme.ca --tests     # then run the practice chats: each result, the score, seconds, tokens, cost
 *   npm run job:demo-build -- --site acme.ca --tests --chats   # and print every chat in full
 *   npm run job:demo-build -- --sweep                    # fail builds a restart left unfinished (the scheduler does this every minute)
 *
 * --site makes real model calls (ANTHROPIC_API_KEY) and counts toward DEMO_BUILD_DAILY_CAP like
 * any build. It opens its own session, runs the build in this process and ends the session. It
 * talks to the database directly, so it works whether or not the public routes are switched on.
 * Needs the service-role Supabase env and EVERDOER_CALLBACK_COMPANY_ID.
 */
import { isAIConfigured, type AiUsageMeta } from "@/server/ai/claude";
import { draftCatalogFromText } from "@/server/ai/catalog-parser";
import { getPreviewCallerModel, getPreviewModel, previewThinks } from "@/server/ai/config";
import { gradePracticeChat, practiceAgentTurn, practiceCallerTurn } from "@/server/ai/practice-chat";
import { aiRatesPerMTok, tokenCostCents } from "@/server/ai/pricing";
import { runPreviewBuild, sessionEmitter } from "@/server/services/demo-sessions/build";
import { insertBuild, storeBuildTests, sweepStuckDemoBuilds } from "@/server/services/demo-sessions/build-store";
import type { AgentCard } from "@/server/services/demo-sessions/card";
import { demoBuildDailyCap, DEMO_BUILD_TIMEOUT_MS, liveDemoEnabled, previewBuildsEnabled } from "@/server/services/demo-sessions/config";
import { practiceTranscript, runPracticeChats, type PracticeOutcome } from "@/server/services/demo-sessions/practice";
import { createDemoSession, endDemoSession, resolveDemoOwner } from "@/server/services/demo-sessions/store";
import { checkPreviewWebsite } from "@/server/services/demo-sessions/website";
import { recordAiUsageSafe } from "@/server/services/usage";
import { createSupabaseAdminClient } from "@/server/supabase/admin";

const TAG = "[demo-build]";

function valueAfter(flag: string): string | null {
  const at = process.argv.indexOf(flag);
  const value = at < 0 ? undefined : process.argv[at + 1];
  return value && !value.startsWith("--") ? value : null;
}

function costCents(calls: AiUsageMeta[]): number {
  let cents = 0;
  for (const call of calls) {
    const rates = aiRatesPerMTok(call.model);
    cents +=
      tokenCostCents(call.usage.inputTokens, rates.input) +
      tokenCostCents(call.usage.cacheWriteTokens, rates.cacheWrite) +
      tokenCostCents(call.usage.cacheReadTokens, rates.cacheRead) +
      tokenCostCents(call.usage.outputTokens, rates.output);
  }
  return cents;
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

async function main(): Promise<number> {
  const admin = createSupabaseAdminClient();
  const has = (flag: string): boolean => process.argv.includes(flag);

  if (has("--sweep")) {
    const failed = await sweepStuckDemoBuilds(admin, Date.now());
    console.log(`${TAG} ${failed} unfinished build(s) failed and their pages told.`);
    return 0;
  }

  if (has("--site")) {
    const site = checkPreviewWebsite(valueAfter("--site"));
    if (site.ok === false) {
      console.error(`${TAG} ${site.error} (${site.code})`);
      return 1;
    }
    if (!isAIConfigured()) {
      console.error(`${TAG} ANTHROPIC_API_KEY is not set here: a build needs it.`);
      return 1;
    }
    const owner = await resolveDemoOwner(admin);
    const session = owner ? await createDemoSession({ source: "operator" }, { admin }) : null;
    if (!owner || !session) {
      console.error(`${TAG} no Everdoer company: set EVERDOER_CALLBACK_COMPANY_ID (npm run job:everdoer-callback-setup prints it).`);
      return 1;
    }

    const model = getPreviewModel();
    const thinking = has("--thinking") || previewThinks() ? "adaptive" : "off";
    console.log(`${TAG} building ${site.website} with ${model} (thinking ${thinking}); limit ${seconds(DEMO_BUILD_TIMEOUT_MS)}`);
    const inserted = await insertBuild({ id: session.id, organizationId: owner.organizationId }, { website: site.website, siteKey: site.siteKey }, { admin });
    if (inserted === "active") throw new Error("a new session already has a build (this should not happen)");

    const startedMs = Date.now();
    const calls: AiUsageMeta[] = [];
    /** How many of `calls` were the build's own (the rest are the practice chats'). */
    let buildCalls: number | null = null;
    const append = sessionEmitter(session.id);
    const result = await runPreviewBuild(
      { buildId: inserted.id, session: { id: session.id, organizationId: owner.organizationId, companyId: owner.companyId }, website: site.website },
      {
        draftCatalog: (text, signal) => draftCatalogFromText(text, { model, thinking, signal }),
        emit: async (event) => {
          console.log(`  +${seconds(Date.now() - startedMs).padStart(6)}  ${event.type}  ${JSON.stringify(event.payload)}`);
          await append(event);
        },
        recordUsage: async (usage) => {
          calls.push(usage);
          await recordAiUsageSafe({ organizationId: owner.organizationId, companyId: owner.companyId, model: usage.model, responseId: usage.responseId, usage: usage.usage });
        },
        // --tests runs the practice chats whether or not EVERDOER_LIVE_DEMO_TESTS is set here: this is how their cost is measured before it is.
        ...(has("--tests")
          ? {
              practice: (card: AgentCard, prompt: string, hooks: Parameters<typeof runPracticeChats>[3]) => {
                buildCalls = calls.length;
                console.log(`\n${TAG} practice chats: agent and grader ${model}, caller ${getPreviewCallerModel()}`);
                return runPracticeChats(
                  card,
                  prompt,
                  {
                    agent: (input) => practiceAgentTurn({ model, ...input }),
                    caller: (input) => practiceCallerTurn({ model: getPreviewCallerModel(), ...input }),
                    grade: (input) => gradePracticeChat({ model, ...input }),
                  },
                  {
                    ...hooks,
                    onChat: (scenario, chat, item, evidence) => {
                      if (!has("--chats")) return;
                      console.log(`\n── ${scenario.name}: ${item.result.toUpperCase()} (${item.note}) ──`);
                      if (evidence) console.log(`The grader pointed to: "${evidence}"`);
                      console.log(practiceTranscript(chat, card.greeting));
                    },
                  },
                );
              },
              storeTests: async (tests: PracticeOutcome) => {
                await storeBuildTests(inserted.id, tests, { admin }).catch((err: unknown) =>
                  console.warn(`${TAG} the practice chats weren't stored (run 20261213100000_demo_build_tests.sql): ${err instanceof Error ? err.message : String(err)}`),
                );
              },
            }
          : {}),
      },
    );
    const tookMs = Date.now() - startedMs;
    await endDemoSession(session.id, "operator", { admin });

    const input = calls.reduce((sum, call) => sum + call.usage.inputTokens + call.usage.cacheReadTokens + call.usage.cacheWriteTokens, 0);
    const output = calls.reduce((sum, call) => sum + call.usage.outputTokens, 0);
    console.log("");
    console.log(`${TAG} ${result.status}${result.status === "failed" ? ` (${result.code})` : ""} in ${seconds(tookMs)}`);
    console.log(`${TAG} ${calls.length} model call(s): ${input} tokens in, ${output} out, about $${(costCents(calls) / 100).toFixed(2)} (set AI_PRICE_SONNET_* for an exact figure)`);
    if (result.status !== "done") return 1;

    const card = result.card;
    console.log("");
    console.log(`${card.name}${card.nameFromSite ? "" : "  (the site states no business name)"}`);
    console.log(`  site:   ${card.site}   pages read: ${card.pages.join(", ")}`);
    console.log(`  trade:  ${card.trade.words ?? "(not stated)"}${card.trade.label ? `  [${card.trade.label}]` : ""}`);
    console.log(`  area:   ${card.area ?? "(not stated)"}`);
    console.log(`  phone:  ${card.phone ?? "(not found)"}   hours: ${card.hours ?? "(not stated)"}`);
    console.log(`  services (${card.services.length}):`);
    for (const service of card.services) console.log(`    - ${service.name}${service.price ? `  ${service.price}  (from ${service.from ?? "/"})` : "  (no price on the site)"}`);
    for (const [title, lines] of [
      ["does on her own", card.does],
      ["checks with the owner first", card.asks],
      ["never does", card.never],
      ["would ask the owner", card.questions],
    ] as const) {
      console.log(`  ${title}:`);
      for (const line of lines) console.log(`    - ${line}`);
    }
    console.log(`  greeting: ${card.greeting}`);

    if (result.tests) {
      const tests = result.tests;
      const theirs = calls.slice(buildCalls ?? calls.length);
      const tokensIn = theirs.reduce((sum, call) => sum + call.usage.inputTokens + call.usage.cacheReadTokens + call.usage.cacheWriteTokens, 0);
      const cached = theirs.reduce((sum, call) => sum + call.usage.cacheReadTokens, 0);
      const tokensOut = theirs.reduce((sum, call) => sum + call.usage.outputTokens, 0);
      console.log("");
      console.log(`  practice chats: ${tests.passed} of ${tests.of} passed${tests.skipped ? `  (${tests.skipped} left out: not run or not marked in time)` : ""}`);
      for (const item of tests.items) console.log(`    ${item.result === "passed" ? "✓" : "✗"} ${item.name}: ${item.note}`);
      for (const question of tests.questions) console.log(`    ? ${question}`);
      console.log(`${TAG} practice chats took ${seconds(tests.ms)}: ${theirs.length} model call(s), ${tokensIn} tokens in (${cached} read from cache), ${tokensOut} out, about $${(costCents(theirs) / 100).toFixed(2)}`);
    } else if (has("--tests")) {
      console.log(`\n${TAG} no practice chats were run for this card.`);
    }

    if (has("--prompt")) {
      const { data, error } = await admin.from("demo_builds").select("prompt").eq("id", inserted.id).maybeSingle();
      if (error) throw new Error(`prompt lookup failed: ${error.message}`);
      console.log("\n── The receptionist prompt (stored with the build; never sent to a page) ──\n");
      console.log(data?.prompt ?? "(none stored)");
    }
    return 0;
  }

  // No flag: where things stand.
  const owner = await resolveDemoOwner(admin);
  const cap = demoBuildDailyCap();
  console.log(`${TAG} live demo routes: ${liveDemoEnabled() ? "ON" : "off"};  preview builds: ${previewBuildsEnabled() ? "ON" : "off (EVERDOER_LIVE_DEMO_BUILDS is not 1 here, or the live demo is off)"}`);
  console.log(`${TAG} model: ${getPreviewModel()} (thinking ${previewThinks() ? "on" : "off"});  ANTHROPIC_API_KEY ${isAIConfigured() ? "set" : "NOT set"};  TURNSTILE_SECRET_KEY ${process.env.TURNSTILE_SECRET_KEY ? "set" : "NOT set"}`);
  if (!owner) {
    console.log(`${TAG} no Everdoer company: EVERDOER_CALLBACK_COMPANY_ID is unset or names no company.`);
    return 0;
  }
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { data, error } = await admin
    .from("demo_builds")
    .select("site_key, status, failure, reused_from, pages, services, priced, input_tokens, output_tokens, created_at, started_at, finished_at")
    .eq("organization_id", owner.organizationId)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw new Error(`build lookup failed: ${error.message}`);
  const rows = data ?? [];
  const fresh = rows.filter((row) => !row.reused_from);
  const by = (status: string): number => rows.filter((row) => row.status === status).length;
  console.log(`${TAG} last 24 hours: ${fresh.length} of ${cap} builds used (${rows.length - fresh.length} more shown again from a recent build)`);
  console.log(`${TAG}   done ${by("done")}, failed ${by("failed")}, running ${by("running")}, queued ${by("queued")}`);
  const failures = new Map<string, number>();
  for (const row of rows) if (row.status === "failed") failures.set(row.failure ?? "unknown", (failures.get(row.failure ?? "unknown") ?? 0) + 1);
  if (failures.size > 0) console.log(`${TAG}   failures: ${[...failures].map(([code, n]) => `${code} ${n}`).join(", ")}`);
  const tokensIn = rows.reduce((sum, row) => sum + row.input_tokens, 0);
  const tokensOut = rows.reduce((sum, row) => sum + row.output_tokens, 0);
  console.log(`${TAG}   tokens: ${tokensIn} in, ${tokensOut} out`);
  for (const row of rows.slice(0, 12)) {
    const took = row.started_at && row.finished_at ? seconds(Date.parse(row.finished_at) - Date.parse(row.started_at)) : "-";
    const what = row.status === "done" ? `${row.pages ?? 0} pages, ${row.services ?? 0} services, ${row.priced ?? 0} priced${row.reused_from ? " (shown again)" : ""}` : (row.failure ?? "");
    console.log(`    ${row.created_at.slice(0, 16).replace("T", " ")}  ${row.status.padEnd(7)} ${took.padStart(6)}  ${row.site_key}  ${what}`);
  }
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`${TAG} FAILED:`, err instanceof Error ? err.message : err);
    process.exit(1);
  });
