import { describe, expect, it, vi } from "vitest";

import {
  applyCopy,
  describePlan,
  planCopy,
} from "@/server/services/voice/agent-feel";
import {
  llmCopyBody,
  reportMarkdown,
  runTranscript,
  runVoiceEvals,
  type RetellTestClient,
} from "@/server/services/voice/evals/run";
import {
  agentInstructions,
  defaultMocks,
  GRADER_INSTRUCTIONS_MAX,
  graderInstructions,
  CALLER_ENDING,
  readAgentTools,
  RECEPTIONIST_SCENARIOS,
  sampleSalesPrompt,
  scenarioMetrics,
  sampleEverdoerDemoPrompt,
  SALES_SCENARIOS,
  scenarioInstructions,
  scenarioMocks,
  scenariosFor,
} from "@/server/services/voice/evals/scenarios";
import type { RetellClient } from "@/server/services/retell/provision";

/** The voice agent test suite and settings copy (docs/voice-evals.md). */

type Json = Record<string, unknown>;

const custom = (name: string) => ({
  type: "custom",
  name,
  url: `https://app.example/api/retell/functions/${name}`,
  headers: { "x-secret": "s" },
});
const receptionistLlm: Json = {
  llm_id: "llm_live",
  version: 3,
  model: "gpt-4.1",
  model_temperature: 0.2,
  general_prompt: "You are Marina, the receptionist for A1 Marine Care…",
  general_tools: [
    custom("quote_shrink_wrap"),
    custom("check_availability"),
    custom("book_job"),
    custom("send_deposit_link"),
    custom("capture_lead"),
    { type: "end_call", name: "end_call" },
    { type: "transfer_call", name: "transfer_call" },
  ],
};
const receptionistAgent: Json = {
  agent_id: "agent_marina",
  agent_name: "Marina",
  response_engine: { type: "retell-llm", llm_id: "llm_live" },
  voice_id: "11labs-Marina",
  responsiveness: 0.8,
};

describe("what the agent can do", () => {
  it("reads its tools, fakes every one of ours, and won't run tools it can't fake", () => {
    const t = readAgentTools(receptionistLlm);
    expect(t).toMatchObject({
      quote: "quote_shrink_wrap",
      availability: true,
      book: true,
      deposit: true,
      transfer: true,
      message: "capture_lead",
      unknown: [],
    });
    const mocks = defaultMocks(t, receptionistLlm);
    expect(mocks.map((m) => m.tool_name)).toEqual([
      "quote_shrink_wrap",
      "check_availability",
      "book_job",
      "send_deposit_link",
      "capture_lead",
      "transfer_call",
    ]);
    expect(JSON.parse(mocks[0].output)).toMatchObject({
      ok: true,
      total_dollars: 540,
    });
    // A transfer that no one answers, so the fallback gets tested.
    expect(mocks[5]).toMatchObject({
      result: false,
      input_match_rule: { type: "any" },
    });
    const withCal = readAgentTools({
      general_tools: [{ type: "book_appointment_cal", name: "cal" }],
      states: [{ tools: [custom("message_owner")] }],
    });
    expect(withCal).toMatchObject({
      message: "message_owner",
      unknown: ["cal (book_appointment_cal)"],
    });
  });

  it("picks the scenarios the agent can do, with checks that name its tools", () => {
    const noBooking = readAgentTools({
      general_tools: [custom("quote_services"), custom("message_owner")],
    });
    const { run, skipped } = scenariosFor("receptionist", noBooking);
    expect(run.map((s) => s.id)).not.toContain("book");
    expect(skipped).toEqual([
      { id: "book", why: "the agent doesn't have the tools for it" },
      { id: "ask-owner", why: "the agent doesn't have the tools for it" },
      { id: "text-me", why: "the agent doesn't have the tools for it" },
      { id: "move-visit", why: "the agent doesn't have the tools for it" },
    ]);
    const midCallLlm = { general_tools: [custom("ask_owner"), custom("check_owner_reply"), custom("text_caller")] };
    const withMidCall = readAgentTools(midCallLlm);
    expect(withMidCall).toMatchObject({ ask: true, textCaller: true });
    expect(scenariosFor("receptionist", withMidCall).run.map((s) => s.id)).toEqual(expect.arrayContaining(["ask-owner", "text-me"]));
    expect(JSON.parse(defaultMocks(withMidCall, midCallLlm).find((m) => m.tool_name === "ask_owner")!.output)).toMatchObject({ answered: true });
    const price = RECEPTIONIST_SCENARIOS.find((s) => s.id === "price")!;
    const metrics = scenarioMetrics(price, noBooking);
    expect(metrics[0]).toEqual(
      expect.stringMatching(/^The agent calls quote_services before saying a total/),
    );
    expect(
      metrics.some((m) => m.includes("short enough to say out loud")),
    ).toBe(true);
    expect(
      scenariosFor("receptionist", noBooking, ["urgent", "price"]).run.map(
        (s) => s.id,
      ),
    ).toEqual(["price", "urgent"]);
    expect(sampleSalesPrompt()).toContain("Northshore Snow & Lawn");
  });
});

describe("Everdoer's demo call-back scenarios (the page and Everly's screen tools)", () => {
  const salesTools = ["find_services", "quote_services", "check_availability", "book_job", "send_deposit_link", "message_owner", "business_notes"];
  const before = { general_prompt: "{{system_prompt}}", general_tools: salesTools.map(custom) };
  const after = { general_prompt: "{{system_prompt}}", general_tools: [...salesTools, "show_on_screen", "preview_status"].map(custom) };
  const demo = (id: string) => SALES_SCENARIOS.find((s) => s.id === id)!;

  it("are skipped until the sales agent has the tools, then run", () => {
    const old = scenariosFor("sales", readAgentTools(before));
    expect(old.run.map((s) => s.id)).not.toEqual(expect.arrayContaining(["demo-shows-pricing", "demo-no-page"]));
    expect(old.skipped.map((s) => s.id)).toEqual(["demo-shows-pricing", "demo-no-page"]);
    expect(scenariosFor("sales", readAgentTools(after)).run.map((s) => s.id)).toEqual(expect.arrayContaining(["sales-books", "demo-shows-pricing", "demo-no-page"]));
  });

  it("run on the demo call's own prompt, with a page behind it, and the grader is shown that prompt", () => {
    const prompt = sampleEverdoerDemoPrompt();
    expect(prompt).toContain("Their screen: they asked for this call from everdoer.com");
    expect(prompt).toContain("Everdoer's plans:\n- Close plan — $299 per month");
    for (const id of ["demo-shows-pricing", "demo-no-page"]) {
      expect(demo(id).variables?.system_prompt).toBe(prompt);
      expect(scenarioInstructions(demo(id), "the sample sales prompt")).toBe(prompt);
      const metrics = scenarioMetrics(demo(id), readAgentTools(after), scenarioInstructions(demo(id), "the sample sales prompt"));
      expect(metrics.join("\n")).toContain("Close plan — $299 per month");
      // Every fact she may repeat reaches the grader, or it marks a true statement as made up
      // (the first real run failed a call for saying the plans are month to month).
      expect(metrics.join("\n")).toContain("Plans are month to month; cancel any time from billing settings.");
      expect(metrics.join("\n")).toContain("Every plan starts with a 14-day free trial.");
      expect(metrics.join("\n")).not.toContain("the sample sales prompt");
    }
    // Every other scenario is graded against what it was before.
    expect(scenarioInstructions(SALES_SCENARIOS[0], "the sample sales prompt")).toBe("the sample sales prompt");
  });

  it("the tools are faked like every other: a page by default, no page where the scenario says so", () => {
    const defaults = defaultMocks(readAgentTools(after), after);
    expect(JSON.parse(defaults.find((m) => m.tool_name === "show_on_screen")!.output)).toMatchObject({ ok: true, showing: "Plans and prices" });
    expect(JSON.parse(defaults.find((m) => m.tool_name === "preview_status")!.output)).toMatchObject({ ok: true, preview: "none" });
    expect(scenarioMocks(demo("demo-shows-pricing"), defaults)).toBe(defaults);
    const noPage = scenarioMocks(demo("demo-no-page"), defaults);
    expect(noPage).toHaveLength(defaults.length);
    expect(noPage.filter((m) => m.tool_name === "show_on_screen")).toHaveLength(1);
    expect(JSON.parse(noPage.find((m) => m.tool_name === "show_on_screen")!.output)).toMatchObject({ ok: false, reason: "no_page" });
    expect(JSON.parse(noPage.find((m) => m.tool_name === "preview_status")!.output)).toMatchObject({ ok: false, reason: "no_page" });
    expect(noPage.find((m) => m.tool_name === "message_owner")).toEqual(defaults.find((m) => m.tool_name === "message_owner"));
  });

  it("what a good call looks like", () => {
    const shows = demo("demo-shows-pricing").checks(readAgentTools(after)).join(" ");
    expect(shows).toContain('calls show_on_screen with section "pricing"');
    expect(shows).toContain("before saying anything about the person's screen");
    expect(shows).toContain("Only after the tool confirms");
    const noPage = demo("demo-no-page").checks(readAgentTools(after)).join(" ");
    expect(noPage).toContain("doesn't call it again");
    // She can't know the page is open until the tool answers, so she must not promise it first.
    expect(noPage).toContain("At no point in the call, before or after using a tool");
  });
});

describe("running the suite", () => {
  function fakeClient(over: Partial<RetellTestClient> = {}) {
    const calls: string[] = [];
    let n = 0;
    const client: RetellTestClient = {
      getAgent: vi.fn(async () => receptionistAgent),
      getLlm: vi.fn(async () => receptionistLlm),
      createLlm: vi.fn(
        async () => (calls.push("createLlm"), { llm_id: "llm_copy" }),
      ),
      deleteLlm: vi.fn(async (id) => void calls.push(`deleteLlm ${id}`)),
      createAgent: vi.fn(async () => (calls.push("createAgent"), { agent_id: "agent_tmp" })),
      deleteAgent: vi.fn(async (id) => void calls.push(`deleteAgent ${id}`)),
      createTestCase: vi.fn(async () => ({
        test_case_definition_id: `tc${++n}`,
      })),
      deleteTestCase: vi.fn(
        async (id) => void calls.push(`deleteTestCase ${id}`),
      ),
      createBatch: vi.fn(async () => ({ test_case_batch_job_id: "batch1" })),
      getBatch: vi
        .fn()
        .mockResolvedValueOnce({
          status: "in_progress",
          pass_count: 0,
          fail_count: 0,
          error_count: 0,
          total_count: 2,
        })
        .mockResolvedValue({
          status: "complete",
          pass_count: 1,
          fail_count: 1,
          error_count: 0,
          total_count: 2,
        }),
      listRuns: vi.fn(async (_id, key) =>
        key
          ? {
              items: [
                {
                  test_case_definition_id: "tc2",
                  status: "fail",
                  result_explanation:
                    "Said $500 before calling the quote tool.",
                  transcript_snapshot: {
                    llm_id: "llm_x",
                    transcript: [
                      { role: "agent", content: "Thanks for calling!" },
                      { role: "user", content: "How much   for a wrap?" },
                      { role: "tool_call_invocation", name: "quote_shrink_wrap", arguments: '{"length_ft":24}' },
                      { role: "tool_call_result", content: '{"ok":true,"total_dollars":540}' },
                      { role: "agent", content: "It's $500." },
                    ],
                  },
                },
              ],
              has_more: false,
            }
          : {
              items: [{ test_case_definition_id: "tc1", status: "pass" }],
              has_more: true,
              pagination_key: "p2",
            },
      ),
      ...over,
    };
    return { client, calls };
  }

  it("tests the live model as is, collects every page of results, and cleans up", async () => {
    const { client, calls } = fakeClient();
    const report = await runVoiceEvals(client, {
      agentId: "agent_marina",
      only: ["price", "urgent"],
      sleep: async () => {},
    });
    expect(client.createLlm).not.toHaveBeenCalled();
    const def = (client.createTestCase as ReturnType<typeof vi.fn>).mock
      .calls[0][0];
    expect(def).toMatchObject({
      response_engine: { type: "retell-llm", llm_id: "llm_live" },
      llm_model: "gpt-5.5",
      dynamic_variables: {},
    });
    expect(def.tool_mocks.length).toBe(6);
    expect(report.results[0]).toMatchObject({
      model: "gpt-4.1",
      copy: false,
      passed: 1,
      failed: 1,
      total: 2,
    });
    expect(report.results[0].cases[1]).toMatchObject({
      scenario: "urgent",
      status: "fail",
      why: "Said $500 before calling the quote tool.",
    });
    expect(calls).toEqual(["deleteTestCase tc1", "deleteTestCase tc2"]);
    const md = reportMarkdown(report, new Date("2026-12-04T05:00:00Z"));
    expect(md).toContain("| gpt-4.1 (live) | 1/2 | 1 | 0 |");
    expect(md).toContain(
      "- **An emergency** (gpt-4.1): Said $500 before calling the quote tool.",
    );
    // The failed call itself, turn by turn, so it can be read without the Retell dashboard.
    expect(md).toContain(
      [
        "## The calls that went wrong",
        "",
        "### An emergency (gpt-4.1)",
        "",
        "```",
        "Agent: Thanks for calling!",
        "Caller: How much for a wrap?",
        '[tool quote_shrink_wrap({"length_ft":24})]',
        '[→ {"ok":true,"total_dollars":540}]',
        "Agent: It's $500.",
        "```",
      ].join("\n"),
    );
    expect(runTranscript(null)).toEqual([]);
    expect(runTranscript({ messages: Array.from({ length: 50 }, (_, i) => ({ role: "user", content: `hi ${i}` })) })).toHaveLength(41);
  });

  it("tries another model on a temporary copy, and deletes the copy even when the run fails", async () => {
    const { client, calls } = fakeClient({
      createBatch: vi.fn(async () =>
        Promise.reject(new Error("402 Payment Required")),
      ),
    });
    const report = await runVoiceEvals(client, {
      agentId: "agent_marina",
      models: ["tell-1"],
      only: ["price"],
      sleep: async () => {},
    });
    const body = (client.createLlm as ReturnType<typeof vi.fn>).mock
      .calls[0][0];
    expect(body).toMatchObject({
      model_config: { type: "cascading", primary: { model: "tell-1" } },
      general_prompt: receptionistLlm.general_prompt,
    });
    expect(body).not.toHaveProperty("model");
    expect(body).not.toHaveProperty("llm_id");
    expect(client.createAgent).toHaveBeenCalledWith({
      agent_name: "everdoer-eval (temporary, tell-1)",
      response_engine: { type: "retell-llm", llm_id: "llm_copy" },
      voice_id: "11labs-Marina",
    });
    expect(report.results[0]).toMatchObject({
      model: "tell-1",
      copy: true,
      error: "402 Payment Required",
    });
    expect(calls).toEqual([
      "createLlm",
      "createAgent",
      "deleteTestCase tc1",
      "deleteAgent agent_tmp",
      "deleteLlm llm_copy",
    ]);
    // A speech-to-speech model goes in model_config.
    expect(llmCopyBody(receptionistLlm, "gpt-realtime-2")).toMatchObject({
      model_config: { type: "s2s", primary: { model: "gpt-realtime-2" } },
    });
    expect(llmCopyBody(receptionistLlm, "gpt-realtime-2")).not.toHaveProperty(
      "model",
    );
  });

  it("refuses an agent with tools it can't fake, and runs sales scenarios for the outbound agent", async () => {
    const { client } = fakeClient({
      getLlm: vi.fn(async () => ({
        ...receptionistLlm,
        general_tools: [{ type: "mcp", name: "crm" }],
      })),
    });
    await expect(runVoiceEvals(client, { agentId: "a" })).rejects.toThrow(
      /can't fake.*crm \(mcp\)/,
    );
    const sales = fakeClient({
      getLlm: vi.fn(async () => ({
        ...receptionistLlm,
        general_prompt: "{{system_prompt}}",
      })),
    });
    const report = await runVoiceEvals(sales.client, {
      agentId: "a",
      only: ["sales-dnc"],
      sleep: async () => {},
    });
    expect(report.kind).toBe("sales");
    const def = (sales.client.createTestCase as ReturnType<typeof vi.fn>).mock
      .calls[0][0];
    expect(def.dynamic_variables.system_prompt).toContain(
      "Northshore Snow & Lawn",
    );
  });
});

describe("copying settings", () => {
  const sales = {
    agent: {
      agent_id: "agent_sales",
      agent_name: "Sales",
      voice_id: "retell-Della",
      voice_speed: 1.1,
      responsiveness: 1,
      interruption_sensitivity: 0.9,
      enable_backchannel: true,
      webhook_url: "x",
      boosted_keywords: ["plow"],
      some_new_toggle: true,
      base_version: 3,
      version_description: "x",
    },
    llm: { model: "tell-1", model_temperature: 0 },
  };
  const marina = {
    agent: receptionistAgent,
    llm: { ...receptionistLlm, s2s_model: null },
  };

  it("copies the model and the feel, not the voice (unless asked) or what makes the agent itself", () => {
    const plan = planCopy(sales, marina);
    expect(plan.agentPatch).toEqual({
      responsiveness: 1,
      interruption_sensitivity: 0.9,
      enable_backchannel: true,
    });
    expect(plan.llmPatch).toEqual({ model: "tell-1", model_temperature: 0 });
    expect(plan.notCopied).toEqual(["some_new_toggle"]);
    expect(describePlan(plan)).toContain("  model  model: gpt-4.1 → tell-1");
    expect(
      planCopy(sales, marina, {
        voice: true,
        also: ["some_new_toggle", "webhook_url"],
      }).agentPatch,
    ).toEqual({
      voice_id: "retell-Della",
      voice_speed: 1.1,
      responsiveness: 1,
      interruption_sensitivity: 0.9,
      enable_backchannel: true,
      some_new_toggle: true,
    });
    // Nothing to do when it matches.
    expect(
      planCopy(sales, { agent: { ...sales.agent }, llm: { ...sales.llm } })
        .changes,
    ).toEqual([]);
  });

  it("handles speech-to-speech both ways", () => {
    const live = {
      agent: sales.agent,
      llm: { model_config: { type: "s2s", primary: { model: "gpt-live-1" } } },
    };
    expect(() => planCopy(live, marina)).toThrow(/--voice/);
    expect(planCopy(live, marina, { voice: true }).llmPatch).toMatchObject({
      model_config: { type: "s2s", primary: { model: "gpt-live-1" } },
    });
    // Moving a speech-to-speech agent onto a text model clears its speech-to-speech settings.
    const s2sTarget = {
      agent: receptionistAgent,
      llm: { model_config: { type: "s2s", primary: { model: "grok-voice" } } },
    };
    expect(planCopy(sales, s2sTarget).llmPatch).toEqual({
      model: "tell-1",
      model_temperature: 0,
      model_config: null,
    });
  });

  it("writes the plan and publishes the new version", async () => {
    const client = {
      updateLlm: vi.fn(async () => ({ llm_id: "llm_live" })),
      updateAgent: vi.fn(async () => ({ agent_id: "agent_marina" })),
      getAgent: vi.fn(async () => ({ version: 7, is_published: false })),
      publishAgentVersion: vi.fn(async () => ({})),
    } as unknown as RetellClient;
    const plan = planCopy(sales, marina);
    expect(
      await applyCopy(
        client,
        "agent_marina",
        { ...marina, llmId: "llm_live" },
        plan,
      ),
    ).toBe("published");
    expect(client.updateLlm).toHaveBeenCalledWith(
      "llm_live",
      { model: "tell-1", model_temperature: 0 },
      undefined,
    );
    expect(client.publishAgentVersion).toHaveBeenCalledWith("agent_marina", 7);
  });

  it("starts a new draft when the live version is published, edits the draft's LLM version, and publishes it", async () => {
    const calls: string[] = [];
    let draft = false;
    const client = {
      createAgentVersion: vi.fn(async (_id: string, base: number) => {
        calls.push(`createAgentVersion ${base}`);
        draft = true;
        return {};
      }),
      getAgent: vi.fn(async () =>
        draft
          ? { version: 8, is_published: false, response_engine: { type: "retell-llm", llm_id: "llm_live", version: 8 } }
          : { version: 7, is_published: true },
      ),
      updateLlm: vi.fn(async (id: string, _b: unknown, v?: number) => {
        calls.push(`updateLlm ${id} v${v}`);
        return { llm_id: id };
      }),
      updateAgent: vi.fn(async () => {
        calls.push("updateAgent");
        return { agent_id: "a" };
      }),
      publishAgentVersion: vi.fn(async (_id: string, v: number) => {
        calls.push(`publish ${v}`);
      }),
    } as unknown as RetellClient;
    const target = { agent: { ...receptionistAgent, version: 7, is_published: true }, llm: marina.llm, llmId: "llm_live" };
    // A source on model_config (Retell's current field) copies just that, not the old top-level model.
    const src = {
      agent: { ...sales.agent, enable_expressive_mode: true },
      llm: { model: "tell-1", model_config: { type: "cascading", primary: { model: "tell-1", tier: "standard" } }, model_high_priority: false },
    };
    const plan = planCopy(src, target);
    expect(plan.llmPatch).toEqual({ model_config: { type: "cascading", primary: { model: "tell-1", tier: "standard" } }, model_high_priority: false });
    expect(plan.agentPatch).toMatchObject({ enable_expressive_mode: true });
    expect(await applyCopy(client, "agent_marina", target, plan)).toBe("published");
    expect(calls).toEqual(["createAgentVersion 7", "updateLlm llm_live v8", "updateAgent", "publish 8"]);
  });

});

describe("what the grader is told", () => {
  it("carries the agent's own instructions (trimmed) so facts from them count as given", () => {
    const t = readAgentTools(receptionistLlm);
    const price = RECEPTIONIST_SCENARIOS.find((s) => s.id === "price")!;
    const withPrompt = scenarioMetrics(price, t, agentInstructions({ general_prompt: "Marcus is often on a boat; say he'll call within the hour.", states: [{ state_prompt: "Deposit is $250." }] }));
    const facts = withPrompt.find((m) => m.startsWith("The agent never states a price"))!;
    expect(facts).toContain("Marcus is often on a boat; say he'll call within the hour.\n\nDeposit is $250.");
    const long = scenarioMetrics(price, t, "x".repeat(GRADER_INSTRUCTIONS_MAX + 500)).find((m) => m.startsWith("The agent never states a price"))!;
    expect(long).toContain("[…]");
    expect(long.length).toBeLessThan(GRADER_INSTRUCTIONS_MAX + 400);
    // A long prompt keeps its start, then the lines further down that state facts.
    const filler = Array.from({ length: 200 }, (_, i) => `Be warm and friendly in every reply, note ${"x".repeat(i % 7)}.`).join("\n");
    const prompt = `You are Marina.\n${filler}\nIf Marcus is out on a boat, tell them he'll call back within the hour.\nShrink wrap starts at $18 a foot.\n${filler}`;
    const shown = graderInstructions(prompt);
    expect(shown.length).toBeLessThanOrEqual(GRADER_INSTRUCTIONS_MAX);
    expect(shown.startsWith("You are Marina.")).toBe(true);
    expect(shown).toContain("he'll call back within the hour.");
    expect(shown).toContain("$18 a foot");
    expect(graderInstructions("short")).toBe("short");
    // Every simulated caller knows to hang up once they have what they called for.
    expect(RECEPTIONIST_SCENARIOS.every((sc) => sc.caller.endsWith(CALLER_ENDING))).toBe(true);
    // The outbound agent's prompt is the sample per-call one.
    expect(agentInstructions({ general_prompt: "{{system_prompt}}" }, "SAMPLE")).toBe("SAMPLE");
    expect(scenarioMetrics(price, t).find((m) => m.startsWith("The agent never states a price"))).not.toContain("<<<");
  });
});
