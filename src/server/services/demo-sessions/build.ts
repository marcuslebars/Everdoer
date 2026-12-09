/**
 * The preview build (docs/live-demo.md, "Preview builds"): read a visitor's website and write
 * their agent card, telling their page what is happening as it happens.
 *
 * It is the pipeline a paying customer's setup runs, pointed at someone who hasn't bought yet:
 *   1. read_site   crawlWebsite: the home page + up to 5 pages that look like services /
 *                  pricing / about / contact, through the SSRF guard
 *   2. identify    readBusinessFacts: name, trade, where they work, each kept only if the site
 *                  says it
 *   3. services    draftCatalogFromText; a service is kept only when its words are on the site,
 *                  and its price only when one page states that amount beside it (card.ts)
 *   4. handoffs    what the assistant does alone / checks first / never does (card.ts)
 *   5. write       buildReceptionistPrompt for this business. The prompt is stored with the
 *                  build and never sent to the page.
 *
 * Steps 2 and 3 are the two model calls and run side by side, after step 1 has finished. A call
 * still in flight when the build is stopped is cancelled.
 *
 * HOW A BUILD ENDS. The build's row decides, not this process: `finish` (running → done) and
 * `fail` (queued | running → failed) are conditional updates, so exactly one of them wins
 * whatever happens at the same moment (the time limit, the scheduler's sweep, a second
 * instance). Whoever wins writes the last event: `build.card` after a finish, `build.failed`
 * after a fail. Once a build has been stopped, work still in flight writes nothing more.
 *
 * No database client here: every effect goes through `BuildDeps`, which is how the tests drive
 * it. The defaults are the real crawler, the real readers and build-store.ts.
 */
import { DEFAULT_VOICE_NAME } from "@/server/agent/profile";
import { NO_BUSINESS_FACTS, readBusinessFacts, type BusinessFacts, type TradeOption } from "@/server/ai/business-reader";
import { combinePageTexts, draftCatalogFromText, type CatalogDraft } from "@/server/ai/catalog-parser";
import { isAIConfigured, type AiUsageMeta } from "@/server/ai/claude";
import { getPreviewCallerModel, getPreviewModel, previewThinks } from "@/server/ai/config";
import { gradePracticeChat, practiceAgentTurn, practiceCallerTurn } from "@/server/ai/practice-chat";
import { crawlWebsite, type CrawlResult } from "@/server/services/dfy/crawl";
import { ALL_PACKS } from "@/server/services/packs";
import { recordAiUsageSafe } from "@/server/services/usage";

import { buildSuperseded, claimBuild, failBuild, finishBuild, INTERRUPTED_REASON, storeBuildTests, type BuildOutcome } from "./build-store";
import { buildAgentCard, businessRecord, cardPrompt, cardSummary, clip, pagePath, rulesRecords, servicesRecord, siteKeyOf, type AgentCard } from "./card";
import { DEMO_BUILD_TIMEOUT_MS, DEMO_BUILDS_PER_INSTANCE, practiceChatsEnabled } from "./config";
import { DEMO_BUILD_STEPS, type DemoBuildStep, type DemoProducerEvent } from "./events";
import { practiceCount, runPracticeChats, type PracticeHooks, type PracticeOutcome } from "./practice";
import { appendDemoEvent } from "./store";

// ── What a visitor is told when a build stops ────────────────────────────────

export type BuildFailureCode = "unreachable" | "not_a_page" | "too_little" | "unavailable" | "error" | "timeout" | "interrupted";

export const BUILD_FAILURE_REASONS: Record<BuildFailureCode, string> = {
  unreachable: `We couldn't open that website. Check the address, or ask ${DEFAULT_VOICE_NAME} to call you instead.`,
  not_a_page: "That address isn't a web page we can read. Try your home page.",
  too_little: `There wasn't enough text on that site to work from. Ask ${DEFAULT_VOICE_NAME} to call you instead.`,
  unavailable: `The preview isn't available right now. Ask ${DEFAULT_VOICE_NAME} to call you instead.`,
  error: "We read your site but couldn't finish the preview. Try again in a minute.",
  timeout: `That took too long. Try again, or ask ${DEFAULT_VOICE_NAME} to call you.`,
  interrupted: INTERRUPTED_REASON,
};

/** The least text a site must have for a card to mean anything (a page that is all JavaScript has none). */
export const MIN_SITE_TEXT_CHARS = 200;
/** How much of the site the "who is this business" call reads (the home page says it; the rest is for the catalog). */
const IDENTIFY_MAX_BYTES = 16_000;
/** Per page. Six slow pages must still leave the model calls room inside DEMO_BUILD_TIMEOUT_MS. */
const PAGE_TIMEOUT_MS = 8_000;

export const STEP_LABELS: Record<DemoBuildStep, string> = {
  read_site: "Reading your website",
  identify: "Working out who you are",
  services: "Finding your services and prices",
  handoffs: `Setting what ${DEFAULT_VOICE_NAME} handles and what she asks you`,
  write: "Writing your receptionist",
};

function plural(count: number, one: string, many: string = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** What each finished step says it found. PURE. */
export function stepDetail(step: DemoBuildStep, card: AgentCard): string {
  const priced = card.services.filter((service) => service.price !== null).length;
  switch (step) {
    case "read_site":
      return `${plural(card.pages.length, "page")} read`;
    case "identify":
      return clip([card.name, card.trade.words ?? card.trade.label, card.area].filter(Boolean).join(" · "), 140);
    case "services":
      if (card.services.length === 0) return "No services listed on your site";
      return priced > 0 ? `${plural(card.services.length, "service")}, ${priced} with a price on your site` : `${plural(card.services.length, "service")}, none with a price on your site`;
    case "handoffs":
      return `${card.does.length} on her own, ${card.asks.length} she checks with you first`;
    case "write":
      return clip(`Answers as ${card.name}`, 140);
  }
}

/** Which failure a crawl error is. PURE. */
export function crawlFailureCode(err: unknown): BuildFailureCode {
  const message = err instanceof Error ? err.message : String(err);
  return /isn't a web page/i.test(message) ? "not_a_page" : "unreachable";
}

// ── This instance's running builds ───────────────────────────────────────────

declare global {
  var __everdoerDemoBuilds: { running: number } | undefined;
}

const instance = (globalThis.__everdoerDemoBuilds ??= { running: 0 });

/** Take one of this instance's build slots; null when they are all in use. The result gives it back (once). */
export function takeBuildSlot(limit: number = DEMO_BUILDS_PER_INSTANCE): (() => void) | null {
  if (instance.running >= limit) return null;
  instance.running += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    instance.running -= 1;
  };
}

export function runningBuilds(): number {
  return instance.running;
}

/** Tests only. */
export function resetBuildSlotsForTests(): void {
  instance.running = 0;
}

// ── The runner ───────────────────────────────────────────────────────────────

export interface BuildJob {
  buildId: string;
  /** The session the build belongs to, and the company its model usage is recorded against. */
  session: { id: string; organizationId: string; companyId: string };
  /** The address to read (already normalised and checked by the route). */
  website: string;
  /** A card built for the same website a few minutes ago: shown again instead of reading the site, with its practice chats if it had any. */
  reuse?: { card: AgentCard; tests?: PracticeOutcome | null };
}

export type BuildEmit = (event: DemoProducerEvent) => Promise<void>;

/** Thrown by `emit` when the session can take no more events (ended, out of time, full): nobody is watching. */
export class SessionClosedError extends Error {
  constructor() {
    super("the demo session is closed");
    this.name = "SessionClosedError";
  }
}

export interface BuildDeps {
  crawl: (url: string, onPage: (page: { url: string; ok: boolean }) => void) => Promise<CrawlResult>;
  /** The two model calls. Null when no model is configured. `signal` is aborted when the build is stopped. */
  readBusiness: ((text: string, pageText: string, signal: AbortSignal) => Promise<{ facts: BusinessFacts; usage: AiUsageMeta | null }>) | null;
  draftCatalog: ((text: string, signal: AbortSignal) => Promise<{ drafts: CatalogDraft[]; usage: AiUsageMeta | null }>) | null;
  emit: BuildEmit;
  claim: () => Promise<boolean>;
  finish: (outcome: BuildOutcome) => Promise<boolean>;
  fail: (input: { failure: string; error?: string | null; inputTokens?: number; outputTokens?: number }) => Promise<boolean>;
  recordUsage: (usage: AiUsageMeta) => Promise<void>;
  /**
   * The practice chats run after the card (practice.ts). Null when they aren't switched on or no
   * model is configured: then a build ends at its card, as it always did.
   */
  practice: ((card: AgentCard, prompt: string, hooks: PracticeHooks & { onUsage: (usage: AiUsageMeta) => Promise<void> }) => Promise<PracticeOutcome>) | null;
  storeTests: (tests: PracticeOutcome) => Promise<void>;
  /** Has the session started another build since this one? Then this build's practice chats stop writing to its page. */
  superseded: () => Promise<boolean>;
  timeoutMs: number;
  /** Wait before the one retry of a build's last event. */
  retryMs: number;
  /** After the time limit, how long to wait for a finish that was already under way (the database may be hanging). */
  settleMs: number;
  now: () => number;
}

export type BuildResult = { status: "done"; card: AgentCard; reused: boolean; tests?: PracticeOutcome | null } | { status: "failed"; code: string } | { status: "skipped" };

const TRADES: TradeOption[] = ALL_PACKS.map((pack) => ({ id: pack.id, name: pack.name }));

/** Append to the build's session. A closed session throws SessionClosedError; any other refusal is an error. */
export function sessionEmitter(sessionId: string): BuildEmit {
  return async (event) => {
    const result = await appendDemoEvent(sessionId, event.type, event.payload);
    if (result.ok === false) {
      if (result.reason === "closed") throw new SessionClosedError();
      throw new Error(`event ${event.type} refused (${result.reason}${result.detail ? `: ${result.detail}` : ""})`);
    }
  };
}

function defaultDeps(job: BuildJob): BuildDeps {
  const model = getPreviewModel();
  const thinking = previewThinks() ? "adaptive" : "off";
  const configured = isAIConfigured();
  const nowIso = (): string => new Date().toISOString();
  return {
    crawl: (url, onPage) => crawlWebsite(url, null, { onPage, timeoutMs: PAGE_TIMEOUT_MS }),
    readBusiness: configured ? (text, pageText, signal) => readBusinessFacts(text, pageText, TRADES, { model, signal }) : null,
    draftCatalog: configured ? (text, signal) => draftCatalogFromText(text, { model, thinking, signal }) : null,
    emit: sessionEmitter(job.session.id),
    claim: () => claimBuild(job.buildId, nowIso()),
    finish: (outcome) => finishBuild(job.buildId, outcome, nowIso()),
    fail: (input) => failBuild(job.buildId, input, nowIso()),
    recordUsage: (usage) =>
      recordAiUsageSafe({
        organizationId: job.session.organizationId,
        companyId: job.session.companyId,
        model: usage.model,
        responseId: usage.responseId,
        usage: usage.usage,
      }),
    practice:
      configured && practiceChatsEnabled()
        ? (card, prompt, hooks) =>
            runPracticeChats(
              card,
              prompt,
              {
                agent: (input) => practiceAgentTurn({ model, ...input }),
                caller: (input) => practiceCallerTurn({ model: getPreviewCallerModel(), ...input }),
                grade: (input) => gradePracticeChat({ model, ...input }),
              },
              hooks,
            )
        : null,
    storeTests: async (tests) => {
      await storeBuildTests(job.buildId, tests);
    },
    superseded: () => buildSuperseded(job.session, job.buildId),
    timeoutMs: DEMO_BUILD_TIMEOUT_MS,
    retryMs: 300,
    settleMs: 10_000,
    now: Date.now,
  };
}

class BuildFailure extends Error {
  constructor(
    readonly code: BuildFailureCode,
    detail: string,
  ) {
    super(detail);
    this.name = "BuildFailure";
  }
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Run one queued build to its end. Never throws: every outcome is written to the build's row
 * and (unless the session is gone) to the page. Returns what happened, for the job and the tests.
 */
export async function runPreviewBuild(job: BuildJob, overrides: Partial<BuildDeps> = {}): Promise<BuildResult> {
  const deps: BuildDeps = { ...defaultDeps(job), ...overrides };
  const startedMs = deps.now();
  const site = siteKeyOf(job.website);
  const reused = Boolean(job.reuse);

  try {
    if (!(await deps.claim())) return { status: "skipped" };
  } catch (err) {
    console.error("[demo-builds] claim failed:", message(err));
    return { status: "skipped" };
  }

  // phase: `open` = this run may write to the page; `stopped` = it was failed (here, or by the
  // sweep) and writes nothing more; `done` = its row says done and only its last two events
  // remain. `finishing` is true from the moment the row is asked to become done (see the time
  // limit below). An object, so the closures below and the code after them share one value.
  const state: { phase: "open" | "stopped" | "done"; finishing: boolean; card: AgentCard | null; planned: number; tests: PracticeOutcome | null } = { phase: "open", finishing: false, card: null, planned: 0, tests: null };
  const running = new Set<DemoBuildStep>();
  // Aborted when the build is stopped, so a model call still in flight is cancelled, not paid for and thrown away.
  const cancel = new AbortController();
  const tokens = { input: 0, output: 0 };

  const say: BuildEmit = async (event) => {
    if (state.phase === "open") await deps.emit(event);
  };
  /** A build's last events: written directly, and tried twice (a page left waiting is the worst outcome). */
  const last: BuildEmit = async (event) => {
    try {
      await deps.emit(event);
    } catch (err) {
      if (err instanceof SessionClosedError) throw err;
      await new Promise((resolve) => setTimeout(resolve, deps.retryMs));
      await deps.emit(event);
    }
  };
  const begin = async (step: DemoBuildStep): Promise<void> => {
    running.add(step);
    await say({ type: "build.step", payload: { step, state: "running", label: STEP_LABELS[step] } });
  };
  const done = async (step: DemoBuildStep, card: AgentCard): Promise<void> => {
    await say({ type: "build.step", payload: { step, state: "done", label: STEP_LABELS[step], detail: stepDetail(step, card) } });
    running.delete(step);
  };
  const used = async (usage: AiUsageMeta | null): Promise<void> => {
    if (!usage) return;
    tokens.input += usage.usage.inputTokens + usage.usage.cacheReadTokens + usage.usage.cacheWriteTokens;
    tokens.output += usage.usage.outputTokens;
    // Money was spent whether or not the build is still wanted: always recorded.
    try {
      await deps.recordUsage(usage);
    } catch (err) {
      console.error("[demo-builds] could not record usage:", message(err));
    }
  };

  /** Steps 1 to 4, and the start of 5. */
  const build = async (): Promise<AgentCard> => {
    if (!deps.draftCatalog) throw new BuildFailure("unavailable", "no model configured");
    const draftCatalog = deps.draftCatalog;

    await say({ type: "build.started", payload: { site: clip(site, 120) } });

    // 1) Their website. The crawler reports each page between fetches; the events keep that order.
    await begin("read_site");
    const sources: { chain: Promise<void>; failed: boolean; error: unknown } = { chain: Promise.resolve(), failed: false, error: null };
    let crawl: CrawlResult;
    try {
      crawl = await deps.crawl(job.website, (page) => {
        sources.chain = sources.chain
          .then(() => say({ type: "build.source", payload: { kind: "page", label: pagePath(page.url), state: page.ok ? "read" : "skipped" } }))
          .catch((err: unknown) => {
            if (!sources.failed) {
              sources.failed = true;
              sources.error = err;
            }
          });
      });
    } catch (err) {
      await sources.chain;
      throw new BuildFailure(crawlFailureCode(err), message(err));
    }
    await sources.chain;
    if (sources.failed) throw sources.error;

    const pageText = crawl.pages.map((page) => page.text).join("\n");
    if (pageText.trim().length < MIN_SITE_TEXT_CHARS) throw new BuildFailure("too_little", `only ${pageText.trim().length} characters of text`);
    const found = (business: BusinessFacts, drafts: CatalogDraft[]): AgentCard => buildAgentCard({ homepageUrl: crawl.homepageUrl, crawl, business, drafts });
    await done("read_site", found(NO_BUSINESS_FACTS, []));

    // 2 + 3) The two model calls, side by side. Both are announced first: if the session can't
    // hear about them (it closed), neither is made. Nor is either if the build was stopped
    // while the site was being read.
    await begin("identify");
    await begin("services");
    cancel.signal.throwIfAborted();
    const businessCall: Promise<{ facts: BusinessFacts; usage: AiUsageMeta | null }> = deps.readBusiness
      ? deps.readBusiness(combinePageTexts(crawl.pages, IDENTIFY_MAX_BYTES), pageText, cancel.signal).catch((err: unknown) => {
          // No name is not a failed build: the card is headed by the site's address instead.
          console.warn("[demo-builds] business facts unavailable:", message(err));
          return { facts: NO_BUSINESS_FACTS, usage: null };
        })
      : Promise.resolve({ facts: NO_BUSINESS_FACTS, usage: null });
    const catalogCall = draftCatalog(combinePageTexts(crawl.pages), cancel.signal);
    catalogCall.catch(() => undefined); // awaited below; this only marks a rejection as seen

    const business = await businessCall;
    await used(business.usage);
    const identified = found(business.facts, []);
    for (const payload of businessRecord(identified)) await say({ type: "build.record", payload });
    await done("identify", identified);

    let catalog: { drafts: CatalogDraft[]; usage: AiUsageMeta | null };
    try {
      catalog = await catalogCall;
    } catch (err) {
      throw new BuildFailure("error", message(err));
    }
    await used(catalog.usage);
    const card = found(business.facts, catalog.drafts);
    for (const payload of servicesRecord(card)) await say({ type: "build.record", payload });
    await done("services", card);

    // 4) What she does alone, checks first, never does.
    await begin("handoffs");
    for (const payload of rulesRecords(card)) await say({ type: "build.record", payload });
    await done("handoffs", card);

    // 5) The receptionist itself (written in `conclude`).
    await begin("write");
    return card;
  };

  /** A recent card for the same website, shown again: the same rows, nothing read. */
  const replay = async (card: AgentCard): Promise<AgentCard> => {
    await say({ type: "build.started", payload: { site: clip(card.site, 120) } });
    for (const path of card.pages) await say({ type: "build.source", payload: { kind: "page", label: clip(path, 120) || "/", state: "read" } });
    await done("read_site", card);
    for (const payload of businessRecord(card)) await say({ type: "build.record", payload });
    await done("identify", card);
    for (const payload of servicesRecord(card)) await say({ type: "build.record", payload });
    await done("services", card);
    for (const payload of rulesRecords(card)) await say({ type: "build.record", payload });
    await done("handoffs", card);
    return card;
  };

  /** Store the card and its prompt; if the row took them, tell the page it's finished. */
  const conclude = async (card: AgentCard): Promise<void> => {
    if (state.phase !== "open") return;
    const prompt = cardPrompt(card); // stored with the build; never sent
    state.finishing = true;
    const finished = await deps.finish({ card, prompt, inputTokens: tokens.input, outputTokens: tokens.output });
    if (!finished) {
      state.phase = "stopped"; // failed elsewhere (the time limit, the sweep): that path told the page
      cancel.abort();
      return;
    }
    state.phase = "done";
    state.card = card;
    // How many practice chats follow the card: a repeat shows the ones it was stored with.
    state.planned = !deps.practice ? 0 : job.reuse ? (job.reuse.tests?.items.length ?? 0) : practiceCount(card);
    await last({ type: "build.step", payload: { step: "write", state: "done", label: STEP_LABELS.write, detail: stepDetail("write", card) } });
    await last({ type: "build.card", payload: cardSummary(card, reused, state.planned) });
  };

  /**
   * After the card: the practice chats, one `build.test` as each is marked, then `build.tests`.
   * The build is already done and stays done whatever happens here; this never throws. If the
   * card said chats would follow, the page always gets the closing `build.tests` (unless the
   * session has closed), so it is never left waiting.
   */
  const practise = async (card: AgentCard): Promise<void> => {
    if (!deps.practice || state.planned === 0) return;
    // The build is done, so its session may start another while these run. Once it has, the page
    // is showing that one: nothing more of this build's is written to it, and the chats stop.
    let stale = false;
    const current = async (): Promise<boolean> => {
      if (stale) return false;
      try {
        stale = await deps.superseded();
      } catch (err) {
        console.error("[demo-builds] could not check for a newer build:", message(err));
      }
      if (stale) cancel.abort();
      return !stale;
    };
    const told = async (item: { name: string; result: "passed" | "missed"; note: string }, n: number, of: number): Promise<void> => {
      if (!(await current())) throw new SessionClosedError();
      await deps.emit({ type: "build.test", payload: { n, of, name: clip(item.name, 120), result: item.result, note: clip(item.note, 160) } });
    };
    let outcome: PracticeOutcome | null = null;
    try {
      if (job.reuse?.tests) {
        outcome = job.reuse.tests;
        for (const [index, item] of outcome.items.entries()) await told(item, index + 1, outcome.items.length);
      } else {
        outcome = await deps.practice(card, cardPrompt(card), { onItem: told, signal: cancel.signal, onUsage: used });
        // Cut short by a newer build: what was marked isn't the whole result, so it isn't kept or shown.
        if (!(await current())) return;
        try {
          await deps.storeTests(outcome);
        } catch (err) {
          console.error("[demo-builds] could not store the practice chats:", message(err));
        }
        console.log(`[demo-builds] practice site=${site} passed=${outcome.passed} of=${outcome.of} skipped=${outcome.skipped} in=${outcome.inputTokens} out=${outcome.outputTokens} ms=${outcome.ms}`);
      }
    } catch (err) {
      if (err instanceof SessionClosedError) return;
      console.error("[demo-builds] practice chats failed:", message(err));
    }
    if (!(await current())) return;
    state.tests = outcome;
    try {
      const questions = (outcome?.questions ?? []).map((question) => clip(question, 200)).filter(Boolean);
      await last({ type: "build.tests", payload: { passed: outcome?.passed ?? 0, of: outcome?.of ?? 0, ...(questions.length ? { questions } : {}) } });
    } catch (err) {
      if (!(err instanceof SessionClosedError)) console.error("[demo-builds] could not tell the page the practice chats are over:", message(err));
    }
  };

  const work = async (): Promise<void> => conclude(job.reuse ? await replay(job.reuse.card) : await build());

  const ended = (result: BuildResult): BuildResult => {
    const ms = deps.now() - startedMs;
    if (result.status === "done") {
      const priced = result.card.services.filter((service) => service.price !== null).length;
      console.log(
        `[demo-builds] done site=${site} reused=${result.reused} pages=${result.card.pages.length} services=${result.card.services.length} priced=${priced} in=${tokens.input} out=${tokens.output} ms=${ms}`,
      );
    } else if (result.status === "failed") {
      console.warn(`[demo-builds] failed code=${result.code} site=${site} in=${tokens.input} out=${tokens.output} ms=${ms}`);
    }
    return result;
  };

  /** Fail the build's row; if this call is the one that failed it, tell the page. */
  const stop = async (code: BuildFailureCode | "session_closed", detail: string): Promise<boolean> => {
    const failedSteps = DEMO_BUILD_STEPS.filter((step) => running.has(step));
    state.phase = "stopped";
    cancel.abort();
    let marked = false;
    try {
      marked = await deps.fail({ failure: code, error: detail, inputTokens: tokens.input, outputTokens: tokens.output });
    } catch (err) {
      console.error("[demo-builds] could not mark the build failed:", message(err));
    }
    if (marked && code !== "session_closed") {
      try {
        for (const step of failedSteps) {
          // Marking the step is a nicety; `build.failed` below is what the page must get.
          await deps.emit({ type: "build.step", payload: { step, state: "failed", label: STEP_LABELS[step] } }).catch((err: unknown) => {
            if (err instanceof SessionClosedError) throw err;
          });
        }
        await last({ type: "build.failed", payload: { code, reason: BUILD_FAILURE_REASONS[code] } });
      } catch (err) {
        if (!(err instanceof SessionClosedError)) console.error("[demo-builds] could not tell the page:", message(err));
      }
    }
    return marked;
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  const working = work();
  working.catch(() => undefined); // handled below, or abandoned after the time limit
  /** Wait for the work to settle, but not for ever: a hanging database must not hold this run (and its slot) open. */
  const settled = async (): Promise<void> => {
    let wait: ReturnType<typeof setTimeout> | null = null;
    await Promise.race([
      working.catch(() => undefined),
      new Promise<void>((resolve) => {
        wait = setTimeout(resolve, deps.settleMs);
      }),
    ]);
    if (wait) clearTimeout(wait);
  };
  try {
    const outcome = await Promise.race([
      working.then(() => "worked" as const),
      new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), deps.timeoutMs);
      }),
    ]);

    if (outcome === "timeout" && state.phase !== "done") {
      const wasFinishing = state.finishing;
      if (await stop("timeout", `no result after ${deps.timeoutMs} ms`)) return ended({ status: "failed", code: "timeout" });
      // The row was already closed. By our own `finish`, if that was under way when the limit
      // struck: then the build is done, and its last events are being written.
      if (wasFinishing) await settled();
    } else if (outcome === "timeout") {
      await settled();
    }

    if (state.card) {
      const card = state.card;
      ended({ status: "done", card, reused });
      await practise(card);
      return { status: "done", card, reused, ...(state.tests ? { tests: state.tests } : {}) };
    }
    return ended({ status: "failed", code: "interrupted" }); // failed elsewhere (the sweep)
  } catch (err) {
    if (state.card) {
      // The row says done; only a last event couldn't be written.
      if (!(err instanceof SessionClosedError)) console.error("[demo-builds] build is done but its last event failed:", message(err));
      return ended({ status: "done", card: state.card, reused });
    }
    if (err instanceof SessionClosedError) {
      await stop("session_closed", "the session closed during the build");
      return ended({ status: "failed", code: "session_closed" });
    }
    const code: BuildFailureCode = err instanceof BuildFailure ? err.code : "error";
    if (!(err instanceof BuildFailure)) console.error("[demo-builds] build failed:", message(err));
    const marked = await stop(code, message(err));
    return ended({ status: "failed", code: marked ? code : "interrupted" });
  } finally {
    if (timer) clearTimeout(timer);
  }
}
