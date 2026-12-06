import { describe, expect, it } from "vitest";

import { CALLBACK_PROMISE, findPattern, planPromptReplace } from "@/server/services/voice/agent-prompt-edit";

const llm = {
  general_prompt: "You are Marina.\nIf Marcus is out, say he'll call them back within the hour.\nPrices start at $18/ft.",
  states: [
    { name: "intake", state_prompt: "Take their name. Marcus calls back Within An Hour." },
    { name: "close", state_prompt: "Say goodbye." },
  ],
  begin_message: "Hi, this is Marina.",
};

describe("prompt find-and-replace", () => {
  it("softens every callback-time promise and shows each changed line", () => {
    const plan = planPromptReplace(llm, { find: CALLBACK_PROMISE, replace: "as soon as he can" });
    expect(plan.llmPatch.general_prompt).toBe("You are Marina.\nIf Marcus is out, say he'll call them back as soon as he can.\nPrices start at $18/ft.");
    expect((plan.llmPatch.states as Array<{ state_prompt: string }>)[0].state_prompt).toBe("Take their name. Marcus calls back as soon as he can.");
    expect((plan.llmPatch.states as Array<{ state_prompt: string }>)[1].state_prompt).toBe("Say goodbye.");
    expect(plan.llmPatch).not.toHaveProperty("begin_message");
    expect(plan.edits.map((e) => e.where)).toEqual(["prompt", "state intake"]);
    expect(plan.edits[0]).toEqual({ where: "prompt", before: "If Marcus is out, say he'll call them back within the hour.", after: "If Marcus is out, say he'll call them back as soon as he can." });
  });

  it("finds a plain phrase in any case, literally, and changes nothing without a match", () => {
    expect(planPromptReplace(llm, { find: "$18/ft", replace: "$19/ft" }).llmPatch.general_prompt).toContain("$19/ft");
    expect(planPromptReplace(llm, { find: "HI, THIS IS", replace: "Hello, it's" }).llmPatch.begin_message).toBe("Hello, it's Marina.");
    const none = planPromptReplace(llm, { find: "tomorrow", replace: "x" });
    expect(none).toEqual({ llmPatch: {}, agentPatch: {}, edits: [] });
    expect(findPattern("a.b").test("axb")).toBe(false);
    expect(() => planPromptReplace(llm, { find: "  ", replace: "x" })).toThrow();
  });
});
