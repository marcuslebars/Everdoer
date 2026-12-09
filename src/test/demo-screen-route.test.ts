// @vitest-environment node
/**
 * POST /api/retell/functions/demo-screen (docs/live-demo.md → "Everly and the page"): the gate,
 * and that which page is steered comes from Retell's `call`, never from the model's arguments.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const runDemoScreenTool = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/demo-sessions/screen", () => ({ runDemoScreenTool }));
vi.mock("@/server/services/rate-limit", () => ({ enforceWebhookBackstop: () => Promise.resolve(null) }));
vi.mock("@/server/services/retell/auth", async (original) => ({ ...(await original<typeof import("@/server/services/retell/auth")>()), logRetellPayload: () => undefined }));

import { POST } from "@/app/api/retell/functions/demo-screen/route";

const CALL = "44444444-4444-4444-8444-444444444444";
const OTHER = "55555555-5555-4555-8555-555555555555";

function post(body: unknown, secret: string | null = "fn-secret"): Request {
  return new Request("http://internal:3000/api/retell/functions/demo-screen", {
    method: "POST",
    headers: { "content-type": "application/json", ...(secret ? { "x-everdoer-retell-secret": secret } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  process.env.RETELL_FUNCTION_SECRET = "fn-secret";
  process.env.RETELL_INTAKE_ENABLED = "1";
  runDemoScreenTool.mockReset().mockResolvedValue({ ok: true, showing: "Plans and prices", note: "On their screen." });
});

describe("the gate", () => {
  it("no secret or a wrong one → 401, and nothing runs", async () => {
    expect((await POST(post({ name: "show_on_screen", args: { section: "pricing" }, call: { metadata: { salesCallId: CALL } } }, null))).status).toBe(401);
    expect((await POST(post({ name: "show_on_screen", args: { section: "pricing" }, call: { metadata: { salesCallId: CALL } } }, "nope"))).status).toBe(401);
    expect(runDemoScreenTool).not.toHaveBeenCalled();
  });

  it("Retell not configured → a 200 the assistant can carry on from, and nothing runs", async () => {
    delete process.env.RETELL_INTAKE_ENABLED;
    const res = await POST(post({ name: "show_on_screen", args: { section: "pricing" }, call: { metadata: { salesCallId: CALL } } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: false, reason: "not_enabled" });
    expect(runDemoScreenTool).not.toHaveBeenCalled();
  });

  it("a body that isn't JSON → 400", async () => {
    expect((await POST(post("{nope"))).status).toBe(400);
    expect(runDemoScreenTool).not.toHaveBeenCalled();
  });
});

describe("which page", () => {
  it("the call's own id from Retell's call object goes to the tool, with the tool's name and arguments", async () => {
    const res = await POST(post({ name: "show_on_screen", args: { section: "pricing" }, call: { call_id: "c1", direction: "outbound", from_number: "+12495550100", to_number: "+17055550160", metadata: { salesCallId: CALL } } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, showing: "Plans and prices", note: "On their screen." });
    expect(runDemoScreenTool).toHaveBeenCalledWith({ name: "show_on_screen", args: { section: "pricing" }, salesCallId: CALL });
  });

  it("an id in the arguments, or anywhere but call.metadata, is not the call's", async () => {
    await POST(post({ name: "preview_status", args: { salesCallId: OTHER, call: { metadata: { salesCallId: OTHER } } }, salesCallId: OTHER, metadata: { salesCallId: OTHER }, call: { call_id: "c2", direction: "outbound" } }));
    expect(runDemoScreenTool.mock.calls[0][0].salesCallId).toBeNull();
    await POST(post({ name: "preview_status", args: { salesCallId: OTHER }, call: { call_id: "c3", metadata: { salesCallId: CALL } } }));
    expect(runDemoScreenTool.mock.calls[1][0].salesCallId).toBe(CALL);
  });

  it("a call with no metadata at all (any other agent's) reaches the tool with no id", async () => {
    await POST(post({ name: "show_on_screen", args: { section: "pricing" }, call: { call_id: "c4", direction: "inbound" } }));
    expect(runDemoScreenTool).toHaveBeenCalledWith({ name: "show_on_screen", args: { section: "pricing" }, salesCallId: null });
  });
});
