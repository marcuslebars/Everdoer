import { beforeEach, describe, expect, it, vi } from "vitest";

const { callContactWithMarina, assertPaidActionAllowed } = vi.hoisted(() => ({
  callContactWithMarina: vi.fn(async () => ({ ok: true })),
  assertPaidActionAllowed: vi.fn(async () => undefined),
}));

vi.mock("@/server/services/voice", () => ({ callContactWithMarina }));
vi.mock("@/server/services/workflow-engine/guards", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/services/workflow-engine/guards")>();
  return { ...actual, assertPaidActionAllowed };
});

import type { Tables } from "@/server/db/database.types";
import type { TenantServiceContext } from "@/server/services/shared";
import { executeWorkflowActions } from "@/server/services/workflow-engine/actions";
import { isHandAddedContactEvent } from "@/server/services/workflow-engine/guards";
import type { WorkflowAction, WorkflowEventContext } from "@/server/services/workflow-engine/types";

const ctx = { actorProfileId: null, organizationId: "org-1", supabase: {} } as unknown as TenantServiceContext;
const workflow = { id: "wf-1" } as Tables<"workflows">;
const CALL_LEAD = [{ type: "call_lead" }] as WorkflowAction[];

function event(eventType: string, actor: string | null, metadata: Record<string, unknown> = {}): WorkflowEventContext {
  return {
    activityEvent: { event_type: eventType, actor_user_id: actor },
    companyId: "co-1",
    entityId: "contact-1",
    entityType: "contact",
    fields: {},
    metadata,
  } as unknown as WorkflowEventContext;
}

describe("isHandAddedContactEvent", () => {
  it("is true for a contact.created with a signed-in actor", () => {
    expect(isHandAddedContactEvent(event("contact.created", "user-1"))).toBe(true);
  });
  it("is false for a website/intake lead (no actor)", () => {
    expect(isHandAddedContactEvent(event("contact.created", null, { source: "public_form" }))).toBe(false);
  });
  it("is false for other events, even with an actor", () => {
    expect(isHandAddedContactEvent(event("booking.created", "user-1"))).toBe(false);
  });
});

describe("call_lead on a new contact", () => {
  beforeEach(() => {
    callContactWithMarina.mockClear();
    assertPaidActionAllowed.mockClear();
  });

  it("does not call a contact the owner added by hand", async () => {
    const result = await executeWorkflowActions(ctx, event("contact.created", "user-1"), CALL_LEAD, { dryRun: false, workflow });
    expect(callContactWithMarina).not.toHaveBeenCalled();
    expect(result.actionsExecutedCount).toBe(0);
  });

  it("still calls a website lead", async () => {
    await executeWorkflowActions(ctx, event("contact.created", null, { source: "public_form" }), CALL_LEAD, { dryRun: false, workflow });
    expect(callContactWithMarina).toHaveBeenCalledWith(ctx, "contact-1", { triggerSource: "public_form" });
  });
});
