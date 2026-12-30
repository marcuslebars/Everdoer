import { beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVITY_CACHE_MS, readPublicActivity, resetPublicActivityCache, type ActivityCounter } from "@/server/services/public-activity";
import { EVERDOER_CALLBACK_ORG_ID } from "@/server/services/sales-calls/everdoer-callback-setup";

const counts = { callsAnswered: 222, textsSent: 583, jobsBooked: 54 };

describe("readPublicActivity", () => {
  beforeEach(() => resetPublicActivityCache());

  it("returns the three totals and leaves out Everdoer's own demo org", async () => {
    const counter = vi.fn<ActivityCounter>(async (metric) => counts[metric]);
    const result = await readPublicActivity({ counter, nowMs: 1_000 });
    expect(result).toEqual({ ...counts, asOf: new Date(1_000).toISOString() });
    expect(counter).toHaveBeenCalledTimes(3);
    for (const call of counter.mock.calls) expect(call[1]).toBe(EVERDOER_CALLBACK_ORG_ID);
  });

  it("answers from the cache for ten minutes, then counts again", async () => {
    const counter = vi.fn<ActivityCounter>(async (metric) => counts[metric]);
    await readPublicActivity({ counter, nowMs: 0 });
    await readPublicActivity({ counter, nowMs: ACTIVITY_CACHE_MS - 1 });
    expect(counter).toHaveBeenCalledTimes(3);
    await readPublicActivity({ counter, nowMs: ACTIVITY_CACHE_MS });
    expect(counter).toHaveBeenCalledTimes(6);
  });

  it("never reports a zero for a count it couldn't read", async () => {
    const counter: ActivityCounter = async (metric) => {
      if (metric === "textsSent") throw new Error("db down");
      return counts[metric];
    };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await readPublicActivity({ counter, nowMs: 0 })).toBeNull();
  });

  it("keeps showing the last good answer when a later count fails", async () => {
    await readPublicActivity({ counter: async (m) => counts[m], nowMs: 0 });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const failing: ActivityCounter = async () => {
      throw new Error("db down");
    };
    const result = await readPublicActivity({ counter: failing, nowMs: ACTIVITY_CACHE_MS + 5 });
    expect(result?.callsAnswered).toBe(222);
  });
});
