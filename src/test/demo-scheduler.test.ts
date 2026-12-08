// @vitest-environment node
/**
 * The live demo's scheduler registrations (workflow-engine/scheduler.ts → runLiveDemoPasses):
 * old sessions are cleared a few times a day, and a preview build a web restart left unfinished
 * is failed on the next tick, with its page told (docs/live-demo.md).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

let db: FakeDb;
vi.mock("@/server/supabase/admin", () => ({ createSupabaseAdminClient: () => db.client }));

import { DEMO_BUILD_STALE_RUNNING_MS } from "@/server/services/demo-sessions/config";
import { runLiveDemoPasses } from "@/server/services/workflow-engine/scheduler";

const ORG = "11111111-1111-4111-8111-111111111111";
const SESSION = "33333333-3333-4333-8333-333333333333";
const OLD_SESSION = "44444444-4444-4444-8444-444444444444";
const T0 = Date.parse("2026-12-11T15:00:00.000Z");
const DAY = 86_400_000;
const iso = (ms: number): string => new Date(ms).toISOString();

let appended: Array<Record<string, unknown>> = [];

function seed(): void {
  db = createFakeDb({
    demo_sessions: [
      { id: SESSION, organization_id: ORG, status: "open", expires_at: iso(T0 + 3_600_000) },
      { id: OLD_SESSION, organization_id: ORG, status: "ended", expires_at: iso(T0 - 31 * DAY) },
    ],
    demo_builds: [
      { id: "b-stuck", organization_id: ORG, session_id: SESSION, status: "running", started_at: iso(T0 - DEMO_BUILD_STALE_RUNNING_MS - 5_000), created_at: iso(T0 - 600_000) },
      { id: "b-live", organization_id: ORG, session_id: SESSION, status: "running", started_at: iso(T0 - 20_000), created_at: iso(T0 - 20_000) },
    ],
  });
  appended = [];
  db.onRpc((name, args) => {
    if (name === "append_demo_session_event") appended.push(args);
    return { data: appended.length + 1, error: null };
  });
}

const status = (id: string): unknown => db.tables.demo_builds.find((row) => row.id === id)?.status;
const sessions = (): unknown[] => db.tables.demo_sessions.map((row) => row.id);

beforeEach(() => {
  seed();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runLiveDemoPasses", () => {
  it("fails an unfinished build on every tick, and clears old sessions at most every six hours", async () => {
    // First tick of this process: both parts run.
    await runLiveDemoPasses(db.client, T0);
    expect(status("b-stuck")).toBe("failed");
    expect(status("b-live")).toBe("running");
    expect(appended).toEqual([{ p_session_id: SESSION, p_type: "build.failed", p_payload: { code: "interrupted", reason: "Something interrupted the preview. Try again." }, p_max_events: 500 }]);
    expect(sessions()).toEqual([SESSION]);

    // A minute later: the build that was live is now past the limit too; another session has
    // aged out, and stays until the purge's next turn.
    db.tables.demo_sessions.push({ id: OLD_SESSION, organization_id: ORG, status: "ended", expires_at: iso(T0 - 31 * DAY) });
    const later = T0 + DEMO_BUILD_STALE_RUNNING_MS;
    await runLiveDemoPasses(db.client, later);
    expect(status("b-live")).toBe("failed");
    expect(appended).toHaveLength(2);
    expect(sessions()).toEqual([SESSION, OLD_SESSION]);

    await runLiveDemoPasses(db.client, T0 + 6 * 3_600_000);
    expect(sessions()).toEqual([SESSION]);
  });

  it("never throws, and one part failing doesn't stop the other", async () => {
    // Far enough on that the purge is due again; both of its reads and the sweep's fail.
    const due = T0 + 13 * 3_600_000;
    db.failNext("demo_sessions", "select", { message: "connection reset" });
    await expect(runLiveDemoPasses(db.client, due)).resolves.toBeUndefined();
    expect(status("b-stuck")).toBe("failed"); // the sweep still ran

    seed();
    db.failNext("demo_builds", "select", { message: "connection reset" });
    await expect(runLiveDemoPasses(db.client, due + 7 * 3_600_000)).resolves.toBeUndefined();
    expect(sessions()).toEqual([SESSION]); // the purge still ran
    expect(status("b-stuck")).toBe("running");
  });
});
