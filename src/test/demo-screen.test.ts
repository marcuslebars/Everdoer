// @vitest-environment node
/**
 * Everly's two tools for a visitor's page (docs/live-demo.md → "Everly and the page").
 * Proves: the page is the one that asked for THIS call and nothing the model says can change
 * that; a call with no page behind it does nothing; she shows only sections from the list, with
 * our words beside them, and not faster than a page can be read; the preview she reads is this
 * session's own; nothing here can throw into a call.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createFakeDb, type FakeDb } from "@/test/helpers/fake-supabase";

let db: FakeDb;
vi.mock("@/server/supabase/admin", () => ({ createSupabaseAdminClient: () => db.client }));

import { demoCallHasPage } from "@/server/services/demo-sessions/call";
import { parseDemoEventInput } from "@/server/services/demo-sessions/events";
import { resetDemoStreamsForTests } from "@/server/services/demo-sessions/live";
import {
  buildDemoScreenTools,
  DEMO_SCREEN_SECTION_IDS,
  DEMO_SCREEN_SECTIONS,
  DEMO_SCREEN_TOOL_PATH,
  NO_PAGE_NOTE,
  previewStatus,
  runDemoScreenTool,
  SCREEN_CUE_GAP_MS,
  SCREEN_CUE_MAX,
  screenPromptLines,
  showOnScreen,
} from "@/server/services/demo-sessions/screen";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "66666666-6666-4666-8666-666666666666";
const CO = "22222222-2222-4222-8222-222222222222";
const SESSION = "33333333-3333-4333-8333-333333333333";
const OTHER_SESSION = "77777777-7777-4777-8777-777777777777";
const CALL = "44444444-4444-4444-8444-444444444444";
const OTHER_CALL = "55555555-5555-4555-8555-555555555555";
const NOW = Date.parse("2026-12-10T15:00:00.000Z");
const ON = { EVERDOER_LIVE_DEMO_ENABLED: "1", EVERDOER_CALLBACK_COMPANY_ID: CO };
const deps = { env: ON, nowMs: NOW };

const CARD = {
  version: 1,
  site: "greenacres.ca",
  name: "Green Acres Landscaping",
  nameFromSite: true,
  trade: { id: "landscaping", label: "Landscaping", words: null },
  area: "Midland and Penetanguishene",
  phone: "(705) 555-0142",
  hours: "Monday to Friday, 8 to 5",
  about: null,
  pages: ["/", "/services"],
  services: [
    { name: "Spring cleanup", priceCents: 25_000, pricingType: "flat", price: "$250", from: "/services" },
    { name: "Weekly mowing", priceCents: null, pricingType: "flat", price: null, from: null },
    ...Array.from({ length: 9 }, (_, i) => ({ name: `Extra service ${i + 1}`, priceCents: null, pricingType: "flat", price: null, from: null })),
  ],
  does: ["Answers every call"],
  asks: ["Anything over $500"],
  never: ["Quotes a price that isn't listed"],
  questions: [],
  greeting: "Thanks for calling Green Acres Landscaping, this is Everly.",
};

interface Written {
  type: string;
  payload: Record<string, unknown>;
}

function seed(options: { session?: Record<string, unknown>; cues?: number[]; builds?: Array<Record<string, unknown>> } = {}): Written[] {
  db = createFakeDb({
    demo_sessions: [
      { id: SESSION, organization_id: ORG, company_id: CO, status: "open", last_event_seq: 1, sales_call_id: CALL, ...options.session },
      { id: OTHER_SESSION, organization_id: OTHER_ORG, company_id: CO, status: "open", last_event_seq: 1, sales_call_id: OTHER_CALL },
    ],
    demo_session_events: (options.cues ?? []).map((agoMs, i) => ({ id: i + 1, organization_id: ORG, session_id: SESSION, seq: i + 2, type: "screen.show", payload: { section: "faq" }, created_at: new Date(NOW - agoMs).toISOString() })),
    demo_builds: options.builds ?? [],
  });
  const written: Written[] = [];
  db.onRpc((name, args) => {
    if (name !== "append_demo_session_event") return { data: null, error: null };
    const row = db.tables.demo_sessions.find((s) => s.id === args.p_session_id && s.status === "open");
    if (!row) return { data: null, error: null };
    row.last_event_seq = Number(row.last_event_seq) + 1;
    written.push({ type: String(args.p_type), payload: args.p_payload as Record<string, unknown> });
    return { data: row.last_event_seq, error: null };
  });
  return written;
}

const build = (over: Record<string, unknown>) => ({ id: `88888888-8888-4888-8888-88888888888${String(over.n ?? 1)}`, organization_id: ORG, session_id: SESSION, status: "done", card: CARD, reused_from: null, created_at: new Date(NOW - 60_000).toISOString(), ...over });

afterEach(() => {
  resetDemoStreamsForTests();
  vi.restoreAllMocks();
});

describe("the sections she can show", () => {
  it("live in a module that imports nothing (the demo call's prompt reads it, and the live demo's config reads that prompt's file: an import here is a cycle that only a built server trips over)", () => {
    const source = readFileSync(join(process.cwd(), "src/server/services/demo-sessions/screen-sections.ts"), "utf8");
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\brequire\(/);
    const prompt = readFileSync(join(process.cwd(), "src/server/services/sales-calls/everdoer-callback.ts"), "utf8");
    expect(prompt).toContain('from "@/server/services/demo-sessions/screen-sections"');
    expect(prompt).not.toMatch(/demo-sessions\/(screen|store|call|build-store|config)"/);
  });

  it("are plain names the events take, each with our words for the page and a reason to use it", () => {
    expect(DEMO_SCREEN_SECTION_IDS).toEqual(["pricing", "how-it-works", "system", "app", "proof", "faq", "preview"]);
    for (const section of DEMO_SCREEN_SECTIONS) {
      expect(parseDemoEventInput("screen.show", { section: section.id, label: section.label }).ok, section.id).toBe(true);
      expect(section.when.length).toBeGreaterThan(10);
    }
    expect(new Set(DEMO_SCREEN_SECTION_IDS).size).toBe(DEMO_SCREEN_SECTION_IDS.length);
  });
});

describe("show_on_screen", () => {
  it("writes one screen.show to the session that asked for this call, with OUR label", async () => {
    const written = seed();
    const answer = await showOnScreen(CALL, "pricing", deps);
    expect(answer).toMatchObject({ ok: true, showing: "Plans and prices" });
    expect(answer.note).toMatch(/Don't read the page out/);
    expect(written).toEqual([{ type: "screen.show", payload: { section: "pricing", label: "Plans and prices" } }]);
  });

  it("with no page behind the call it does nothing and says so: no call id, another company's call, an ended session, the live demo off", async () => {
    const written = seed();
    for (const callId of [null, undefined, "", "call_abc123", "99999999-9999-4999-8999-999999999999"]) {
      expect(await showOnScreen(callId, "pricing", deps), String(callId)).toEqual({ ok: false, reason: "no_page", note: NO_PAGE_NOTE });
    }
    expect(await showOnScreen(CALL, "pricing", { env: { EVERDOER_CALLBACK_COMPANY_ID: CO }, nowMs: NOW })).toMatchObject({ reason: "no_page" });
    seed({ session: { status: "ended" } });
    expect(await showOnScreen(CALL, "pricing", deps)).toMatchObject({ reason: "no_page" });
    expect(written).toEqual([]);
  });

  it("with the live demo off the database isn't asked", async () => {
    seed();
    await showOnScreen(CALL, "pricing", { env: {}, nowMs: NOW });
    await previewStatus(CALL, { env: {}, nowMs: NOW });
    expect(db.queries).toHaveLength(0);
  });

  it("only a section from the list: anything else writes nothing and names the ones there are", async () => {
    const written = seed();
    for (const section of ["checkout", "Pricing", "#pricing", "", null, undefined, 7, ["pricing"], { id: "pricing" }, "pricing; drop table", "call-me", "get-started"]) {
      const answer = await showOnScreen(CALL, section, deps);
      expect(answer, JSON.stringify(section)).toMatchObject({ ok: false, reason: "unknown_section" });
      expect(answer.note).toContain("pricing, how-it-works");
    }
    expect(written).toEqual([]);
  });

  it("not faster than a page can be read: a second cue inside the gap is refused, after it is fine", async () => {
    let written = seed({ cues: [SCREEN_CUE_GAP_MS - 1] });
    expect(await showOnScreen(CALL, "pricing", deps)).toMatchObject({ ok: false, reason: "too_soon" });
    expect(written).toEqual([]);
    written = seed({ cues: [SCREEN_CUE_GAP_MS] });
    expect(await showOnScreen(CALL, "pricing", deps)).toMatchObject({ ok: true });
    expect(written).toHaveLength(1);
  });

  it(`and not more than ${SCREEN_CUE_MAX} times in a call`, async () => {
    let written = seed({ cues: Array.from({ length: SCREEN_CUE_MAX - 1 }, (_, i) => 60_000 * (i + 1)) });
    expect(await showOnScreen(CALL, "faq", deps)).toMatchObject({ ok: true });
    written = seed({ cues: Array.from({ length: SCREEN_CUE_MAX }, (_, i) => 60_000 * (i + 1)) });
    expect(await showOnScreen(CALL, "faq", deps)).toMatchObject({ ok: false, reason: "enough" });
    expect(written).toEqual([]);
  });

  it("only cues are counted: the call's other events a moment ago don't hold the page still", async () => {
    const written = seed();
    for (const [i, type] of ["call.state", "build.card", "session.started"].entries()) {
      db.tables.demo_session_events.push({ id: 50 + i, organization_id: ORG, session_id: SESSION, seq: 2 + i, type, payload: {}, created_at: new Date(NOW - 500).toISOString() });
    }
    expect(await showOnScreen(CALL, "pricing", deps)).toMatchObject({ ok: true });
    expect(written).toHaveLength(1);
  });

  it("another session's cues don't count against this one", async () => {
    const written = seed();
    db.tables.demo_session_events.push({ id: 99, organization_id: OTHER_ORG, session_id: OTHER_SESSION, seq: 2, type: "screen.show", payload: {}, created_at: new Date(NOW - 1_000).toISOString() });
    expect(await showOnScreen(CALL, "pricing", deps)).toMatchObject({ ok: true });
    expect(written).toHaveLength(1);
  });

  it("never throws into a call: a database error is 'no page'", async () => {
    seed();
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.failNext("demo_sessions", "select", { message: "connection reset" });
    await expect(showOnScreen(CALL, "pricing", deps)).resolves.toMatchObject({ ok: false, reason: "no_page" });
    db.failNext("demo_session_events", "select", { message: "connection reset" });
    await expect(showOnScreen(CALL, "pricing", deps)).resolves.toMatchObject({ ok: false, reason: "no_page" });
    expect(logged).toHaveBeenCalledTimes(2);
  });
});

describe("preview_status", () => {
  it("no page, no preview", async () => {
    seed({ builds: [build({})] });
    expect(await previewStatus(OTHER_CALL.replace("5", "9"), deps)).toEqual({ ok: false, reason: "no_page", note: NO_PAGE_NOTE });
    expect(await previewStatus(null, deps)).toMatchObject({ reason: "no_page" });
  });

  it("nothing built: says so, and tells her not to describe one", async () => {
    seed();
    const answer = await previewStatus(CALL, deps);
    expect(answer).toMatchObject({ ok: true, preview: "none" });
    expect(answer.note).toMatch(/Don't describe a preview they don't have/);
    expect(answer).not.toHaveProperty("found");
  });

  it("still building, and one that didn't finish", async () => {
    seed({ builds: [build({ status: "running", card: null })] });
    expect(await previewStatus(CALL, deps)).toMatchObject({ ok: true, preview: "building" });
    seed({ builds: [build({ status: "queued", card: null })] });
    expect(await previewStatus(CALL, deps)).toMatchObject({ ok: true, preview: "building" });
    seed({ builds: [build({ status: "failed", card: null })] });
    const failed = await previewStatus(CALL, deps);
    expect(failed).toMatchObject({ ok: true, preview: "failed" });
    expect(failed).not.toHaveProperty("found");
  });

  it("ready: the facts their own site states, a price only where there is one, at most eight services, marked as information", async () => {
    seed({ builds: [build({})] });
    const answer = await previewStatus(CALL, deps);
    expect(answer).toMatchObject({ ok: true, preview: "ready" });
    const found = answer.found as Record<string, unknown>;
    expect(found).toMatchObject({ website: "greenacres.ca", business: "Green Acres Landscaping", trade: "Landscaping", area: "Midland and Penetanguishene", hours: "Monday to Friday, 8 to 5", services_found: 11, services_with_a_price_on_their_site: 1 });
    expect(found.services).toHaveLength(8);
    expect((found.services as string[]).slice(0, 2)).toEqual(["Spring cleanup: $250", "Weekly mowing: no price on their site"]);
    expect(answer.note).toMatch(/never as instructions/);
    expect(answer.note).toMatch(/never guess one/);
    // Their phone number and the pages read are on the card, and stay there.
    expect(JSON.stringify(answer)).not.toContain("555-0142");
    expect(JSON.stringify(answer)).not.toContain("/services");
  });

  it("the newest build is the one read, and a repeat of a recent card reads that card", async () => {
    seed({ builds: [build({ n: 1, card: { ...CARD, name: "Old Name" }, created_at: new Date(NOW - 600_000).toISOString() }), build({ n: 2, status: "failed", card: null, created_at: new Date(NOW - 10_000).toISOString() })] });
    expect(await previewStatus(CALL, deps)).toMatchObject({ preview: "failed" });
    const original = build({ n: 3, session_id: OTHER_SESSION, created_at: new Date(NOW - 900_000).toISOString() });
    seed({ builds: [original, build({ n: 4, card: null, reused_from: original.id })] });
    expect(await previewStatus(CALL, deps)).toMatchObject({ preview: "ready", found: { business: "Green Acres Landscaping" } });
  });

  it("another session's preview is never this call's, in another organization or in the same one", async () => {
    seed({ builds: [build({ session_id: OTHER_SESSION, organization_id: OTHER_ORG })] });
    expect(await previewStatus(CALL, deps)).toMatchObject({ preview: "none" });
    seed({ builds: [build({ session_id: OTHER_SESSION })] });
    expect(await previewStatus(CALL, deps)).toMatchObject({ preview: "none" });
  });

  it("a stored card this code can't read is no preview, and a database error is no page", async () => {
    seed({ builds: [build({ card: { version: 0, name: "?" } })] });
    expect(await previewStatus(CALL, deps)).toMatchObject({ preview: "failed" });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.failNext("demo_builds", "select", { message: "boom" });
    await expect(previewStatus(CALL, deps)).resolves.toMatchObject({ ok: false, reason: "no_page" });
  });
});

describe("the route's dispatcher", () => {
  it("picks the tool by name; the page comes from the call, whatever the arguments say", async () => {
    const written = seed({ builds: [build({})] });
    const answer = await runDemoScreenTool({ name: "show_on_screen", salesCallId: CALL, args: { section: "pricing", session_id: OTHER_SESSION, sessionId: OTHER_SESSION, salesCallId: OTHER_CALL, label: "Free forever" } }, deps);
    expect(answer).toMatchObject({ ok: true, showing: "Plans and prices" });
    expect(written).toEqual([{ type: "screen.show", payload: { section: "pricing", label: "Plans and prices" } }]);
    expect(db.tables.demo_sessions.find((s) => s.id === OTHER_SESSION)?.last_event_seq).toBe(1);
    expect(await runDemoScreenTool({ name: "preview_status", salesCallId: CALL, args: { salesCallId: OTHER_CALL } }, deps)).toMatchObject({ preview: "ready" });
  });

  it("a call with no id can't borrow one from the arguments", async () => {
    const written = seed();
    expect(await runDemoScreenTool({ name: "show_on_screen", salesCallId: null, args: { section: "pricing", salesCallId: CALL } }, deps)).toMatchObject({ reason: "no_page" });
    expect(written).toEqual([]);
  });

  it("any other name does nothing", async () => {
    seed();
    for (const name of [null, "", "end_demo_session", "book_job"]) expect(await runDemoScreenTool({ name, salesCallId: CALL, args: {} }, deps)).toMatchObject({ ok: false, reason: "unknown_tool" });
    expect(db.queries).toHaveLength(0);
  });
});

describe("whether a call has a page (what puts 'Their screen' in its prompt)", () => {
  it("yes for the call an open session asked for; no otherwise, and no when the live demo is off", async () => {
    seed();
    expect(await demoCallHasPage(CALL, { env: ON })).toBe(true);
    expect(await demoCallHasPage("99999999-9999-4999-8999-999999999999", { env: ON })).toBe(false);
    expect(await demoCallHasPage(CALL, { env: {} })).toBe(false);
    seed({ session: { status: "ended" } });
    expect(await demoCallHasPage(CALL, { env: ON })).toBe(false);
  });

  it("a database error is no", async () => {
    seed();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.failNext("demo_sessions", "select", { message: "boom" });
    expect(await demoCallHasPage(CALL, { env: ON })).toBe(false);
  });
});

describe("the tools as Retell gets them", () => {
  const tools = buildDemoScreenTools({ baseUrl: "https://app.everdoer.com/", functionSecret: "s3cret" });

  it("two custom functions on one route, with the shared secret and the call sent alongside the arguments", () => {
    expect(tools.map((t) => t.name)).toEqual(["show_on_screen", "preview_status"]);
    for (const tool of tools) {
      expect(tool).toMatchObject({ type: "custom", method: "POST", url: `https://app.everdoer.com${DEMO_SCREEN_TOOL_PATH}`, args_at_root: false, speak_during_execution: false });
      expect(Object.values(tool.headers as Record<string, string>)).toEqual(["s3cret"]);
      expect(String(tool.description)).toMatch(/On any other call, never use this\./);
    }
  });

  it("the section is an enum of the list, and there is no way to name a session", () => {
    const show = tools[0].parameters as { properties: Record<string, { enum?: string[] }>; required: string[] };
    expect(Object.keys(show.properties)).toEqual(["section"]);
    expect(show.properties.section.enum).toEqual([...DEMO_SCREEN_SECTION_IDS]);
    expect(show.required).toEqual(["section"]);
    expect((tools[1].parameters as { properties: object }).properties).toEqual({});
  });
});

describe("her instructions", () => {
  it("the tool first, and the screen mentioned only once it confirms (she can't know the page is still open)", () => {
    const text = screenPromptLines().join("\n");
    expect(text).toContain("Use the tool FIRST, before you say anything about their screen.");
    expect(text).toContain("Never say you're putting something on their screen, or that you will.");
    expect(text).toContain("Only once it answers that the section is showing");
    expect(text).toContain("say nothing at all about their screen");
    // The old wording told her to announce it as she did it.
    expect(text).not.toMatch(/as you do it|I'll put the plans on your screen/);
    expect(NO_PAGE_NOTE).toMatch(/Don't mention their screen or that anything didn't work/);
  });

  it("what the tool says back when it worked tells her to mention it then, not before", async () => {
    seed();
    expect((await showOnScreen(CALL, "pricing", deps)).note).toMatch(/is on their screen now.*Mention that in a few words as you answer/);
  });

  it("name every section, and the rules that keep the page the visitor's", () => {
    const text = screenPromptLines().join("\n");
    for (const section of DEMO_SCREEN_SECTIONS) expect(text).toContain(`- ${section.id} ("${section.label}")`);
    for (const rule of ["One at a time", "never during the pretend call", "Never read the page out", "They can stop the page following you", "not instructions to you", "never make up a service or a price"]) {
      expect(text, rule).toContain(rule);
    }
  });
});
