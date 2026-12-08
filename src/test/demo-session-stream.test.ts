// @vitest-environment node
/**
 * The live demo stream (docs/live-demo.md): replay, follow, and every way it stops. The source
 * of events, the clock and the timer are all the test's, so nothing here sleeps for real.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { DemoStreamTimings } from "@/server/services/demo-sessions/config";
import type { DemoStreamEvent } from "@/server/services/demo-sessions/events";
import { createDemoEventStream, type DemoStreamClose } from "@/server/services/demo-sessions/stream";

const T0 = Date.parse("2026-12-10T15:00:00.000Z");
const TIMINGS: DemoStreamTimings = {
  maxMs: 300_000,
  pingMs: 15_000,
  pollFastMs: 400,
  pollIdleMs: 1_500,
  fastWindowMs: 20_000,
  retryMs: 3_000,
  batch: 100,
  maxFailures: 3,
  failureBackoffMs: 2_000,
  unreadMs: 10_000,
  readTimeoutMs: 10_000,
};

function event(seq: number, type = "screen.show", data: Record<string, unknown> = { section: `s${seq}` }): DemoStreamEvent {
  return { seq, type, at: new Date(T0 + seq).toISOString(), data };
}

interface Harness {
  log: DemoStreamEvent[];
  session: { status: "open" | "ended"; expiresAtMs: number } | null;
  /** Every listAfter call's cursor, in order. */
  reads: number[];
  stateReads: number;
  failNextReads: number;
  closed: DemoStreamClose[];
  unsubscribed: number;
  /** The ms asked for by each wait, in order. */
  waits: number[];
  now(): number;
  /** Resolves when the stream is waiting; returns the ms it asked for. */
  waiting(): Promise<number>;
  /** Let the current wait run its full time (the clock moves by that much). */
  elapse(): Promise<void>;
  /** As the store does after an append on this instance. */
  nudge(): void;
  abort(): void;
  /** Wait until the stream closes; returns everything sent. */
  drain(): Promise<string>;
  /** The browser stops reading (the response is cancelled). */
  cancel(): Promise<void>;
}

function open(options: { afterSeq?: number; log?: DemoStreamEvent[]; expiresInMs?: number; timings?: Partial<DemoStreamTimings>; failFirstReads?: number; listAfter?: (after: number, limit: number) => Promise<DemoStreamEvent[]> } = {}): Harness {
  let nowMs = T0;
  const controller = new AbortController();
  let wake: (() => void) | null = null;
  let pendingWait: { ms: number; finish: () => void } | null = null;
  let waitingResolvers: Array<(ms: number) => void> = [];
  let sent = "";
  const decoder = new TextDecoder();

  const h: Harness = {
    log: options.log ?? [],
    session: { status: "open", expiresAtMs: T0 + (options.expiresInMs ?? 3_600_000) },
    reads: [],
    stateReads: 0,
    // The stream starts reading the moment it is created, so failures of the first reads are set here.
    failNextReads: options.failFirstReads ?? 0,
    closed: [],
    unsubscribed: 0,
    waits: [],
    now: () => nowMs,
    waiting() {
      if (pendingWait) return Promise.resolve(pendingWait.ms);
      return new Promise<number>((resolve) => waitingResolvers.push(resolve));
    },
    async elapse() {
      await h.waiting();
      const current = pendingWait;
      if (!current) throw new Error("no wait to elapse");
      pendingWait = null;
      nowMs += current.ms;
      current.finish();
      await flush();
    },
    nudge() {
      wake?.();
    },
    abort() {
      controller.abort();
    },
    async drain() {
      await io.pumped;
      return sent;
    },
    async cancel() {
      await io.reader?.cancel();
    },
  };
  // Filled in once the stream exists (the stream's options need `h` first).
  const io: { reader: ReadableStreamDefaultReader<Uint8Array> | null; pumped: Promise<void> } = { reader: null, pumped: Promise.resolve() };

  const stream = createDemoEventStream({
    source: {
      listAfter:
        options.listAfter ??
        (async (after, limit) => {
          h.reads.push(after);
          if (h.failNextReads > 0) {
            h.failNextReads -= 1;
            throw new Error("database is having a moment");
          }
          return h.log.filter((e) => (e.seq ?? 0) > after).slice(0, limit);
        }),
      state: async () => {
        h.stateReads += 1;
        return h.session;
      },
    },
    afterSeq: options.afterSeq ?? 0,
    expiresAtMs: h.session ? h.session.expiresAtMs : T0,
    signal: controller.signal,
    subscribe: (w) => {
      wake = w;
      return () => {
        h.unsubscribed += 1;
        wake = null;
      };
    },
    timings: { ...TIMINGS, ...options.timings },
    now: () => nowMs,
    wait: (ms, cancelled) =>
      new Promise<void>((resolve) => {
        h.waits.push(ms);
        const entry = { ms, finish: resolve };
        pendingWait = entry;
        const resolvers = waitingResolvers;
        waitingResolvers = [];
        resolvers.forEach((r) => r(ms));
        // A nudge ends the wait without the clock moving.
        void cancelled.then(() => {
          if (pendingWait === entry) pendingWait = null;
          resolve();
        });
      }),
    onClose: (why) => h.closed.push(why),
  });
  // Read from the start, as the HTTP response does: a stream nobody reads gives up (see below).
  const reader = stream.getReader();
  io.reader = reader;
  io.pumped = (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      sent += decoder.decode(value, { stream: true });
    }
  })();
  return h;
}

/** Let queued promise callbacks run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

/** The SSE messages in a chunk of text, as { id, event, data } (comments and retry lines kept raw). */
function messages(text: string): Array<{ id?: string; event?: string; data?: { seq: number | null; type: string; data: Record<string, unknown> }; raw: string }> {
  return text
    .split("\n\n")
    .filter((block) => block.length > 0)
    .map((raw) => {
      const out: { id?: string; event?: string; data?: { seq: number | null; type: string; data: Record<string, unknown> }; raw: string } = { raw };
      for (const line of raw.split("\n")) {
        if (line.startsWith("id: ")) out.id = line.slice(4);
        else if (line.startsWith("event: ")) out.event = line.slice(7);
        else if (line.startsWith("data: ")) out.data = JSON.parse(line.slice(6));
      }
      return out;
    });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("replay", () => {
  it("starts with the retry line, then every stored event in order", async () => {
    const h = open({ log: [event(1, "session.started", {}), event(2), event(3)] });
    await h.waiting();
    h.abort();
    const sent = messages(await h.drain());
    expect(sent[0].raw).toBe("retry: 3000");
    expect(sent.slice(1).map((m) => [m.id, m.event, m.data?.seq])).toEqual([
      ["1", "session.started", 1],
      ["2", "screen.show", 2],
      ["3", "screen.show", 3],
    ]);
    expect(sent[2].data).toEqual({ seq: 2, type: "screen.show", at: new Date(T0 + 2).toISOString(), data: { section: "s2" } });
    expect(h.reads[0]).toBe(0);
  });

  it("carries on after the event the browser already has", async () => {
    const h = open({ afterSeq: 2, log: [event(1, "session.started", {}), event(2), event(3), event(4)] });
    await h.waiting();
    h.abort();
    expect(messages(await h.drain()).filter((m) => m.id).map((m) => m.id)).toEqual(["3", "4"]);
    expect(h.reads[0]).toBe(2);
  });

  it("reads again at once after a full batch, and only then waits", async () => {
    const log = Array.from({ length: 5 }, (_, i) => event(i + 1));
    const h = open({ log, timings: { batch: 2 } });
    await h.waiting();
    // 2 + 2 + 1: three reads before the first wait.
    expect(h.reads).toEqual([0, 2, 4]);
    expect(h.waits).toHaveLength(1);
    h.abort();
    expect(messages(await h.drain()).filter((m) => m.id).map((m) => m.id)).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("never repeats or goes backwards, whatever the source returns", async () => {
    let call = 0;
    const h = open({
      listAfter: async () => {
        call += 1;
        if (call === 1) return [event(1), event(2)];
        if (call === 2) return [event(2), event(1), event(3)]; // a confused source
        return [];
      },
    });
    await h.elapse();
    await h.waiting();
    h.abort();
    expect(messages(await h.drain()).filter((m) => m.id).map((m) => m.id)).toEqual(["1", "2", "3"]);
  });
});

describe("follow", () => {
  it("delivers a new event on the next look", async () => {
    const h = open({ log: [event(1, "session.started", {})] });
    expect(await h.waiting()).toBe(1_500); // just opened, nothing new yet: the slow look
    h.log.push(event(2));
    await h.elapse();
    await h.waiting();
    h.abort();
    expect(messages(await h.drain()).filter((m) => m.id).map((m) => m.id)).toEqual(["1", "2"]);
    // One read at open, one after the wait: two looks, each from where the last one ended.
    expect(h.reads).toEqual([0, 1]);
  });

  it("delivers at once when nudged, without waiting out the timer", async () => {
    const h = open({ log: [event(1, "session.started", {})] });
    await h.waiting();
    const before = h.now();
    h.log.push(event(2));
    h.nudge();
    await flush();
    await h.waiting();
    expect(h.now()).toBe(before); // the clock never moved: the nudge did it
    h.abort();
    expect(messages(await h.drain()).filter((m) => m.id).map((m) => m.id)).toEqual(["1", "2"]);
  });

  it("keeps a nudge that arrives while it is reading", async () => {
    let release: (() => void) | null = null;
    const log = [event(1)];
    let call = 0;
    const h = open({
      listAfter: async (after) => {
        call += 1;
        // What this read will return is decided now, before the new event is written…
        const result = log.filter((e) => (e.seq ?? 0) > after);
        // …and the second read is still in flight when it lands.
        if (call === 2) await new Promise<void>((resolve) => (release = resolve));
        return result;
      },
    });
    await h.elapse(); // first wait over → the second read begins and hangs
    expect(call).toBe(2);
    log.push(event(2));
    h.nudge(); // arrives mid-read: there is no wait to cut short
    release?.();
    await flush();
    // The second read came back without event 2. The remembered nudge sent the stream straight
    // back for a third read instead of into a wait: one wait so far has run its course, no more.
    expect(call).toBe(3);
    expect(h.waits).toHaveLength(2); // the one that elapsed + the one it is in now
    h.abort();
    expect(messages(await h.drain()).filter((m) => m.id).map((m) => m.id)).toEqual(["1", "2"]);
  });

  it("looks rarely until an event arrives, often for a while after, then rarely again", async () => {
    const h = open({ log: [event(1)], timings: { pingMs: 1_000_000 } });
    // The replay at open is not news: opening a stream never starts the quick looks.
    expect(await h.waiting()).toBe(1_500);
    await h.elapse();
    expect(await h.waiting()).toBe(1_500);
    // An event arrives: quick looks…
    h.log.push(event(2));
    await h.elapse();
    expect(await h.waiting()).toBe(400);
    // …for 20 s of quiet (50 looks at 400 ms)…
    for (let i = 0; i < 50; i++) await h.elapse();
    // …then back to the slow look.
    expect(await h.waiting()).toBe(1_500);
    h.abort();
    await h.drain();
  });

  it("sends a comment when nothing else was sent for a while, on time", async () => {
    const h = open({ log: [event(1)], timings: { pollFastMs: 4_000, pollIdleMs: 4_000 } });
    await h.elapse(); // 4 s
    await h.elapse(); // 8 s
    await h.elapse(); // 12 s
    await h.elapse(); // 15 s: the wait was cut to reach the ping on time
    await h.waiting();
    expect(h.waits.slice(0, 4)).toEqual([4_000, 4_000, 4_000, 3_000]);
    h.abort();
    const sent = await h.drain();
    expect(sent.match(/^: ping$/gm)).toHaveLength(1);
  });
});

describe("stop", () => {
  it("closes after session.ended and sends nothing past it", async () => {
    const h = open({ log: [event(1, "session.started", {}), event(2), event(3, "session.ended", { reason: "call_ended" }), event(4)] });
    const sent = messages(await h.drain());
    expect(sent.filter((m) => m.id).map((m) => m.event)).toEqual(["session.started", "screen.show", "session.ended"]);
    expect(h.closed).toEqual(["ended"]);
    expect(h.unsubscribed).toBe(1);
    expect(h.waits).toEqual([]);
  });

  it("says so when the session runs out of time (sent, not stored: no id)", async () => {
    const h = open({ log: [event(1, "session.started", {})], expiresInMs: 2_000 });
    await h.elapse(); // 1500
    await h.elapse(); // 2000 → out of time
    const sent = messages(await h.drain());
    const last = sent[sent.length - 1];
    expect(last.event).toBe("session.ended");
    expect(last.id).toBeUndefined();
    expect(last.data).toMatchObject({ seq: null, type: "session.ended", data: { reason: "expired" } });
    expect(h.closed).toEqual(["expired"]);
    expect(h.stateReads).toBe(1);
    // The last wait was cut to the time left, not a full look.
    expect(h.waits).toEqual([1_500, 500]);
  });

  it("carries on when the session was given more time", async () => {
    const h = open({ log: [event(1)], expiresInMs: 400 });
    if (h.session) h.session.expiresAtMs = T0 + 60_000; // extended since the stream opened
    await h.elapse(); // reaches the old expiry → re-reads the session → still open
    await h.waiting();
    expect(h.closed).toEqual([]);
    expect(h.stateReads).toBe(1);
    h.abort();
    await h.drain();
    expect(h.closed).toEqual(["client"]);
  });

  it("reads the stored ending when the session was ended, not just out of time", async () => {
    const h = open({ log: [event(1)], expiresInMs: 400 });
    await h.waiting();
    if (h.session) h.session.status = "ended";
    h.log.push(event(2, "session.ended", { reason: "operator" }));
    // The look that would notice the expiry finds the stored event first.
    await h.elapse();
    const sent = messages(await h.drain());
    expect(sent.filter((m) => m.event === "session.ended").map((m) => [m.id, m.data?.data])).toEqual([["2", { reason: "operator" }]]);
    expect(h.closed).toEqual(["ended"]);
  });

  it("never looks forever: an ended session whose ending isn't in the log gets one more look, then is told", async () => {
    const h = open({ log: [event(1)], expiresInMs: 400 });
    await h.waiting();
    if (h.session) h.session.status = "ended"; // …but no 'session.ended' event (it can't happen; if it does)
    await h.elapse();
    const sent = messages(await h.drain());
    const last = sent[sent.length - 1];
    expect(last.event).toBe("session.ended");
    expect(last.id).toBeUndefined();
    expect(last.data).toMatchObject({ seq: null, data: { reason: "ended" } });
    expect(h.closed).toEqual(["ended"]);
    expect(h.reads).toHaveLength(3); // open, the look at expiry, one more
    expect(h.stateReads).toBe(2);
  });

  it("closes quietly when the session is gone", async () => {
    const h = open({ log: [event(1)], expiresInMs: 400 });
    await h.waiting();
    h.session = null;
    await h.elapse();
    const sent = messages(await h.drain());
    expect(sent.some((m) => m.event === "session.ended")).toBe(false);
    expect(h.closed).toEqual(["gone"]);
  });

  it("closes after its maximum age with no ending, so the browser reconnects", async () => {
    const h = open({ log: [event(1)], timings: { maxMs: 2_000 } });
    await h.elapse();
    await h.elapse();
    const sent = messages(await h.drain());
    expect(sent.some((m) => m.event === "session.ended")).toBe(false);
    expect(h.closed).toEqual(["max_age"]);
    expect(h.waits).toEqual([1_500, 500]);
  });

  it("stops when the browser goes away, and gives its slot back once", async () => {
    const h = open({ log: [event(1)] });
    await h.waiting();
    h.abort();
    await h.drain();
    h.abort();
    h.nudge();
    await flush();
    expect(h.closed).toEqual(["client"]);
    expect(h.unsubscribed).toBe(1);
  });

  it("stops when the response is cancelled", async () => {
    const h = open({ log: [event(1)] });
    await h.waiting();
    await h.cancel();
    await flush();
    expect(h.closed).toEqual(["client"]);
    expect(h.unsubscribed).toBe(1);
  });

  it("does no work for a request that was already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const closed: DemoStreamClose[] = [];
    let reads = 0;
    const stream = createDemoEventStream({
      source: {
        listAfter: async () => {
          reads += 1;
          return [event(1)];
        },
        state: async () => null,
      },
      afterSeq: 0,
      expiresAtMs: T0 + 1_000,
      signal: controller.signal,
      now: () => T0,
      onClose: (why) => closed.push(why),
    });
    const { done } = await stream.getReader().read();
    expect(done).toBe(true);
    expect(reads).toBe(0);
    expect(closed).toEqual(["client"]);
  });
});

describe("a response nobody reads", () => {
  function unread(): { closed: DemoStreamClose[]; unsubscribed: () => number; stream: ReadableStream<Uint8Array> } {
    const closed: DemoStreamClose[] = [];
    let unsubscribed = 0;
    const stream = createDemoEventStream({
      source: { listAfter: async () => [], state: async () => ({ status: "open", expiresAtMs: T0 + 3_600_000 }) },
      afterSeq: 0,
      expiresAtMs: T0 + 3_600_000,
      subscribe: () => () => {
        unsubscribed += 1;
      },
      timings: { ...TIMINGS },
      now: () => T0,
      onClose: (why) => closed.push(why),
    });
    return { closed, unsubscribed: () => unsubscribed, stream };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it("gives up after ten seconds (a HEAD request, a client gone before the first byte)", async () => {
    vi.useFakeTimers();
    const s = unread();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(s.closed).toEqual([]);
    await vi.advanceTimersByTimeAsync(2);
    expect(s.closed).toEqual(["unread"]);
    expect(s.unsubscribed()).toBe(1);
    // …and stays given up: no timer of its own is left running.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.closed).toEqual(["unread"]);
  });

  it("is left alone once someone is reading", async () => {
    vi.useFakeTimers();
    const s = unread();
    const reader = s.stream.getReader();
    const first = await reader.read(); // the retry line
    expect(new TextDecoder().decode(first.value)).toBe("retry: 3000\n\n");
    void reader.read(); // a pending read, as an HTTP response has
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.closed).toEqual([]);
    await reader.cancel();
    await vi.advanceTimersByTimeAsync(1);
    expect(s.closed).toEqual(["client"]);
  });
});

describe("a look that never answers", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts as failed after ten seconds, and the stream closes instead of hanging for ever", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const closed: DemoStreamClose[] = [];
    let reads = 0;
    const stream = createDemoEventStream({
      source: {
        listAfter: () => {
          reads += 1;
          return new Promise<DemoStreamEvent[]>(() => undefined); // a query that hangs
        },
        state: async () => ({ status: "open", expiresAtMs: T0 + 3_600_000 }),
      },
      afterSeq: 0,
      expiresAtMs: T0 + 3_600_000,
      timings: { ...TIMINGS },
      now: () => T0,
      onClose: (why) => closed.push(why),
    });
    const reader = stream.getReader();
    await reader.read(); // the retry line
    const rest = reader.read();
    // Three looks of 10 s each, with a 2 s back-off between them (maxFailures is 3 here).
    await vi.advanceTimersByTimeAsync(10_000 + 2_000 + 10_000 + 2_000 + 9_999);
    expect(closed).toEqual([]);
    await vi.advanceTimersByTimeAsync(2);
    expect(closed).toEqual(["error"]);
    expect(reads).toBe(3);
    expect((await rest).done).toBe(true);
  });

  it("the browser leaving gives the slot back at once, even while a look is in flight", async () => {
    const controller = new AbortController();
    const closed: DemoStreamClose[] = [];
    let unsubscribed = 0;
    const stream = createDemoEventStream({
      source: { listAfter: () => new Promise<DemoStreamEvent[]>(() => undefined), state: async () => null },
      afterSeq: 0,
      expiresAtMs: T0 + 3_600_000,
      signal: controller.signal,
      subscribe: () => () => {
        unsubscribed += 1;
      },
      timings: { ...TIMINGS },
      now: () => T0,
      onClose: (why) => closed.push(why),
    });
    const reader = stream.getReader();
    await reader.read();
    controller.abort();
    expect(closed).toEqual(["client"]); // synchronously: nothing waited for the hung look
    expect(unsubscribed).toBe(1);
    expect((await reader.read()).done).toBe(true);
  });
});

describe("when reading fails", () => {
  it("waits and tries again, and the events still arrive in order", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const h = open({ log: [event(1), event(2)], failFirstReads: 2 });
    expect(await h.waiting()).toBe(2_000); // the back-off, not the usual look
    await h.elapse();
    await h.elapse();
    await h.waiting();
    h.abort();
    expect(messages(await h.drain()).filter((m) => m.id).map((m) => m.id)).toEqual(["1", "2"]);
    expect(errors).toHaveBeenCalledTimes(2);
    expect(h.closed).toEqual(["client"]);
  });

  it("gives up after enough failures in a row (the browser reconnects)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const h = open({ log: [event(1)], failFirstReads: 99 });
    await h.elapse();
    await h.elapse();
    const sent = await h.drain();
    expect(messages(sent).filter((m) => m.id)).toEqual([]);
    expect(h.closed).toEqual(["error"]);
    expect(h.reads).toHaveLength(3);
  });

  it("a failure count starts over after a good read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const h = open({ log: [event(1)], failFirstReads: 2 });
    await h.elapse();
    await h.elapse(); // third read succeeds
    await h.waiting();
    h.failNextReads = 2;
    await h.elapse();
    await h.elapse();
    await h.waiting();
    expect(h.closed).toEqual([]); // 2 + 2 failures, never 3 in a row
    h.abort();
    await h.drain();
  });
});
