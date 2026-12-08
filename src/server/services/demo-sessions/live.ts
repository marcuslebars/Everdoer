/**
 * What this web instance knows about its own open demo streams (docs/live-demo.md): how many
 * there are, and how to nudge the ones reading a session the moment an event is written here.
 *
 * The nudge is only a shortcut. A stream also looks for new events on a timer, which is what
 * delivers an event written by another process (a worker, a second web instance). So nothing
 * here needs to be shared between processes, and losing a nudge costs at most one timer tick.
 * In-memory, no I/O.
 *
 * The registry hangs off globalThis so there is exactly one per process even when the bundler
 * gives two routes their own copy of this module (the route that writes an event and the route
 * that streams it must see the same registry).
 */
import { DEMO_STREAMS_PER_INSTANCE, DEMO_STREAMS_PER_SESSION, DEMO_STREAMS_PER_VISITOR } from "./config";

interface DemoStreamRegistry {
  streams: Map<string, Set<() => void>>;
  /** Open streams per visitor address. */
  visitors: Map<string, number>;
  total: number;
}

declare global {
  var __everdoerDemoStreams: DemoStreamRegistry | undefined;
}

const registry: DemoStreamRegistry = (globalThis.__everdoerDemoStreams ??= { streams: new Map(), visitors: new Map(), total: 0 });

export interface DemoStreamSlot {
  /** Give the slot back. Safe to call more than once. */
  release(): void;
}

export type DemoStreamRefusal = "session_busy" | "visitor_busy" | "instance_busy";

export interface DemoStreamLimits {
  perSession: number;
  perVisitor: number;
  perInstance: number;
}

const DEFAULT_LIMITS: DemoStreamLimits = {
  perSession: DEMO_STREAMS_PER_SESSION,
  perVisitor: DEMO_STREAMS_PER_VISITOR,
  perInstance: DEMO_STREAMS_PER_INSTANCE,
};

/**
 * Take a slot for one open stream. `wake` is called (synchronously, never awaited) each time an
 * event for the session is written on this instance. `visitor` is the address the stream was
 * opened from (null = unknown: those share one allowance). Returns why not when the session or
 * the visitor already has its share of streams, or the instance is full.
 */
export function registerDemoStream(
  sessionId: string,
  wake: () => void,
  options: { visitor?: string | null; limits?: Partial<DemoStreamLimits> } = {},
): DemoStreamSlot | { refused: DemoStreamRefusal } {
  const limits: DemoStreamLimits = { ...DEFAULT_LIMITS, ...options.limits };
  const visitor = options.visitor?.trim() || "unknown";
  if (registry.total >= limits.perInstance) return { refused: "instance_busy" };
  const current = registry.streams.get(sessionId);
  if (current && current.size >= limits.perSession) return { refused: "session_busy" };
  if ((registry.visitors.get(visitor) ?? 0) >= limits.perVisitor) return { refused: "visitor_busy" };

  const set = current ?? new Set<() => void>();
  if (!current) registry.streams.set(sessionId, set);
  set.add(wake);
  registry.visitors.set(visitor, (registry.visitors.get(visitor) ?? 0) + 1);
  registry.total += 1;

  let released = false;
  return {
    release() {
      if (released) return;
      released = true;
      set.delete(wake);
      registry.total -= 1;
      if (set.size === 0 && registry.streams.get(sessionId) === set) registry.streams.delete(sessionId);
      const left = (registry.visitors.get(visitor) ?? 1) - 1;
      if (left > 0) registry.visitors.set(visitor, left);
      else registry.visitors.delete(visitor);
    },
  };
}

/** Nudge this instance's streams for a session. A listener that throws never stops the others. */
export function wakeDemoSession(sessionId: string): void {
  const set = registry.streams.get(sessionId);
  if (!set) return;
  for (const wake of [...set]) {
    try {
      wake();
    } catch {
      /* a closing stream; its slot is released by the stream itself */
    }
  }
}

/** Open streams on this instance: in total, for one session, and how many visitors hold any. */
export function demoStreamCounts(sessionId?: string): { total: number; session: number; visitors: number } {
  return { total: registry.total, session: sessionId ? (registry.streams.get(sessionId)?.size ?? 0) : 0, visitors: registry.visitors.size };
}

/** Tests only: forget every stream. */
export function resetDemoStreamsForTests(): void {
  registry.streams.clear();
  registry.visitors.clear();
  registry.total = 0;
}
