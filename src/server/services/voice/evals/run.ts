/**
 * Run the voice agent test suite against a Retell agent (docs/voice-evals.md). For each model
 * asked for, it makes Retell simulation test cases from evals/scenarios.ts (a simulated caller,
 * the checks, and fake results for every tool so nothing real happens), runs them as one batch,
 * waits, collects pass/fail with Retell's explanations, then deletes what it made.
 *
 * Trying another model never touches the live agent: the run copies the agent's LLM with that
 * model, tests the copy, and deletes it afterwards.
 */
import { modelFields } from "@/server/services/voice/retell-models";
import { agentLlmId, llmModel } from "@/server/services/voice/agent-feel";
import {
  agentInstructions,
  defaultMocks,
  isPassthroughLlm,
  readAgentTools,
  sampleSalesPrompt,
  scenarioInstructions,
  scenarioMetrics,
  scenarioMocks,
  scenariosFor,
  type EvalKind,
  type EvalScenario,
} from "@/server/services/voice/evals/scenarios";

type Json = Record<string, unknown>;

/** The Retell calls the suite needs (createRetellTestClient is the real one). */
export interface RetellTestClient {
  getAgent(agentId: string): Promise<Json>;
  getLlm(llmId: string): Promise<Json>;
  createLlm(body: Json): Promise<{ llm_id: string }>;
  deleteLlm(llmId: string): Promise<void>;
  /** Retell only tests an LLM that an agent uses, so a model copy gets a temporary agent too (no phone number). */
  createAgent(body: Json): Promise<{ agent_id: string }>;
  deleteAgent(agentId: string): Promise<void>;
  createTestCase(body: Json): Promise<{ test_case_definition_id: string }>;
  deleteTestCase(id: string): Promise<void>;
  createBatch(body: Json): Promise<{ test_case_batch_job_id: string }>;
  getBatch(
    id: string,
  ): Promise<{
    status: string;
    pass_count: number;
    fail_count: number;
    error_count: number;
    total_count: number;
  }>;
  listRuns(
    batchId: string,
    paginationKey?: string | null,
  ): Promise<{
    items: Json[];
    has_more: boolean;
    pagination_key?: string | null;
  }>;
}

const RETELL = "https://api.retellai.com";

export function createRetellTestClient(apiKey: string): RetellTestClient {
  const call = async (
    method: string,
    path: string,
    body?: unknown,
  ): Promise<unknown> => {
    const res = await fetch(`${RETELL}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        `Retell ${method} ${path} failed (${res.status})${text ? `: ${text.slice(0, 300)}` : ""}`,
      );
    }
    if (res.status === 204) return {};
    return res.json().catch(() => ({}));
  };
  return {
    getAgent: (id) => call("GET", `/get-agent/${id}`) as Promise<Json>,
    getLlm: (id) => call("GET", `/get-retell-llm/${id}`) as Promise<Json>,
    createLlm: (b) =>
      call("POST", "/create-retell-llm", b) as Promise<{ llm_id: string }>,
    deleteLlm: async (id) =>
      void (await call("DELETE", `/delete-retell-llm/${id}`)),
    createAgent: (b) =>
      call("POST", "/create-agent", b) as Promise<{ agent_id: string }>,
    deleteAgent: async (id) =>
      void (await call("DELETE", `/delete-agent/${id}`)),
    createTestCase: (b) =>
      call("POST", "/create-test-case-definition", b) as Promise<{
        test_case_definition_id: string;
      }>,
    deleteTestCase: async (id) =>
      void (await call("DELETE", `/delete-test-case-definition/${id}`)),
    createBatch: (b) =>
      call("POST", "/create-batch-test", b) as Promise<{
        test_case_batch_job_id: string;
      }>,
    getBatch: (id) =>
      call("GET", `/get-batch-test/${id}`) as ReturnType<
        RetellTestClient["getBatch"]
      >,
    listRuns: (id, key) =>
      call(
        "GET",
        `/v2/list-test-runs/${id}?limit=200${key ? `&pagination_key=${encodeURIComponent(key)}` : ""}`,
      ) as ReturnType<RetellTestClient["listRuns"]>,
  };
}

/** Read-only and bookkeeping fields dropped when an LLM is copied to try another model. */
const LLM_READ_ONLY = [
  "llm_id",
  "version",
  "is_published",
  "last_modification_timestamp",
  "creation_timestamp",
];

/** The body that creates a copy of `llm` on `model` (text or speech-to-speech). PURE. */
export function llmCopyBody(llm: Json, model: string): Json {
  const body: Json = {};
  for (const [k, v] of Object.entries(llm))
    if (!LLM_READ_ONLY.includes(k) && v !== null && v !== undefined)
      body[k] = v;
  delete body.model;
  delete body.s2s_model;
  delete body.model_config;
  const fields = modelFields(model);
  // Text models go in model_config too (Retell's current field; the old top-level one only takes older models).
  return {
    ...body,
    ...(fields.model
      ? { model_config: { type: "cascading", primary: { model } } }
      : fields),
  };
}

export interface CaseResult {
  scenario: string;
  title: string;
  status: "pass" | "fail" | "error" | "pending";
  why: string | null;
  /** The simulated call, one line per turn (failed and errored cases only). */
  transcript?: string[];
}

const MAX_TRANSCRIPT_LINES = 40;

/** One line for a transcript entry: "Agent: …", "Caller: …" or "[tool name(args) → result]". PURE. */
function transcriptLine(m: Json): string | null {
  const role = String(m.role ?? m.speaker ?? m.type ?? "").toLowerCase();
  const text = typeof m.content === "string" ? m.content : typeof m.text === "string" ? m.text : typeof m.message === "string" ? m.message : null;
  const short = (v: unknown, n = 160) => {
    const t = (typeof v === "string" ? v : JSON.stringify(v ?? "")).replace(/\s+/g, " ").trim();
    return t.length > n ? `${t.slice(0, n - 1)}…` : t;
  };
  if (role.includes("tool_call_invocation") || role === "tool_call" || (m.name && m.arguments !== undefined)) {
    return `[tool ${String(m.name ?? m.tool_name ?? "?")}(${short(m.arguments, 120)})]`;
  }
  if (role.includes("tool_call_result") || role === "tool" || role === "tool_result") return `[→ ${short(text ?? m.result ?? m.content, 120)}]`;
  if (!text?.trim()) return null;
  const who = role === "agent" || role === "assistant" ? "Agent" : role === "user" || role === "caller" ? "Caller" : role ? role[0].toUpperCase() + role.slice(1) : "?";
  return `${who}: ${short(text, 300)}`;
}

/**
 * The simulated call from a Retell test run's `transcript_snapshot` (its shape isn't documented,
 * so: the first list of turns found inside it), trimmed. PURE.
 */
export function runTranscript(snapshot: unknown, maxLines: number = MAX_TRANSCRIPT_LINES): string[] {
  const seen = new Set<unknown>();
  const find = (v: unknown, depth: number): Json[] | null => {
    if (!v || typeof v !== "object" || depth > 5 || seen.has(v)) return null;
    seen.add(v);
    if (Array.isArray(v)) {
      const turns = v.filter((x): x is Json => !!x && typeof x === "object" && ("role" in x || "speaker" in x) && ("content" in x || "text" in x || "message" in x || "name" in x));
      if (turns.length >= 1 && turns.length >= v.length / 2) return turns;
      for (const x of v) {
        const hit = find(x, depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    for (const x of Object.values(v as Json)) {
      const hit = find(x, depth + 1);
      if (hit) return hit;
    }
    return null;
  };
  const turns = find(snapshot, 0) ?? [];
  const lines = turns.map(transcriptLine).filter((l): l is string => !!l);
  return lines.length > maxLines ? [...lines.slice(0, maxLines), `… (${lines.length - maxLines} more)`] : lines;
}

export interface ModelResult {
  model: string;
  /** True when this was a temporary copy of the agent's LLM on another model. */
  copy: boolean;
  passed: number;
  failed: number;
  errored: number;
  total: number;
  cases: CaseResult[];
  error: string | null;
}

export interface EvalReport {
  agentId: string;
  agentName: string;
  kind: EvalKind;
  liveModel: string | null;
  scenarios: number;
  skipped: Array<{ id: string; why: string }>;
  results: ModelResult[];
}

export interface RunOptions {
  agentId: string;
  /** Models to try; empty = only the agent's own. The agent's own model is tested as it is. */
  models?: string[];
  /** Only these scenario ids. */
  only?: string[];
  /** The model that plays the caller. */
  callerModel?: string;
  /** Run even though the agent has tools the suite can't fake (they'd run for real). */
  allowUnmocked?: boolean;
  timeoutMs?: number;
  pollMs?: number;
  log?: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_CALLER_MODEL = "gpt-5.5";

/** Status of one Retell test run as ours. PURE. */
function caseStatus(s: unknown): CaseResult["status"] {
  return s === "pass" || s === "fail" || s === "error" ? s : "pending";
}

export async function runVoiceEvals(
  client: RetellTestClient,
  opts: RunOptions,
): Promise<EvalReport> {
  const log = opts.log ?? (() => {});
  const sleep =
    opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const agent = await client.getAgent(opts.agentId);
  const llmId = agentLlmId(agent);
  if (!llmId)
    throw new Error(
      "This agent doesn't run on a Retell LLM, so Retell's simulation tests can't run on it.",
    );
  const llm = await client.getLlm(llmId);
  const tools = readAgentTools(llm);
  if (tools.unknown.length && !opts.allowUnmocked) {
    throw new Error(
      `The agent has tools the suite can't fake, which would run for real in a test: ${tools.unknown.join(", ")}. Pass --allow-unmocked only if they're safe.`,
    );
  }
  const kind: EvalKind = isPassthroughLlm(llm) ? "sales" : "receptionist";
  const { run, skipped } = scenariosFor(kind, tools, opts.only);
  if (!run.length) throw new Error("No scenarios to run for this agent.");
  const liveModel = llmModel(llm);
  const models = [
    ...new Set(opts.models?.length ? opts.models : [liveModel ?? ""]),
  ].filter(Boolean);
  const report: EvalReport = {
    agentId: opts.agentId,
    agentName: String(agent.agent_name ?? opts.agentId),
    kind,
    liveModel,
    scenarios: run.length,
    skipped,
    results: [],
  };
  const mocks = defaultMocks(tools, llm);
  const instructions = agentInstructions(llm, kind === "sales" ? sampleSalesPrompt() : null);
  const dynamicVariables: Record<string, string> =
    kind === "sales"
      ? {
          system_prompt: sampleSalesPrompt(),
          customer_name: "Jamie",
          company_name: "Northshore Snow & Lawn",
        }
      : {};

  for (const model of models) {
    const isLive = model === liveModel;
    const result: ModelResult = {
      model,
      copy: !isLive,
      passed: 0,
      failed: 0,
      errored: 0,
      total: run.length,
      cases: [],
      error: null,
    };
    report.results.push(result);
    let engineLlm = llmId;
    let tempLlm: string | null = null;
    let tempAgent: string | null = null;
    const created: Array<{ id: string; scenario: EvalScenario }> = [];
    try {
      if (!isLive) {
        tempLlm = (await client.createLlm(llmCopyBody(llm, model))).llm_id;
        engineLlm = tempLlm;
        // Retell only runs tests on an LLM an agent uses: a bare agent on the copy, no phone number.
        tempAgent = (
          await client.createAgent({
            agent_name: `everdoer-eval (temporary, ${model})`,
            response_engine: { type: "retell-llm", llm_id: tempLlm },
            voice_id: agent.voice_id ?? "11labs-Adrian",
          })
        ).agent_id;
        log(`  ${model}: testing a temporary copy (${tempLlm}, agent ${tempAgent})`);
      }
      const engine = { type: "retell-llm", llm_id: engineLlm };
      for (const s of run) {
        const def = await client.createTestCase({
          name: `everdoer-eval ${kind} ${s.id} (${model})`,
          response_engine: engine,
          user_prompt: s.caller,
          metrics: scenarioMetrics(s, tools, scenarioInstructions(s, instructions)),
          dynamic_variables: { ...dynamicVariables, ...(s.variables ?? {}) },
          tool_mocks: scenarioMocks(s, mocks),
          llm_model: opts.callerModel ?? DEFAULT_CALLER_MODEL,
        });
        created.push({ id: def.test_case_definition_id, scenario: s });
      }
      const batch = await client.createBatch({
        response_engine: engine,
        test_case_definition_ids: created.map((c) => c.id),
      });
      log(
        `  ${model}: running ${created.length} scenarios (batch ${batch.test_case_batch_job_id})…`,
      );
      const deadline = Date.now() + (opts.timeoutMs ?? 20 * 60_000);
      let status = await client.getBatch(batch.test_case_batch_job_id);
      while (status.status !== "complete" && Date.now() < deadline) {
        await sleep(opts.pollMs ?? 10_000);
        status = await client.getBatch(batch.test_case_batch_job_id);
      }
      const runs: Json[] = [];
      let key: string | null | undefined = null;
      do {
        const page = await client.listRuns(batch.test_case_batch_job_id, key);
        runs.push(...page.items);
        key = page.has_more ? page.pagination_key : null;
      } while (key);
      for (const c of created) {
        const r = runs.find((x) => x.test_case_definition_id === c.id);
        const st = caseStatus(r?.status);
        result.cases.push({
          scenario: c.scenario.id,
          title: c.scenario.title,
          status: st,
          why:
            typeof r?.result_explanation === "string"
              ? r.result_explanation
              : null,
          ...(st === "fail" || st === "error" ? { transcript: runTranscript(r?.transcript_snapshot) } : {}),
        });
        if (st === "pass") result.passed++;
        else if (st === "fail") result.failed++;
        else if (st === "error") result.errored++;
      }
      if (status.status !== "complete")
        result.error =
          "Timed out waiting for Retell; some scenarios hadn't finished.";
    } catch (err) {
      result.error = err instanceof Error ? err.message : String(err);
    } finally {
      for (const c of created)
        await client
          .deleteTestCase(c.id)
          .catch((e) =>
            log(
              `  couldn't delete test case ${c.id}: ${e instanceof Error ? e.message : e}`,
            ),
          );
      if (tempAgent)
        await client
          .deleteAgent(tempAgent)
          .catch((e) =>
            log(
              `  couldn't delete the temporary agent ${tempAgent}: ${e instanceof Error ? e.message : e}`,
            ),
          );
      if (tempLlm)
        await client
          .deleteLlm(tempLlm)
          .catch((e) =>
            log(
              `  couldn't delete the temporary copy ${tempLlm}: ${e instanceof Error ? e.message : e}`,
            ),
          );
    }
  }
  return report;
}

/** The report as Markdown (saved by the job; also printed). PURE. */
export function reportMarkdown(r: EvalReport, when: Date = new Date()): string {
  const icon = { pass: "✅", fail: "❌", error: "⚠️", pending: "…" } as const;
  const lines = [
    `# Voice agent tests: ${r.agentName}`,
    "",
    `${when.toISOString()} · ${r.kind === "sales" ? "outbound sales agent" : "receptionist"} · live model ${r.liveModel ?? "unknown"} · ${r.scenarios} scenarios`,
    "",
    "| Model | Passed | Failed | Errors |",
    "|---|---|---|---|",
    ...r.results.map(
      (m) =>
        `| ${m.model}${m.copy ? " (test copy)" : " (live)"} | ${m.passed}/${m.total} | ${m.failed} | ${m.errored}${m.error ? ` (${m.error})` : ""} |`,
    ),
  ];
  const ids = r.results[0]?.cases.map((c) => c.scenario) ?? [];
  if (ids.length) {
    lines.push(
      "",
      `| Scenario | ${r.results.map((m) => m.model).join(" | ")} |`,
      `|---|${r.results.map(() => "---").join("|")}|`,
    );
    for (const id of ids) {
      const title =
        r.results[0].cases.find((c) => c.scenario === id)?.title ?? id;
      lines.push(
        `| ${title} | ${r.results.map((m) => icon[m.cases.find((c) => c.scenario === id)?.status ?? "pending"]).join(" | ")} |`,
      );
    }
  }
  const misses = r.results.flatMap((m) =>
    m.cases.filter((c) => c.status !== "pass").map((c) => ({ m, c })),
  );
  if (misses.length) {
    lines.push("", "## What went wrong", "");
    for (const { m, c } of misses)
      lines.push(
        `- **${c.title}** (${m.model}): ${c.why?.replace(/\s+/g, " ").trim() || c.status}`,
      );
  }
  const withCalls = misses.filter(({ c }) => c.transcript?.length);
  if (withCalls.length) {
    lines.push("", "## The calls that went wrong");
    for (const { m, c } of withCalls) lines.push("", `### ${c.title} (${m.model})`, "", "```", ...c.transcript!, "```");
  }
  if (r.skipped.length)
    lines.push(
      "",
      `Skipped: ${r.skipped.map((s) => `${s.id} (${s.why})`).join(", ")}.`,
    );
  return lines.join("\n") + "\n";
}
