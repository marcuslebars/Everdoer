import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const anthropicCreate = vi.fn();
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: anthropicCreate };
  },
}));

import { rewriteSiteText, writeSiteBlock, writeSitePost } from "@/server/ai/site-writer";

const reply = (json: unknown) => ({ id: "msg_1", model: "claude-test", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(json) }], usage: { input_tokens: 10, output_tokens: 5 } });
const facts = { businessName: "Northshore Snow", trade: "snow removal", serviceArea: "Barrie" };

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  anthropicCreate.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("the builder's writing help", () => {
  it("rewrites a field from the facts and the owner's text, under the no-inventing rules", async () => {
    anthropicCreate.mockResolvedValue(reply({ text: "  We clear driveways across Barrie.  " }));
    const r = await rewriteSiteText({ action: "shorter", kind: "paragraph", text: "We clear lots of driveways all over Barrie and nearby.", prompt: "", facts });
    expect(r.value).toBe("We clear driveways across Barrie.");
    expect(r.usage).toMatchObject({ responseId: "msg_1", model: "claude-test" });
    const call = anthropicCreate.mock.calls[0][0];
    expect(call.system[0].text).toContain("Never invent or imply");
    expect(call.system[0].text).toContain("reviews, testimonials");
    expect(call.messages[0].content).toContain('FACTS JSON:\n{"businessName":"Northshore Snow"');
    expect(call.messages[0].content).toContain("Make the text shorter");
    expect(call.messages[0].content).toContain("THE OWNER'S TEXT:\nWe clear lots of driveways");
    expect(call.output_config.format.schema).toMatchObject({ required: ["text"] });
  });

  it("refuses an empty answer and drafts blocks against a schema (icons from our own set only)", async () => {
    anthropicCreate.mockResolvedValue(reply({ text: "  " }));
    await expect(rewriteSiteText({ action: "write", kind: "heading", text: "", prompt: "why us", facts })).rejects.toThrow(/empty/);
    anthropicCreate.mockResolvedValue(reply({ heading: "Why choose us", items: [{ icon: "clock", title: "On time", text: "We show up." }] }));
    const b = await writeSiteBlock({ type: "features", prompt: "why us", facts });
    expect(b.value).toMatchObject({ heading: "Why choose us" });
    const schema = anthropicCreate.mock.calls[1][0].output_config.format.schema;
    expect(schema.properties.items.items.properties.icon.enum).toContain("shield_check");
  });

  it("drafts a post in the posts' formatting, with room for it, under the same rules", async () => {
    anthropicCreate.mockResolvedValue(reply({ title: " Spring lawn prep ", excerpt: "What to do first.", body: "## Rake\n\nRake early." }));
    const r = await writeSitePost({ prompt: "spring lawn prep", facts });
    expect(r.value).toEqual({ title: "Spring lawn prep", excerpt: "What to do first.", body: "## Rake\n\nRake early." });
    const call = anthropicCreate.mock.calls[0][0];
    expect(call.max_tokens).toBe(3000);
    expect(call.system[0].text).toContain("Never invent or imply");
    expect(call.messages[0].content).toContain('"## " at the start of each');
    expect(call.messages[0].content).toContain("THE OWNER'S TOPIC:\nspring lawn prep");
    expect(call.output_config.format.schema).toMatchObject({ required: ["title", "excerpt", "body"] });
    anthropicCreate.mockResolvedValue(reply({ title: "", excerpt: "", body: "" }));
    await expect(writeSitePost({ prompt: "x", facts })).rejects.toThrow(/empty/);
  });
});
