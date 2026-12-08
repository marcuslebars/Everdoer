/**
 * The live demo stream (docs/live-demo.md): turns a session's event log into one long HTTP
 * response of Server-Sent Events.
 *
 *   1. Replay: every stored event after the number the browser last saw (0 = from the start).
 *   2. Follow: at once when this instance wrote an event (live.ts nudges us); otherwise by
 *      looking on a timer, rarely while the session is quiet and more often for a while after
 *      an event has arrived (the replay at the start doesn't count as one).
 *   3. Stop: after 'session.ended'; when the session runs out of time (a 'session.ended' with
 *      reason "expired" is sent, not stored); when the browser goes away; when nobody starts
 *      reading the response at all; or after `maxMs`, when the browser simply reconnects with
 *      Last-Event-ID and carries on from the same place.
 *
 * Events are numbered 1..n per session with no gaps and are written in order (see the
 * migration), so "everything after n" never misses one. No I/O of its own: the source of events,
 * the clock and the timer are passed in, which is how the tests drive it. Two real timers guard
 * it: a look that never answers is treated as failed, and a response nobody reads is given up.
 */
import { DEMO_STREAM_TIMINGS, type DemoStreamTimings } from "./config";
import { encodeSseEvent, SSE_PING, sseRetry, type DemoStreamEvent } from "./events";

export interface DemoStreamSource {
  /** Stored events with a number above `afterSeq`, oldest first, at most `limit`. */
  listAfter(afterSeq: number, limit: number): Promise<DemoStreamEvent[]>;
  /** The session as it is now (it may have been ended or given more time), or null if it is gone. */
  state(): Promise<{ status: "open" | "ended"; expiresAtMs: number } | null>;
}

export type DemoStreamClose = "ended" | "expired" | "client" | "max_age" | "error" | "gone" | "unread";

export interface DemoStreamOptions {
  source: DemoStreamSource;
  /** The last event number the browser already has (0 = none). */
  afterSeq: number;
  /** When the session runs out, as read when the stream was opened. */
  expiresAtMs: number;
  /** Aborts when the browser goes away. */
  signal?: AbortSignal;
  /** Called once with `wake`; returns how to stop listening. `wake` cuts the current wait short. */
  subscribe?: (wake: () => void) => () => void;
  timings?: Partial<DemoStreamTimings>;
  now?: () => number;
  /** Wait up to `ms`; resolve early when `cancelled` resolves. Replaced in tests. */
  wait?: (ms: number, cancelled: Promise<void>) => Promise<void>;
  /** Called once, when the stream is over, with why. */
  onClose?: (why: DemoStreamClose) => void;
}

function defaultWait(ms: number, cancelled: Promise<void>): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    void cancelled.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** `work`, or a rejection if it hasn't settled within `ms` (the work itself is not cancelled). */
function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} did not answer within ${ms} ms`)), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

/** The response body for one browser's stream. */
export function createDemoEventStream(options: DemoStreamOptions): ReadableStream<Uint8Array> {
  const timings: DemoStreamTimings = { ...DEMO_STREAM_TIMINGS, ...options.timings };
  const now = options.now ?? Date.now;
  const wait = options.wait ?? defaultWait;
  const encoder = new TextEncoder();

  // `stopped`: no more work (the loop exits at its next check). `clientGone`: the browser left.
  let stopped = false;
  let clientGone = false;
  let finished = false;
  let response: ReadableStreamDefaultController<Uint8Array> | null = null;
  let unsubscribe: (() => void) | null = null;
  // Set until the response's first read: a body nobody reads (a HEAD request, a client gone
  // before the first byte) must not hold a slot and look for events for minutes.
  let unreadTimer: ReturnType<typeof setTimeout> | null = null;
  // Each wait gets a fresh "cut it short" promise; a nudge that arrives while we are reading
  // (not waiting) is remembered so the next wait returns at once.
  let cutShort: (() => void) | null = null;
  let nudged = false;

  const nudge = (): void => {
    nudged = true;
    cutShort?.();
  };

  const onAbort = (): void => {
    clientGone = true;
    stopped = true;
    // Give the slot back now, not when a look that is in flight comes back.
    if (response) finish(response, "client");
    else nudge();
  };

  /** Close the response and report why. Runs once; later calls do nothing. */
  function finish(controller: ReadableStreamDefaultController<Uint8Array>, why: DemoStreamClose): void {
    if (finished) return;
    finished = true;
    stopped = true;
    if (unreadTimer) clearTimeout(unreadTimer);
    unreadTimer = null;
    nudge(); // end any wait in progress so the loop exits now
    unsubscribe?.();
    unsubscribe = null;
    options.signal?.removeEventListener("abort", onAbort);
    try {
      controller.close();
    } catch {
      /* already closed by the consumer */
    }
    options.onClose?.(clientGone ? "client" : why);
  }

  async function run(controller: ReadableStreamDefaultController<Uint8Array>): Promise<void> {
    const send = (text: string): void => {
      if (!stopped) controller.enqueue(encoder.encode(text));
    };

    let cursor = Math.max(0, Math.floor(options.afterSeq));
    let expiresAtMs = options.expiresAtMs;
    const startedAt = now();
    // When the last event arrived AFTER the replay: nothing yet, so the first looks are the slow ones.
    let lastEventAt = Number.NEGATIVE_INFINITY;
    let replayed = false;
    let lastSentAt = startedAt;
    let failures = 0;
    let endedWithoutEvent = false;

    send(sseRetry(timings.retryMs));

    while (!stopped) {
      let events: DemoStreamEvent[];
      try {
        events = await within(options.source.listAfter(cursor, timings.batch), timings.readTimeoutMs, "reading events");
        failures = 0;
      } catch (err) {
        failures += 1;
        console.error("[demo-sessions] stream read failed:", err instanceof Error ? err.message : err);
        if (failures >= timings.maxFailures) return finish(controller, "error");
        await pause(timings.failureBackoffMs);
        continue;
      }
      if (stopped) break;

      let ended = false;
      for (const event of events) {
        // Defensive: never go backwards or repeat, whatever the source returns.
        if (event.seq === null || event.seq <= cursor) continue;
        send(encodeSseEvent(event));
        cursor = event.seq;
        if (event.type === "session.ended") {
          ended = true;
          break;
        }
      }
      if (events.length > 0) {
        lastSentAt = now();
        if (replayed) lastEventAt = lastSentAt;
      }
      if (ended) return finish(controller, "ended");
      // A full batch means there may be more: read again before waiting.
      if (events.length >= timings.batch) continue;
      replayed = true;

      const at = now();
      if (at >= expiresAtMs) {
        // Out of time by the clock we were given: check the session itself before saying so.
        let state: Awaited<ReturnType<DemoStreamSource["state"]>>;
        try {
          state = await within(options.source.state(), timings.readTimeoutMs, "reading the session");
        } catch {
          state = { status: "open", expiresAtMs };
        }
        if (stopped) break;
        if (state === null) return finish(controller, "gone");
        if (state.status === "ended") {
          // Its 'session.ended' is in the log: go back and read it. If a second look still
          // doesn't find it (it always should), say so ourselves instead of looking forever.
          if (!endedWithoutEvent) {
            endedWithoutEvent = true;
            continue;
          }
          send(encodeSseEvent({ seq: null, type: "session.ended", at: new Date(at).toISOString(), data: { reason: "ended" } }));
          return finish(controller, "ended");
        }
        if (state.expiresAtMs > at) {
          expiresAtMs = state.expiresAtMs;
        } else {
          send(encodeSseEvent({ seq: null, type: "session.ended", at: new Date(at).toISOString(), data: { reason: "expired" } }));
          return finish(controller, "expired");
        }
      }
      if (at - startedAt >= timings.maxMs) return finish(controller, "max_age");
      if (at - lastSentAt >= timings.pingMs) {
        send(SSE_PING);
        lastSentAt = at;
      }

      const poll = at - lastEventAt < timings.fastWindowMs ? timings.pollFastMs : timings.pollIdleMs;
      const untilPing = Math.max(0, lastSentAt + timings.pingMs - at);
      const untilExpiry = Math.max(0, expiresAtMs - at);
      const untilMaxAge = Math.max(0, startedAt + timings.maxMs - at);
      await pause(Math.max(1, Math.min(poll, untilPing, untilExpiry, untilMaxAge)));
    }
    finish(controller, "client");
  }

  async function pause(ms: number): Promise<void> {
    if (stopped) return;
    if (nudged) {
      nudged = false;
      return;
    }
    const cancelled = new Promise<void>((resolve) => {
      cutShort = resolve;
    });
    await wait(ms, cancelled);
    cutShort = null;
    nudged = false;
  }

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        response = controller;
        if (options.signal?.aborted) {
          clientGone = true;
          stopped = true;
        } else {
          options.signal?.addEventListener("abort", onAbort, { once: true });
          unreadTimer = setTimeout(() => finish(controller, "unread"), timings.unreadMs);
        }
        unsubscribe = options.subscribe?.(nudge) ?? null;
        void run(controller).catch((err: unknown) => {
          console.error("[demo-sessions] stream failed:", err instanceof Error ? err.message : err);
          finish(controller, "error");
        });
      },
      pull() {
        // With a high-water mark of 0 this is called only when someone is reading the response.
        if (unreadTimer) clearTimeout(unreadTimer);
        unreadTimer = null;
      },
      cancel() {
        // The consumer (the HTTP response) went away.
        onAbort();
      },
    },
    { highWaterMark: 0 },
  );
}
