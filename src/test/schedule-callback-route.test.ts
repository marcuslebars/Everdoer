// @vitest-environment node
/**
 * POST /api/retell/functions/schedule-callback (docs/sales-calls.md → "Call backs they ask for"):
 * the gate, and that WHICH call gets the call back comes from Retell's `call`, never from the
 * model's arguments.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const requestCallbackForCall = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/sales-calls/callback-request", () => ({ requestCallbackForCall }));
vi.mock("@/server/services/rate-limit", () => ({ enforceWebhookBackstop: () => Promise.resolve(null) }));
vi.mock("@/server/services/retell/auth", async (original) => ({ ...(await original<typeof import("@/server/services/retell/auth")>()), logRetellPayload: () => undefined }));

import { POST } from "@/app/api/retell/functions/schedule-callback/route";

const CALL = "44444444-4444-4444-8444-444444444444";
const OTHER = "55555555-5555-4555-8555-555555555555";

function post(body: unknown, secret: string | null = "fn-secret"): Request {
  return new Request("http://internal:3000/api/retell/functions/schedule-callback", {
    method: "POST",
    headers: { "content-type": "application/json", ...(secret ? { "x-everdoer-retell-secret": secret } : {}) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  process.env.RETELL_FUNCTION_SECRET = "fn-secret";
  process.env.RETELL_INTAKE_ENABLED = "1";
  requestCallbackForCall.mockReset().mockResolvedValue({ ok: true, when: "tomorrow at 9:00 am", note: "Booked." });
});

describe("schedule_callback route", () => {
  it("no secret or a wrong one → 401, and nothing runs", async () => {
    const body = { name: "schedule_callback", args: { in_minutes: 30 }, call: { direction: "outbound", metadata: { salesCallId: CALL } } };
    expect((await POST(post(body, null))).status).toBe(401);
    expect((await POST(post(body, "nope"))).status).toBe(401);
    expect(requestCallbackForCall).not.toHaveBeenCalled();
  });

  it("the call is the one in Retell's call metadata; an id in the arguments is ignored", async () => {
    const res = await POST(post({ name: "schedule_callback", args: { day: "tomorrow", time: "09:00", salesCallId: OTHER, sales_call_id: OTHER }, call: { direction: "outbound", metadata: { salesCallId: CALL } } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, when: "tomorrow at 9:00 am" });
    expect(requestCallbackForCall).toHaveBeenCalledTimes(1);
    const input = requestCallbackForCall.mock.calls[0][0] as { salesCallId: string | null; args: Record<string, unknown> };
    expect(input.salesCallId).toBe(CALL);
    expect(input.args).toMatchObject({ day: "tomorrow", time: "09:00" });
  });

  it("a call with no queued call behind it is passed on as none (the tool then says it can't book)", async () => {
    await POST(post({ name: "schedule_callback", args: { in_minutes: 30 }, call: { direction: "inbound" } }));
    expect((requestCallbackForCall.mock.calls[0][0] as { salesCallId: string | null }).salesCallId).toBeNull();
  });
});
