import { describe, expect, it, vi } from "vitest";

// Shared recorder for the mocked admin client. vi.hoisted so the vi.mock factories
// below (which are hoisted above the imports) can close over it.
const h = vi.hoisted(() => {
  const fromCalls: string[] = [];
  const upserts: Array<{ table: string; row: Record<string, unknown>; options: unknown }> = [];
  const admin = {
    from(table: string) {
      fromCalls.push(table);
      return {
        upsert(row: Record<string, unknown>, options: unknown) {
          upserts.push({ table, row, options });
          return Promise.resolve({ error: null });
        },
      };
    },
  };
  return { fromCalls, upserts, admin };
});

vi.mock("@/server/services/retell/tenant", () => ({
  createRetellAdminClient: () => h.admin,
}));
vi.mock("@/server/services/retell/signature", () => ({
  verifyRetellSignature: () => true,
}));
vi.mock("@/server/services/retell/config", () => ({
  getRetellConfig: () => ({
    enabled: true,
    outboundEnabled: false,
    apiKey: "test-key",
    toleranceMs: 300_000,
    sourceSite: "a1marinestorage",
    leadSource: "retell_voice_agent",
  }),
}));
vi.mock("@/server/services/retell/auth", () => ({ logRetellPayload: () => undefined }));
const noteDemoCallState = vi.hoisted(() => vi.fn(async () => false));
vi.mock("@/server/services/demo-sessions/call", () => ({ noteDemoCallState }));

import { POST as retellWebhook } from "@/app/api/retell/webhook/route";

const callAnalyzed = {
  event: "call_analyzed",
  call: {
    call_id: "call_9f2c1e7b4a3d8e60",
    direction: "inbound",
    from_number: "+17055550188",
    transcript: "Agent: Hello...",
    call_analysis: { call_summary: "s", custom_analysis_data: { caller_name: "Paul" } },
  },
};

function postRetell(body: unknown): Promise<Response> {
  return retellWebhook(
    new Request("https://api.empirevu.com/api/retell/webhook", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "x-retell-signature": "sig" },
    }),
  );
}

describe("retell webhook — durable-first", () => {
  it("persists retell_calls, THEN enqueues inbound_webhook_jobs, THEN returns 200", async () => {
    h.fromCalls.length = 0;
    h.upserts.length = 0;

    const response = await postRetell(callAnalyzed);

    // 200 only after both writes.
    expect(response.status).toBe(200);
    // Order: the raw call lands in retell_calls before the job is enqueued.
    expect(h.fromCalls).toEqual(["retell_calls", "inbound_webhook_jobs"]);
    // The job row targets the call_id and carries the raw payload.
    const jobUpsert = h.upserts.find((u) => u.table === "inbound_webhook_jobs");
    expect(jobUpsert?.row.provider).toBe("retell");
    expect(jobUpsert?.row.external_id).toBe("call_9f2c1e7b4a3d8e60");
  });

  it("enqueues with on-conflict-do-nothing so a duplicate delivery is a no-op", async () => {
    h.fromCalls.length = 0;
    h.upserts.length = 0;

    await postRetell(callAnalyzed);

    const jobUpsert = h.upserts.find((u) => u.table === "inbound_webhook_jobs");
    expect(jobUpsert?.options).toEqual({ onConflict: "provider,external_id", ignoreDuplicates: true });
  });

  it("an owner talking to their own assistant is not a customer call: nothing stored, no announcement", async () => {
    h.fromCalls.length = 0;
    h.upserts.length = 0;

    for (const event of ["call_started", "call_analyzed"]) {
      const response = await postRetell({ event, call: { ...callAnalyzed.call, metadata: { source: "owner_line" } } });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true, ignored: "owner_line" });
    }
    expect(h.fromCalls).toEqual([]);
  });

  it("does not enqueue for non-analyzed events", async () => {
    h.fromCalls.length = 0;
    h.upserts.length = 0;

    const response = await postRetell({ event: "call_started", call: { call_id: "c-1" } });

    expect(response.status).toBe(200);
    expect(h.fromCalls).toEqual([]);
  });

  describe("the live demo's page (docs/live-demo.md → The call)", () => {
    const SALES_CALL = "44444444-4444-4444-8444-444444444444";

    it("call_started says connected and call_ended says ended, for the call WE named in the metadata", async () => {
      noteDemoCallState.mockClear();
      await postRetell({ event: "call_started", call: { call_id: "c-1", direction: "outbound", metadata: { salesCallId: SALES_CALL } } });
      await postRetell({ event: "call_ended", call: { call_id: "c-1", direction: "outbound", metadata: { salesCallId: SALES_CALL } } });
      expect(noteDemoCallState.mock.calls).toEqual([
        [SALES_CALL, "connected"],
        [SALES_CALL, "ended"],
      ]);
    });

    it("no other event touches it, and an id anywhere else in the payload is not used", async () => {
      noteDemoCallState.mockClear();
      await postRetell({ ...callAnalyzed, call: { ...callAnalyzed.call, metadata: { salesCallId: SALES_CALL } } });
      expect(noteDemoCallState).not.toHaveBeenCalled();
      await postRetell({ event: "call_ended", salesCallId: SALES_CALL, call: { call_id: "c-2", retell_llm_dynamic_variables: { salesCallId: SALES_CALL } } });
      expect(noteDemoCallState.mock.calls).toEqual([[null, "ended"]]);
    });

    it("the webhook answers 200 whatever the page was told", async () => {
      noteDemoCallState.mockClear();
      noteDemoCallState.mockResolvedValueOnce(true);
      const response = await postRetell({ event: "call_started", call: { call_id: "c-3", metadata: { salesCallId: SALES_CALL } } });
      expect(response.status).toBe(200);
    });
  });
});
