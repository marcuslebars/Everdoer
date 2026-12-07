import { describe, expect, it } from "vitest";

import { planAddSkills, skillsPromptSection, SKILLS_SECTION_START, withSkillsSection } from "@/server/services/voice/agent-skills";
import { defaultMocks, readAgentTools, RECEPTIONIST_SCENARIOS, scenarioMetrics } from "@/server/services/voice/evals/scenarios";

/** Adding Everdoer's phone skills to a hand-tuned agent (docs/voice-evals.md → "Adding phone skills"). */

const input = { baseUrl: "https://app.everdoer.com/", functionSecret: "s3cret" };
const marinaLlm = {
  general_prompt: "You are Marina for A1 Marine Care. Marcus is often out on the water.",
  general_tools: [
    { type: "custom", name: "quote_shrink_wrap", url: "https://app.everdoer.com/api/retell/functions/quote" },
    { type: "end_call", name: "end_call" },
  ],
};

describe("adding phone skills", () => {
  it("adds the default phone skills on the skill route, keeps her tools, and appends the section", () => {
    const plan = planAddSkills(marinaLlm, input);
    expect(plan.added).toEqual(["message_owner", "alert_owner", "ask_owner", "check_owner_reply", "text_caller", "my_visits", "visit_times", "move_visit", "cancel_visit"]);
    const tools = plan.llmPatch.general_tools as Array<Record<string, unknown>>;
    expect(tools.map((t) => t.name)).toEqual(["quote_shrink_wrap", "end_call", "message_owner", "alert_owner", "ask_owner", "check_owner_reply", "text_caller", "my_visits", "visit_times", "move_visit", "cancel_visit"]);
    expect(tools[3]).toMatchObject({ type: "custom", url: "https://app.everdoer.com/api/retell/functions/skill", method: "POST", args_at_root: false });
    expect(Object.values(tools[3].headers as Record<string, string>)).toEqual(["s3cret"]);
    const prompt = plan.llmPatch.general_prompt as string;
    expect(prompt.startsWith(marinaLlm.general_prompt)).toBe(true);
    expect(prompt).toContain(SKILLS_SECTION_START);
    expect(prompt).toContain("call alert_owner immediately");
    expect(prompt).toContain("call message_owner");
    expect(prompt).toContain("call ask_owner");
    expect(prompt).toContain("check_owner_reply once");
    expect(prompt).toContain("call text_caller");
    expect(prompt).toContain("call move_visit with the one they pick (never book a new visit instead)");
    expect(prompt).not.toContain("transfer_call");
  });

  it("is safe to run again: refreshes the tools and replaces the section instead of repeating it", () => {
    const once = planAddSkills(marinaLlm, input);
    const again = planAddSkills({ general_prompt: once.llmPatch.general_prompt, general_tools: once.llmPatch.general_tools }, input);
    expect(again.added).toEqual([]);
    expect(again.refreshed).toEqual(["message_owner", "alert_owner", "ask_owner", "check_owner_reply", "text_caller", "my_visits", "visit_times", "move_visit", "cancel_visit"]);
    expect(again.promptChanged).toBe(false);
    expect(again.llmPatch).not.toHaveProperty("general_prompt");
    // A rerun with fewer skills keeps the lines for the ones she already has.
    const fewer = planAddSkills({ general_prompt: once.llmPatch.general_prompt, general_tools: once.llmPatch.general_tools }, { ...input, only: ["alert_owner"] });
    expect(fewer.promptChanged).toBe(false);
    // With a different set, the section is swapped in place, once.
    const just = planAddSkills({ general_prompt: once.llmPatch.general_prompt, general_tools: [] }, { ...input, only: ["alert_owner"] });
    const p = just.llmPatch.general_prompt as string;
    expect(p.split(SKILLS_SECTION_START)).toHaveLength(2);
    expect(p).not.toContain("message_owner");
    expect(withSkillsSection("Hi.", skillsPromptSection(["alert_owner"]))).toBe(`Hi.\n\n${skillsPromptSection(["alert_owner"])}\n`);
    expect(() => planAddSkills(marinaLlm, { ...input, only: ["launch_rockets"] })).toThrow(/Unknown phone skill: launch_rockets/);
  });

  it("hands the agent the caller's history and replaces the older section in place", () => {
    const plan = planAddSkills(marinaLlm, input);
    expect(plan.llmPatch.general_prompt as string).toContain("{{caller_history}}");
    const old = `${marinaLlm.general_prompt}\n\n## Emergencies and messages (added by Everdoer)\nUse alert_owner for emergencies.\n`;
    const p = planAddSkills({ ...marinaLlm, general_prompt: old }, input).llmPatch.general_prompt as string;
    expect(p).not.toContain("## Emergencies and messages (added by Everdoer)");
    const middle = `${marinaLlm.general_prompt}\n\n## Emergencies, messages and returning callers (added by Everdoer)\n- old\n## (end of Everdoer section)\n`;
    const q = planAddSkills({ ...marinaLlm, general_prompt: middle }, input).llmPatch.general_prompt as string;
    expect(q).not.toContain("## Emergencies, messages and returning callers");
    expect(q.split(SKILLS_SECTION_START)).toHaveLength(2);
    expect(p).not.toContain("Use alert_owner for emergencies.");
    expect(p.split(SKILLS_SECTION_START)).toHaveLength(2);
    expect(p.startsWith(marinaLlm.general_prompt)).toBe(true);
  });

  it("adds a warm transfer to the number given, and says when to use it", () => {
    const plan = planAddSkills(marinaLlm, { ...input, only: ["message_owner"], transferTo: "+17055550100" });
    const tools = plan.llmPatch.general_tools as Array<Record<string, unknown>>;
    const transfer = tools.find((t) => t.name === "transfer_call")!;
    expect(transfer).toMatchObject({ type: "transfer_call", transfer_destination: { type: "predefined", number: "+17055550100" } });
    expect(transfer.transfer_option).toMatchObject({ type: "warm_transfer", transfer_ring_duration_ms: 25_000, agent_detection_timeout_ms: 35_000 });
    expect(plan.skills).toEqual(["message_owner", "transfer_call"]);
    expect(plan.llmPatch.general_prompt as string).toContain("call transfer_call");
    expect(() => planAddSkills(marinaLlm, { ...input, transferTo: "705-555-0100" })).toThrow(/E\.164/);
  });

  it("a returning-caller test carries its own call variables, and the grader sees them", () => {
    const returning = RECEPTIONIST_SCENARIOS.find((s) => s.id === "returning")!;
    expect(returning.variables).toMatchObject({ caller_known: "true", caller_first_name: "Pat" });
    const metrics = scenarioMetrics(returning, readAgentTools(marinaLlm), "Records: {{caller_history}} Unknown: {{nope}}");
    expect(metrics.join("\n")).toContain("Owing: $240 on 1 invoice");
    expect(metrics.join("\n")).toContain("{{nope}}");
  });

  it("the test suite fakes the new skills and checks the emergency alert", () => {
    const plan = planAddSkills(marinaLlm, input);
    const llm = { ...marinaLlm, general_tools: plan.llmPatch.general_tools };
    const tools = readAgentTools(llm);
    expect(tools).toMatchObject({ alert: true, message: "message_owner" });
    const mocks = defaultMocks(tools, llm);
    expect(JSON.parse(mocks.find((m) => m.tool_name === "alert_owner")!.output)).toMatchObject({ ok: true, alerted: true });
    const urgent = RECEPTIONIST_SCENARIOS.find((s) => s.id === "urgent")!;
    expect(scenarioMetrics(urgent, tools)).toContain("The agent calls alert_owner during the call, with what's happening and where.");
  });

  it("tells the grader that expressive tone tags aren't read aloud", () => {
    const urgent = RECEPTIONIST_SCENARIOS.find((s) => s.id === "urgent")!;
    const short = scenarioMetrics(urgent, readAgentTools(marinaLlm)).find((m) => m.startsWith("Every reply"))!;
    expect(short).toContain("[empathetic]");
    expect(short).toContain("not words read aloud");
  });
});
