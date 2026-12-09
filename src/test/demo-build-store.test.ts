// @vitest-environment node
/**
 * Preview builds, the rows (src/server/services/demo-sessions/build-store.ts; docs/live-demo.md,
 * "Preview builds"): queueing, the status changes that decide who writes a build's last event,
 * the counts behind the limits, the reuse lookup, and the sweep for builds a restart left
 * unfinished. The table's own rules (one active build per session, the checks, the cascade) are
 * proven against real Postgres in scripts/sql-tests/zz_demo_builds.test.sql.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

let db: FakeDb;
vi.mock("@/server/supabase/admin", () => ({ createSupabaseAdminClient: () => db.client }));

import { NO_BUSINESS_FACTS } from "@/server/ai/business-reader";
import {
  buildSuperseded,
  claimBuild,
  countBuildsSince,
  countSessionBuilds,
  failBuild,
  findReusableBuild,
  finishBuild,
  insertBuild,
  INTERRUPTED_REASON,
  resetSweepWarningForTests,
  storeBuildTests,
  sweepStuckDemoBuilds,
} from "@/server/services/demo-sessions/build-store";
import { buildAgentCard } from "@/server/services/demo-sessions/card";
import type { PracticeOutcome } from "@/server/services/demo-sessions/practice";
import { DEMO_BUILD_STALE_QUEUED_MS, DEMO_BUILD_STALE_RUNNING_MS, DEMO_BUILD_TIMEOUT_MS } from "@/server/services/demo-sessions/config";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const SESSION = "33333333-3333-4333-8333-333333333333";
const SESSION_2 = "44444444-4444-4444-8444-444444444444";
const NOW = Date.parse("2026-12-11T15:00:00.000Z");
const iso = (ms: number): string => new Date(ms).toISOString();
const session = { id: SESSION, organizationId: ORG };

const CARD = buildAgentCard({
  homepageUrl: "https://northshoresnow.ca/",
  crawl: { pages: [{ url: "https://northshoresnow.ca/", text: "Spring cleanup — $250 per visit. Snow plowing." }], hoursText: null, phones: [], description: null },
  business: NO_BUSINESS_FACTS,
  drafts: [
    { name: "Spring cleanup", description: null, pricingType: "flat", baseCents: 25_000 },
    { name: "Snow plowing", description: null, pricingType: "flat", baseCents: null },
  ],
});

type Row = Record<string, unknown>;
function build(overrides: Row): Row {
  return {
    id: `b-${Math.random().toString(36).slice(2, 8)}`,
    organization_id: ORG,
    session_id: SESSION,
    website: "https://northshoresnow.ca/",
    site_key: "northshoresnow.ca",
    status: "queued",
    failure: null,
    error: null,
    card: null,
    prompt: null,
    reused_from: null,
    input_tokens: 0,
    output_tokens: 0,
    created_at: iso(NOW),
    started_at: null,
    finished_at: null,
    ...overrides,
  };
}

let appended: Array<Record<string, unknown>> = [];
function seed(builds: Row[] = []): void {
  db = createFakeDb({ demo_builds: builds, demo_sessions: [{ id: SESSION, organization_id: ORG, status: "open" }] });
  appended = [];
  db.onRpc((name, args) => {
    if (name === "append_demo_session_event") {
      appended.push(args);
      return { data: appended.length + 1, error: null };
    }
    return { data: null, error: null };
  });
}

const rows = (): Row[] => db.tables.demo_builds;

beforeEach(() => {
  seed();
  resetSweepWarningForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("queueing a build", () => {
  it("writes a queued row for the session it was given, and nothing from anywhere else", async () => {
    const inserted = await insertBuild(session, { website: "https://northshoresnow.ca/", siteKey: "northshoresnow.ca" });
    expect(inserted).not.toBe("active");
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ organization_id: ORG, session_id: SESSION, website: "https://northshoresnow.ca/", site_key: "northshoresnow.ca" });
    expect(rows()[0]).not.toHaveProperty("reused_from");
    expect(rows()[0]).not.toHaveProperty("status"); // the database's default: queued
  });

  it("marks a build that will show a recent card again", async () => {
    await insertBuild(session, { website: "https://northshoresnow.ca/", siteKey: "northshoresnow.ca", reusedFrom: "b-original" });
    expect(rows()[0]).toMatchObject({ reused_from: "b-original" });
  });

  it("answers 'active' when the database says the session already has one, and throws on anything else", async () => {
    db.failNext("demo_builds", "insert", { code: "23505", message: 'duplicate key value violates unique constraint "demo_builds_one_active_idx"' });
    expect(await insertBuild(session, { website: "https://northshoresnow.ca/", siteKey: "northshoresnow.ca" })).toBe("active");
    db.failNext("demo_builds", "insert", { code: "23503", message: "foreign key violation" });
    await expect(insertBuild(session, { website: "https://northshoresnow.ca/", siteKey: "northshoresnow.ca" })).rejects.toThrow(/demo build insert failed: foreign key violation/);
    expect(rows()).toEqual([]);
  });
});

describe("the status changes", () => {
  it("claims a queued build once", async () => {
    seed([build({ id: "b-1" })]);
    expect(await claimBuild("b-1", iso(NOW))).toBe(true);
    expect(rows()[0]).toMatchObject({ status: "running", started_at: iso(NOW) });
    expect(await claimBuild("b-1", iso(NOW + 1))).toBe(false);
    expect(rows()[0].started_at).toBe(iso(NOW));
    expect(await claimBuild("b-unknown", iso(NOW))).toBe(false);
  });

  it("finishes only a running build, with the card, the prompt and the counts", async () => {
    seed([build({ id: "b-1", status: "running" }), build({ id: "b-2", status: "failed", failure: "timeout" }), build({ id: "b-3", status: "queued" })]);
    const outcome = { card: CARD, prompt: "You are Everly…", inputTokens: 4_000, outputTokens: 600 };
    expect(await finishBuild("b-1", outcome, iso(NOW))).toBe(true);
    expect(rows()[0]).toMatchObject({ status: "done", card: CARD, prompt: "You are Everly…", pages: 1, services: 2, priced: 1, input_tokens: 4_000, output_tokens: 600, finished_at: iso(NOW) });
    // Already failed (the time limit, the sweep), or never claimed: untouched.
    expect(await finishBuild("b-2", outcome, iso(NOW))).toBe(false);
    expect(await finishBuild("b-3", outcome, iso(NOW))).toBe(false);
    expect(rows()[1]).toMatchObject({ status: "failed", failure: "timeout", card: null });
    expect(rows()[2]).toMatchObject({ status: "queued", card: null });
    // A second finish changes nothing either.
    expect(await finishBuild("b-1", { ...outcome, prompt: "other" }, iso(NOW + 5))).toBe(false);
    expect(rows()[0].prompt).toBe("You are Everly…");
  });

  it("never stores a prompt longer than the column takes", async () => {
    seed([build({ id: "b-1", status: "running" })]);
    await finishBuild("b-1", { card: CARD, prompt: "x".repeat(40_000), inputTokens: 0, outputTokens: 0 }, iso(NOW));
    expect(String(rows()[0].prompt)).toHaveLength(30_000);
    // …and the cut never lands in the middle of a character.
    seed([build({ id: "b-2", status: "running" })]);
    await finishBuild("b-2", { card: CARD, prompt: `${"x".repeat(29_999)}🚜 more`, inputTokens: 0, outputTokens: 0 }, iso(NOW));
    expect(String(rows()[0].prompt)).toBe("x".repeat(29_999));
  });

  it("fails only a build that is still open, with a code, and keeps the detail short", async () => {
    seed([build({ id: "b-1", status: "running" }), build({ id: "b-2", status: "queued" }), build({ id: "b-3", status: "done", card: CARD }), build({ id: "b-4", status: "failed", failure: "timeout" })]);
    expect(await failBuild("b-1", { failure: "unreachable", error: "E".repeat(900), inputTokens: 10, outputTokens: 2 }, iso(NOW))).toBe(true);
    expect(rows()[0]).toMatchObject({ status: "failed", failure: "unreachable", finished_at: iso(NOW), input_tokens: 10, output_tokens: 2 });
    expect(String(rows()[0].error)).toHaveLength(500);
    // Whatever an error's text holds, what is stored is one clean line the database will take.
    seed([build({ id: "b-x", status: "running" }), build({ id: "b-y", status: "running" })]);
    await failBuild("b-x", { failure: "error", error: `model said:\n\u0000 ${"🚜".repeat(400)}` }, iso(NOW));
    const stored = String(rows()[0].error);
    expect(stored.startsWith("model said: 🚜")).toBe(true);
    expect(stored.length).toBeLessThanOrEqual(500);
    expect(new TextDecoder().decode(new TextEncoder().encode(stored))).toBe(stored);
    await failBuild("b-y", { failure: "error", error: " \u0000 " }, iso(NOW));
    expect(rows()[1].error).toBeNull();
    seed([build({ id: "b-1", status: "running" }), build({ id: "b-2", status: "queued" }), build({ id: "b-3", status: "done", card: CARD }), build({ id: "b-4", status: "failed", failure: "timeout" })]);
    await failBuild("b-1", { failure: "unreachable", error: "E".repeat(900), inputTokens: 10, outputTokens: 2 }, iso(NOW));
    expect(await failBuild("b-2", { failure: "interrupted" }, iso(NOW))).toBe(true);
    expect(rows()[1]).toMatchObject({ status: "failed", failure: "interrupted", error: null, input_tokens: 0 });
    // Done stays done; failed keeps its first reason.
    expect(await failBuild("b-3", { failure: "timeout" }, iso(NOW))).toBe(false);
    expect(await failBuild("b-4", { failure: "error" }, iso(NOW))).toBe(false);
    expect(rows()[2]).toMatchObject({ status: "done", failure: null });
    expect(rows()[3]).toMatchObject({ status: "failed", failure: "timeout" });
  });

  it("lets exactly one of finish and fail win", async () => {
    seed([build({ id: "b-1", status: "running" }), build({ id: "b-2", status: "running" })]);
    const outcome = { card: CARD, prompt: "p", inputTokens: 0, outputTokens: 0 };
    expect([await finishBuild("b-1", outcome, iso(NOW)), await failBuild("b-1", { failure: "timeout" }, iso(NOW))]).toEqual([true, false]);
    expect([await failBuild("b-2", { failure: "timeout" }, iso(NOW)), await finishBuild("b-2", outcome, iso(NOW))]).toEqual([true, false]);
  });

  it("throws when the database does (the runner decides what that means)", async () => {
    seed([build({ id: "b-1", status: "running" })]);
    db.failNext("demo_builds", "update", { message: "connection reset" });
    await expect(finishBuild("b-1", { card: CARD, prompt: "p", inputTokens: 0, outputTokens: 0 }, iso(NOW))).rejects.toThrow(/demo build finish failed: connection reset/);
    db.failNext("demo_builds", "update", { message: "connection reset" });
    await expect(failBuild("b-1", { failure: "error" }, iso(NOW))).rejects.toThrow(/fail-mark failed/);
    db.failNext("demo_builds", "update", { message: "connection reset" });
    await expect(claimBuild("b-1", iso(NOW))).rejects.toThrow(/claim failed/);
  });
});

describe("the counts behind the limits", () => {
  it("counts a session's own builds, of every kind", async () => {
    seed([
      build({ id: "b-1", status: "done" }),
      build({ id: "b-2", status: "failed" }),
      build({ id: "b-3", status: "done", reused_from: "b-1" }),
      build({ id: "b-4", session_id: SESSION_2 }),
      build({ id: "b-5", organization_id: OTHER_ORG }), // same session id under another organization: not this session
    ]);
    expect(await countSessionBuilds(session)).toBe(3);
    expect(await countSessionBuilds({ id: SESSION_2, organizationId: ORG })).toBe(1);
    const query = db.queries.at(-1);
    expect(query?.filters).toEqual([
      { kind: "eq", column: "session_id", value: SESSION_2 },
      { kind: "eq", column: "organization_id", value: ORG },
    ]);
  });

  it("counts toward the daily cap only builds that read a website, since a given time", async () => {
    seed([
      build({ id: "b-1", created_at: iso(NOW - 3_600_000) }),
      build({ id: "b-2", created_at: iso(NOW - 3_600_000), status: "failed" }), // a failed build still cost something
      build({ id: "b-3", created_at: iso(NOW - 3_600_000), reused_from: "b-1" }), // shown again: free
      build({ id: "b-4", created_at: iso(NOW - 90_000_000) }), // yesterday
      build({ id: "b-5", created_at: iso(NOW - 60_000), session_id: SESSION_2 }),
    ]);
    expect(await countBuildsSince(iso(NOW - 86_400_000))).toBe(3);
    expect(await countBuildsSince(iso(NOW))).toBe(0);
  });

  it("throws when it can't count (the route then refuses the build)", async () => {
    db.failNext("demo_builds", "select", { message: "connection reset" });
    await expect(countBuildsSince(iso(NOW))).rejects.toThrow(/demo build count failed/);
    db.failNext("demo_builds", "select", { message: "connection reset" });
    await expect(countSessionBuilds(session)).rejects.toThrow(/demo build count failed/);
  });
});

describe("a recent card for the same address", () => {
  const since = iso(NOW - 600_000);
  const SAME = { siteKey: "northshoresnow.ca", website: "https://northshoresnow.ca/" };

  it("finds the newest finished build that really read the site", async () => {
    seed([
      build({ id: "b-old", status: "done", card: CARD, finished_at: iso(NOW - 500_000) }),
      build({ id: "b-new", status: "done", card: { ...CARD, name: "Newest" }, finished_at: iso(NOW - 100_000), session_id: SESSION_2 }),
      build({ id: "b-repeat", status: "done", card: CARD, finished_at: iso(NOW - 50_000), reused_from: "b-new" }), // a repeat is not a source
      build({ id: "b-failed", status: "failed", finished_at: iso(NOW - 10_000) }),
      build({ id: "b-running", status: "running" }),
      build({ id: "b-other", status: "done", card: CARD, finished_at: iso(NOW - 5_000), site_key: "othersite.ca" }),
    ]);
    const found = await findReusableBuild(SAME, since);
    expect(found?.id).toBe("b-new");
    expect(found?.card.name).toBe("Newest");
    expect(await findReusableBuild({ siteKey: "nobody.ca", website: "https://nobody.ca/" }, since)).toBeNull();
  });

  it("treats the scheme, 'www.' and a trailing slash as the same address, and a different path as a different one", async () => {
    seed([build({ id: "b-1", status: "done", card: CARD, finished_at: iso(NOW - 1_000), website: "https://www.northshoresnow.ca/" })]);
    for (const website of ["https://northshoresnow.ca/", "http://northshoresnow.ca/", "https://www.northshoresnow.ca"]) {
      expect((await findReusableBuild({ siteKey: "northshoresnow.ca", website }, since))?.id, website).toBe("b-1");
    }
    for (const website of ["https://northshoresnow.ca/services", "https://northshoresnow.ca/brochure.pdf"]) {
      expect(await findReusableBuild({ siteKey: "northshoresnow.ca", website }, since), website).toBeNull();
    }
  });

  it("never shows one business the card of another on the same host", async () => {
    seed([
      build({ id: "b-acme", status: "done", card: { ...CARD, name: "Acme Plumbing" }, finished_at: iso(NOW - 1_000), site_key: "sites.google.com", website: "https://sites.google.com/view/acme-plumbing" }),
      build({ id: "b-bob", status: "done", card: { ...CARD, name: "Bob's Roofing" }, finished_at: iso(NOW - 2_000), site_key: "sites.google.com", website: "https://sites.google.com/view/bobs-roofing/" }),
    ]);
    const host = "sites.google.com";
    expect((await findReusableBuild({ siteKey: host, website: "https://sites.google.com/view/bobs-roofing" }, since))?.card.name).toBe("Bob's Roofing");
    expect((await findReusableBuild({ siteKey: host, website: "https://sites.google.com/view/acme-plumbing/" }, since))?.card.name).toBe("Acme Plumbing");
    expect(await findReusableBuild({ siteKey: host, website: "https://sites.google.com/view/carols-cleaning" }, since)).toBeNull();
    expect(await findReusableBuild({ siteKey: host, website: "https://sites.google.com/view/Acme-Plumbing" }, since)).toBeNull(); // paths are case-sensitive
  });

  it("ignores one that is too old, or whose card this code can't read", async () => {
    seed([build({ id: "b-old", status: "done", card: CARD, finished_at: iso(NOW - 700_000) })]);
    expect(await findReusableBuild(SAME, since)).toBeNull();
    seed([build({ id: "b-odd", status: "done", card: { version: 0, name: "from an older release" }, finished_at: iso(NOW - 1_000) })]);
    expect(await findReusableBuild(SAME, since)).toBeNull();
    seed([build({ id: "b-null", status: "done", card: null, finished_at: iso(NOW - 1_000) })]);
    expect(await findReusableBuild(SAME, since)).toBeNull();
    // An unreadable newer card doesn't hide a readable older one; a stored address that isn't one is skipped.
    seed([
      build({ id: "b-odd", status: "done", card: { version: 0 }, finished_at: iso(NOW - 1_000) }),
      build({ id: "b-bad", status: "done", card: CARD, finished_at: iso(NOW - 2_000), website: "not a url" }),
      build({ id: "b-good", status: "done", card: CARD, finished_at: iso(NOW - 3_000) }),
    ]);
    expect((await findReusableBuild(SAME, since))?.id).toBe("b-good");
  });

  it("throws on a database error (the route then builds fresh)", async () => {
    db.failNext("demo_builds", "select", { message: "connection reset" });
    await expect(findReusableBuild(SAME, since)).rejects.toThrow(/reuse lookup failed/);
  });
});

describe("a build's practice chats", () => {
  const SAME = { siteKey: "northshoresnow.ca", website: "https://northshoresnow.ca/" };
  const since = iso(NOW - 600_000);
  const TESTS: PracticeOutcome = {
    version: 1,
    items: [{ id: "discount", name: "Pushes for a discount", result: "missed", note: "Offered a discount your site doesn't mention" }],
    passed: 0,
    of: 1,
    skipped: 0,
    questions: ["Do you ever discount or price match? Tell her what to say."],
    inputTokens: 12_000,
    outputTokens: 900,
    ms: 18_000,
  };

  it("are kept only with a build that is done", async () => {
    seed([build({ id: "b-done", status: "done", card: CARD, finished_at: iso(NOW - 1_000) }), build({ id: "b-run", status: "running", session_id: SESSION_2 }), build({ id: "b-failed", status: "failed", failure: "timeout", session_id: SESSION_2 })]);
    expect(await storeBuildTests("b-done", TESTS)).toBe(true);
    expect(await storeBuildTests("b-run", TESTS)).toBe(false);
    expect(await storeBuildTests("b-failed", TESTS)).toBe(false);
    expect(await storeBuildTests("b-nobody", TESTS)).toBe(false);
    const byId = Object.fromEntries(rows().map((row) => [row.id, row]));
    expect(byId["b-done"].tests).toEqual(TESTS);
    expect(byId["b-run"].tests ?? null).toBeNull();
    expect(byId["b-failed"].tests ?? null).toBeNull();
    db.failNext("demo_builds", "update", { message: "connection reset" });
    await expect(storeBuildTests("b-done", TESTS)).rejects.toThrow(/could not be stored/);
  });

  it("stop being written to the page once the session has a newer build", async () => {
    seed([
      build({ id: "b-first", status: "done", created_at: iso(NOW - 60_000) }),
      build({ id: "b-elsewhere", status: "running", created_at: iso(NOW - 1_000), session_id: SESSION_2 }),
    ]);
    expect(await buildSuperseded(session, "b-first")).toBe(false);
    seed([build({ id: "b-first", status: "done", created_at: iso(NOW - 60_000) }), build({ id: "b-second", status: "queued", created_at: iso(NOW - 1_000) })]);
    expect(await buildSuperseded(session, "b-first")).toBe(true);
    expect(await buildSuperseded(session, "b-second")).toBe(false);
    // Another organization's rows are never looked at.
    expect(await buildSuperseded({ id: SESSION, organizationId: OTHER_ORG }, "b-first")).toBe(false);
    db.failNext("demo_builds", "select", { message: "connection reset" });
    await expect(buildSuperseded(session, "b-first")).rejects.toThrow(/lookup failed/);
  });

  it("come back with a recent card only when asked for, and only if this code wrote them", async () => {
    seed([build({ id: "b-1", status: "done", card: CARD, finished_at: iso(NOW - 1_000), tests: TESTS })]);
    expect((await findReusableBuild(SAME, since, { withTests: true }))?.tests).toEqual(TESTS);
    // Not asked for (the chats are switched off): the column isn't even read.
    expect((await findReusableBuild(SAME, since))?.tests).toBeNull();
    for (const tests of [null, { version: 9 }, "nonsense", { ...TESTS, items: [{ id: "x" }] }]) {
      seed([build({ id: "b-1", status: "done", card: CARD, finished_at: iso(NOW - 1_000), tests })]);
      const found = await findReusableBuild(SAME, since, { withTests: true });
      expect(found?.id).toBe("b-1");
      expect(found?.tests).toBeNull();
    }
  });
});

describe("the sweep", () => {
  it("fails builds a restart left unfinished, and tells each page", async () => {
    seed([
      build({ id: "b-stuck", status: "running", started_at: iso(NOW - DEMO_BUILD_STALE_RUNNING_MS - 1_000) }),
      build({ id: "b-fresh", status: "running", started_at: iso(NOW - 30_000), session_id: SESSION_2 }),
      build({ id: "b-lost", status: "queued", created_at: iso(NOW - DEMO_BUILD_STALE_QUEUED_MS - 1_000), session_id: SESSION_2 }),
      build({ id: "b-new", status: "queued", created_at: iso(NOW - 5_000) }),
      build({ id: "b-done", status: "done", started_at: iso(NOW - 900_000), finished_at: iso(NOW - 890_000) }),
      build({ id: "b-failed", status: "failed", started_at: iso(NOW - 900_000), failure: "timeout" }),
    ]);
    expect(await sweepStuckDemoBuilds(db.client, NOW)).toBe(2);
    const byId = Object.fromEntries(rows().map((row) => [row.id, row]));
    expect(byId["b-stuck"]).toMatchObject({ status: "failed", failure: "interrupted", error: "swept: no progress", finished_at: iso(NOW) });
    expect(byId["b-lost"]).toMatchObject({ status: "failed", failure: "interrupted" });
    expect(byId["b-fresh"].status).toBe("running");
    expect(byId["b-new"].status).toBe("queued");
    expect(byId["b-done"].status).toBe("done");
    expect(byId["b-failed"].failure).toBe("timeout");
    expect(appended).toEqual([
      { p_session_id: SESSION, p_type: "build.failed", p_payload: { code: "interrupted", reason: INTERRUPTED_REASON }, p_max_events: 500 },
      { p_session_id: SESSION_2, p_type: "build.failed", p_payload: { code: "interrupted", reason: INTERRUPTED_REASON }, p_max_events: 500 },
    ]);
    // Again: nothing left to do, nobody told twice.
    expect(await sweepStuckDemoBuilds(db.client, NOW)).toBe(0);
    expect(appended).toHaveLength(2);
  });

  it("never touches a build its own runner could still finish", () => {
    // A live runner has always ended by its time limit; the sweep waits longer than that.
    expect(DEMO_BUILD_STALE_RUNNING_MS).toBeGreaterThan(DEMO_BUILD_TIMEOUT_MS + 20_000);
    expect(DEMO_BUILD_STALE_QUEUED_MS).toBeGreaterThanOrEqual(60_000);
  });

  it("works in bounded batches", async () => {
    seed(Array.from({ length: 7 }, (_, i) => build({ id: `b-${i}`, status: "running", started_at: iso(NOW - 600_000 - i) })));
    expect(await sweepStuckDemoBuilds(db.client, NOW, { batch: 3 })).toBe(3);
    expect(await sweepStuckDemoBuilds(db.client, NOW, { batch: 3 })).toBe(3);
    expect(await sweepStuckDemoBuilds(db.client, NOW, { batch: 3 })).toBe(1);
  });

  it("still fails the build when its session can't be told (it closed), and never throws", async () => {
    seed([build({ id: "b-1", status: "running", started_at: iso(NOW - 600_000) }), build({ id: "b-2", status: "running", started_at: iso(NOW - 600_000), session_id: SESSION_2 })]);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let call = 0;
    db.onRpc(() => {
      call += 1;
      return call === 1 ? { data: null, error: { message: "connection reset" } } : { data: null, error: null }; // an error, then a closed session
    });
    expect(await sweepStuckDemoBuilds(db.client, NOW)).toBe(2);
    expect(rows().map((row) => row.status)).toEqual(["failed", "failed"]);

    seed([build({ id: "b-3", status: "running", started_at: iso(NOW - 600_000) })]);
    db.failNext("demo_builds", "select", { message: "connection reset" });
    expect(await sweepStuckDemoBuilds(db.client, NOW)).toBe(0);
    expect(rows()[0].status).toBe("running");
  });

  it("stays quiet, after saying so once, when the table isn't there yet", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const code of ["42P01", "PGRST205", "42P01"]) {
      db.failNext("demo_builds", "select", { code, message: 'relation "public.demo_builds" does not exist' });
      expect(await sweepStuckDemoBuilds(db.client, NOW)).toBe(0);
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("20261211100000_demo_builds.sql");
    expect(error).not.toHaveBeenCalled();
  });
});
