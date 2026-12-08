// @vitest-environment node
/**
 * Live demo events (docs/live-demo.md): the catalogue (what a producer may append and in what
 * shape) and the wire format (Server-Sent Events).
 */
import { describe, expect, it } from "vitest";

import {
  DEMO_EVENT_MAX_PAYLOAD_BYTES,
  DEMO_EVENT_TYPES,
  DEMO_PRODUCER_EVENT_TYPES,
  encodeSseEvent,
  isDemoEventType,
  isDemoProducerEventType,
  parseAfterSeq,
  parseDemoEventInput,
  parseEventFields,
  SSE_PING,
  sseRetry,
} from "@/server/services/demo-sessions/events";

describe("the catalogue", () => {
  it("knows its kinds, and keeps session.* for the database functions", () => {
    expect(DEMO_EVENT_TYPES).toEqual(["session.started", "session.ended", "screen.show"]);
    expect(DEMO_PRODUCER_EVENT_TYPES).toEqual(["screen.show"]);
    expect(isDemoEventType("session.ended")).toBe(true);
    expect(isDemoProducerEventType("session.ended")).toBe(false);
    expect(isDemoProducerEventType("session.started")).toBe(false);
    expect(isDemoProducerEventType("screen.show")).toBe(true);
    // Object.prototype names are not kinds.
    for (const junk of ["constructor", "toString", "__proto__", "hasOwnProperty", "", 7, null, undefined]) {
      expect(isDemoEventType(junk)).toBe(false);
    }
  });

  it("accepts a screen cue and returns it as parsed (label trimmed)", () => {
    expect(parseDemoEventInput("screen.show", { section: "pricing", label: "  Plans and prices  " })).toEqual({
      ok: true,
      type: "screen.show",
      payload: { section: "pricing", label: "Plans and prices" },
    });
    expect(parseDemoEventInput("screen.show", { section: "what-it-is" })).toEqual({ ok: true, type: "screen.show", payload: { section: "what-it-is" } });
  });

  it("refuses kinds a producer may not write", () => {
    expect(parseDemoEventInput("session.ended", { reason: "operator" })).toEqual({ ok: false, reason: "unknown_type" });
    expect(parseDemoEventInput("session.started", {})).toEqual({ ok: false, reason: "unknown_type" });
    expect(parseDemoEventInput("build.step", {})).toEqual({ ok: false, reason: "unknown_type" });
    expect(parseDemoEventInput(null, {})).toEqual({ ok: false, reason: "unknown_type" });
  });

  it("refuses a payload that isn't exactly the kind's shape", () => {
    const bad: unknown[] = [
      {}, // no section
      { section: "Pricing" }, // not a label
      { section: "pricing page" },
      { section: "https://evil.example/" },
      { section: "pricing", label: "" },
      { section: "pricing", label: "x".repeat(81) },
      { section: "pricing", script: "<script>" }, // unknown key: nothing rides along
      { section: "pricing", internalId: "co-1" },
      ["pricing"],
      "pricing",
      7,
    ];
    for (const payload of bad) {
      const result = parseDemoEventInput("screen.show", payload);
      expect(result.ok, JSON.stringify(payload)).toBe(false);
      if (result.ok === false) expect(result.reason).toBe("invalid_payload");
    }
    // A missing payload is an empty one (and screen.show needs a section).
    expect(parseDemoEventInput("screen.show", undefined).ok).toBe(false);
  });

  it("keeps payloads under the size the database accepts", () => {
    // Nothing in today's catalogue can reach the limit; the limit itself must sit under the
    // database's 4,000-byte check so a refusal comes from here, with a reason.
    expect(DEMO_EVENT_MAX_PAYLOAD_BYTES).toBeLessThan(4000);
    const longest = parseDemoEventInput("screen.show", { section: "a".repeat(40), label: "é".repeat(80) });
    expect(longest.ok).toBe(true);
  });
});

describe("operator fields (job:demo-session)", () => {
  it("reads key=value pairs and a single JSON object", () => {
    expect(parseEventFields(["section=pricing", "label=Plans and prices"])).toEqual({ section: "pricing", label: "Plans and prices" });
    expect(parseEventFields(['{"section":"pricing"}'])).toEqual({ section: "pricing" });
    expect(parseEventFields(["label=a=b"])).toEqual({ label: "a=b" });
    expect(parseEventFields([])).toEqual({});
  });

  it("returns null for anything else", () => {
    expect(parseEventFields(["pricing"])).toBeNull();
    expect(parseEventFields(["=pricing"])).toBeNull();
    expect(parseEventFields(["{not json"])).toBeNull();
    expect(parseEventFields(['["section"]'])).toBeNull();
    expect(parseEventFields(["section=pricing", "oops"])).toBeNull();
  });
});

describe("the wire format", () => {
  it("writes one SSE message per event: id, event, one data line, blank line", () => {
    const text = encodeSseEvent({ seq: 7, type: "screen.show", at: "2026-12-10T15:00:00.000Z", data: { section: "pricing", label: "Plans and prices" } });
    expect(text).toBe(
      'id: 7\nevent: screen.show\ndata: {"seq":7,"type":"screen.show","at":"2026-12-10T15:00:00.000Z","data":{"section":"pricing","label":"Plans and prices"}}\n\n',
    );
  });

  it("never lets a payload break the framing (line breaks stay inside the JSON)", () => {
    const text = encodeSseEvent({ seq: 1, type: "screen.show", at: "t", data: { label: "line one\nline two\r\n\nevent: session.ended" } });
    const lines = text.split("\n");
    // id, event, data, then the blank line that ends the message.
    expect(lines).toHaveLength(5);
    expect(lines[2].startsWith("data: ")).toBe(true);
    expect(lines.slice(3)).toEqual(["", ""]);
    expect(JSON.parse(lines[2].slice(6)).data.label).toBe("line one\nline two\r\n\nevent: session.ended");
  });

  it("leaves the id off an event that was never stored", () => {
    const text = encodeSseEvent({ seq: null, type: "session.ended", at: "t", data: { reason: "expired" } });
    expect(text).toBe('event: session.ended\ndata: {"seq":null,"type":"session.ended","at":"t","data":{"reason":"expired"}}\n\n');
  });

  it("has a comment ping and a retry line", () => {
    expect(SSE_PING).toBe(": ping\n\n");
    expect(sseRetry(3000)).toBe("retry: 3000\n\n");
    expect(sseRetry(-5)).toBe("retry: 0\n\n");
  });

  it("reads where a reconnecting browser left off", () => {
    expect(parseAfterSeq("12")).toBe(12);
    expect(parseAfterSeq(" 3 ")).toBe(3);
    expect(parseAfterSeq("0")).toBe(0);
    for (const junk of [null, undefined, "", "-1", "1.5", "abc", "1e3", "12345678901", "0x10", "7; drop table"]) {
      expect(parseAfterSeq(junk)).toBe(0);
    }
  });
});
