/**
 * The live-demo event catalogue (docs/live-demo.md): every kind of event a demo session can
 * carry, with the exact shape of its payload, and how an event is written on the wire.
 *
 * ONE RULE: everything in a session's event log is shown to the visitor. The stream is a plain
 * pipe: it forwards what is stored. So an event never carries anything the visitor shouldn't see:
 * no internal ids, no prompts, no other business's data, no secrets.
 *
 * Adding a kind of event = one entry in DEMO_EVENT_SCHEMAS (a strict object: unknown keys are
 * refused, so nothing rides along by accident). Everything here is PURE and unit-tested.
 */
import { z } from "zod";

/** A short label: a page section ("pricing"), a source page ("home"). Never free text. */
export const DEMO_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
/** Why a session ended ("call_ended", "expired"). */
export const DEMO_REASON_RE = /^[a-z][a-z0-9_]{0,39}$/;

const slug = z.string().regex(DEMO_SLUG_RE);
/** A short line of plain text (shown as text, never as HTML). */
const line = (max: number) => z.string().trim().min(1).max(max);

/** What a call can be doing, as the page shows it. */
export const DEMO_CALL_STATES = ["ringing", "connected", "ended", "not_placed"] as const;
export type DemoCallState = (typeof DEMO_CALL_STATES)[number];

/** The steps of a preview build, in the order the page lists them. */
export const DEMO_BUILD_STEPS = ["read_site", "identify", "services", "handoffs", "write"] as const;
export type DemoBuildStep = (typeof DEMO_BUILD_STEPS)[number];

/** The parts of the agent card a build fills in. */
export const DEMO_BUILD_SECTIONS = ["business", "services", "does", "asks", "never", "questions"] as const;
export type DemoBuildSection = (typeof DEMO_BUILD_SECTIONS)[number];

/** The most practice chats one build runs and reports (practice.ts). */
export const DEMO_PRACTICE_MAX = 10;

/** Rows per `build.record` event: a long service list is sent in several (see `part`). */
export const DEMO_RECORD_MAX_ITEMS = 8;
/**
 * The most events one list is sent in. Forty services of the heaviest rows a site could
 * produce (four-byte text at every limit) still fit two to an event, so twenty holds any card.
 */
export const DEMO_RECORD_MAX_PARTS = 20;

export const DEMO_EVENT_SCHEMAS = {
  /** Written by open_demo_session as event 1: the stream always has something to send. */
  "session.started": z.object({}).strict(),
  /** Written by end_demo_session, or sent (never stored) when a session runs out of time. Last event. */
  "session.ended": z.object({ reason: z.string().regex(DEMO_REASON_RE) }).strict(),
  /**
   * Bring a section of the page into view: the page scrolls to it and outlines its heading.
   * `section` is the page's own name for the section (the page ignores names it doesn't know);
   * `label` is the few words shown beside it ("Plans and prices").
   */
  "screen.show": z.object({ section: slug, label: z.string().trim().min(1).max(80).optional() }).strict(),
  /**
   * Where the call this session asked for has got to. `ringing`: it is being dialled.
   * `connected`: they picked up. `ended`: it is over. `not_placed`: it was not dialled now, and
   * `reason` is a sentence written for the visitor that says why and what happens next.
   */
  "call.state": z.object({ state: z.enum(DEMO_CALL_STATES), reason: line(200).optional() }).strict(),

  // ── A preview build (docs/live-demo.md, "Preview builds"), in the order they are written ──
  /** A build began. `site` is the host being read ("northshoresnow.ca"). */
  "build.started": z.object({ site: line(120) }).strict(),
  /** A step began, finished or failed. `label` is what the page shows; `detail` what it found. */
  "build.step": z
    .object({ step: z.enum(DEMO_BUILD_STEPS), state: z.enum(["running", "done", "failed"]), label: line(80), detail: line(140).optional() })
    .strict(),
  /** One page of their site: its path ("/pricing"), read or skipped. */
  "build.source": z.object({ kind: z.enum(["page"]), label: line(120), state: z.enum(["read", "skipped"]) }).strict(),
  /**
   * Rows for one part of the card. `label` is the row ("Spring cleanup"), `value` what goes
   * beside it ("$250"), `note` the small print ("from your /services page"). A long list
   * arrives as several events: `part` 1 of `parts`.
   */
  "build.record": z
    .object({
      section: z.enum(DEMO_BUILD_SECTIONS),
      part: z.number().int().min(1).max(DEMO_RECORD_MAX_PARTS).optional(),
      parts: z.number().int().min(1).max(DEMO_RECORD_MAX_PARTS).optional(),
      items: z
        .array(z.object({ label: line(140), value: line(120).optional(), note: line(140).optional() }).strict())
        .min(1)
        .max(DEMO_RECORD_MAX_ITEMS),
    })
    .strict(),
  /** The build is finished: the card's headline facts. The rows arrived as build.record events. */
  "build.card": z
    .object({
      name: line(120),
      site: line(120),
      trade: line(60).optional(),
      services: z.number().int().min(0).max(40),
      priced: z.number().int().min(0).max(40),
      pages: z.number().int().min(0).max(20),
      greeting: line(300),
      /** True when a build of the same website from the last few minutes was shown again. */
      reused: z.boolean().optional(),
      /** How many practice chats follow (build.test events, then build.tests). Absent = none. */
      practice: z.number().int().min(1).max(DEMO_PRACTICE_MAX).optional(),
    })
    .strict(),
  /**
   * One practice chat was run against the receptionist and marked (after build.card). `n` of
   * `of` planned; they arrive as they finish, so not in order. `name` is the chat ("Asks what
   * Spring cleanup costs") and `note` its one-line result, both in our words.
   */
  "build.test": z
    .object({
      n: z.number().int().min(1).max(DEMO_PRACTICE_MAX),
      of: z.number().int().min(1).max(DEMO_PRACTICE_MAX),
      name: line(120),
      result: z.enum(["passed", "missed"]),
      note: line(160),
    })
    .strict(),
  /**
   * The practice chats are over: `passed` of the `of` that ran (a chat that couldn't be run is
   * left out, so `of` can be less than was planned, or 0). `questions` are the misses turned
   * into things for the owner to confirm.
   */
  "build.tests": z
    .object({
      passed: z.number().int().min(0).max(DEMO_PRACTICE_MAX),
      of: z.number().int().min(0).max(DEMO_PRACTICE_MAX),
      questions: z.array(line(200)).max(6).optional(),
    })
    .strict(),
  /** The build stopped. `reason` is a sentence for the visitor; `code` is for the page's logic. */
  "build.failed": z.object({ code: z.string().regex(DEMO_REASON_RE), reason: line(200) }).strict(),
} as const;

export type DemoEventType = keyof typeof DEMO_EVENT_SCHEMAS;
export type DemoEventPayload<T extends DemoEventType> = z.infer<(typeof DEMO_EVENT_SCHEMAS)[T]>;

export const DEMO_EVENT_TYPES = Object.keys(DEMO_EVENT_SCHEMAS) as DemoEventType[];

/**
 * The kinds a producer may append. The two session.* kinds are written only by the database
 * functions that open and end a session (in the same transaction as the status change).
 */
export const DEMO_PRODUCER_EVENT_TYPES = DEMO_EVENT_TYPES.filter((t) => !t.startsWith("session.")) as Array<Exclude<DemoEventType, `session.${string}`>>;
export type DemoProducerEventType = (typeof DEMO_PRODUCER_EVENT_TYPES)[number];

/** A producer's event, checked: its kind and its payload exactly as the catalogue shapes it. */
export type DemoProducerEvent = { [T in DemoProducerEventType]: { type: T; payload: DemoEventPayload<T> } }[DemoProducerEventType];

/** Stored payloads are small on purpose (the database refuses more than 4,000 bytes). */
export const DEMO_EVENT_MAX_PAYLOAD_BYTES = 3_500;

export function isDemoEventType(value: unknown): value is DemoEventType {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(DEMO_EVENT_SCHEMAS, value);
}

export function isDemoProducerEventType(value: unknown): value is DemoProducerEventType {
  return isDemoEventType(value) && (DEMO_PRODUCER_EVENT_TYPES as string[]).includes(value);
}

export type ParsedDemoEvent =
  | { ok: true; type: DemoProducerEventType; payload: Record<string, unknown> }
  | { ok: false; reason: "unknown_type" | "invalid_payload" | "too_large"; detail?: string };

/**
 * Check an event a producer wants to append against the catalogue. Returns the payload as the
 * schema parsed it (trimmed, unknown keys refused), or why it was refused. PURE.
 */
export function parseDemoEventInput(type: unknown, payload: unknown): ParsedDemoEvent {
  if (!isDemoProducerEventType(type)) return { ok: false, reason: "unknown_type" };
  const parsed = DEMO_EVENT_SCHEMAS[type].safeParse(payload ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, reason: "invalid_payload", detail: issue ? `${issue.path.join(".") || "payload"}: ${issue.message}` : undefined };
  }
  const clean = parsed.data as Record<string, unknown>;
  if (new TextEncoder().encode(JSON.stringify(clean)).length > DEMO_EVENT_MAX_PAYLOAD_BYTES) return { ok: false, reason: "too_large" };
  return { ok: true, type, payload: clean };
}

/**
 * An operator's event fields as typed on a command line (job:demo-session):
 * `section=pricing label="Plans and prices"` → { section, label }, or one JSON object.
 * Null when it is neither. The result still goes through parseDemoEventInput. PURE.
 */
export function parseEventFields(args: string[]): Record<string, unknown> | null {
  if (args.length === 0) return {};
  if (args.length === 1 && args[0].trim().startsWith("{")) {
    try {
      const value: unknown = JSON.parse(args[0]);
      return value && typeof value === "object" && !Array.isArray(value) ? { ...value } : null;
    } catch {
      return null;
    }
  }
  const out: Record<string, unknown> = {};
  for (const arg of args) {
    const at = arg.indexOf("=");
    if (at <= 0) return null;
    out[arg.slice(0, at)] = arg.slice(at + 1);
  }
  return out;
}

// ── The wire format (Server-Sent Events) ─────────────────────────────────────

/** One event as the browser receives it. `seq` is null only for an event that was never stored. */
export interface DemoStreamEvent {
  seq: number | null;
  type: string;
  /** When it was written (ISO). */
  at: string;
  data: Record<string, unknown>;
}

/**
 * One SSE message: `id` (the event's number: what a reconnecting browser sends back as
 * Last-Event-ID), `event` (its kind) and one `data` line of JSON. JSON.stringify never emits a
 * raw line break, so one line is always enough. An event that was never stored has no `id`, so
 * it can't move the browser's place in the log. PURE.
 */
export function encodeSseEvent(event: DemoStreamEvent): string {
  const lines: string[] = [];
  if (event.seq !== null) lines.push(`id: ${event.seq}`);
  lines.push(`event: ${event.type}`);
  lines.push(`data: ${JSON.stringify({ seq: event.seq, type: event.type, at: event.at, data: event.data })}`);
  return `${lines.join("\n")}\n\n`;
}

/** A comment line: keeps proxies from closing a quiet connection; browsers ignore it. */
export const SSE_PING = ": ping\n\n";

/** Tells the browser how long to wait before reconnecting after the connection closes. */
export function sseRetry(ms: number): string {
  return `retry: ${Math.max(0, Math.round(ms))}\n\n`;
}

/**
 * Where a reconnecting browser left off: the Last-Event-ID header (or ?after=), a whole number
 * of at most 9 digits. Anything else means "from the start" (0). PURE.
 */
export function parseAfterSeq(value: string | null | undefined): number {
  const text = value?.trim() ?? "";
  if (!/^\d{1,9}$/.test(text)) return 0;
  return Number(text);
}
