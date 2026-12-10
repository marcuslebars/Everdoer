// @vitest-environment node
/**
 * GET /api/public/demo/config (docs/live-demo.md → "The routes"): what the live demo offers right
 * now, asked by the page when it loads.
 * Proves: 404 while the live demo is off; only the marketing site's pages may ask from a browser;
 * a preview is offered only when a build would be accepted (both switches, both secrets, a site
 * key); the site key goes out only with that offer and the secret never does; the answer is the
 * environment's alone (no database, no rate-limit row) and may be kept for a minute.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const adminClient = vi.fn(() => {
  throw new Error("the config route must not open a database client");
});
vi.mock("@/server/supabase/admin", () => ({ createSupabaseAdminClient: () => adminClient() }));
const enforceRateLimit = vi.fn();
vi.mock("@/server/services/rate-limit", () => ({
  clientIp: () => "203.0.113.9",
  trustedClientIp: () => "203.0.113.9",
  enforceRateLimit: (...args: unknown[]) => enforceRateLimit(...args),
}));

import { GET, OPTIONS } from "@/app/api/public/demo/config/route";
import { demoTurnstileSiteKey, practiceChatsEnabled, previewOffered } from "@/server/services/demo-sessions/config";
import { turnstileSiteKey } from "@/server/services/dfy/site-public";

const CO = "22222222-2222-4222-8222-222222222222";
const API = "https://api.everdoer.com/api/public/demo/config";
const SITE = "https://everdoer.com";
const SITE_KEY = "0x4AAAAAAA-site-key";
const SECRET = "0x4AAAAAAA-secret-never-sent";

function ask(headers: Record<string, string> = { origin: SITE }): Request {
  return new Request(API, { method: "GET", headers });
}

function demoOn(): void {
  vi.stubEnv("EVERDOER_LIVE_DEMO_ENABLED", "1");
  vi.stubEnv("EVERDOER_CALLBACK_COMPANY_ID", CO);
}

/** Everything a preview build needs. */
function previewOn(): void {
  demoOn();
  vi.stubEnv("EVERDOER_LIVE_DEMO_BUILDS", "1");
  vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test");
  vi.stubEnv("TURNSTILE_SECRET_KEY", SECRET);
  vi.stubEnv("TURNSTILE_SITE_KEY", SITE_KEY);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

/** A clean slate: the variables this route reads, whatever the machine running the tests has set. */
function clearEnv(): void {
  for (const name of ["EVERDOER_LIVE_DEMO_ENABLED", "EVERDOER_CALLBACK_COMPANY_ID", "EVERDOER_LIVE_DEMO_BUILDS", "ANTHROPIC_API_KEY", "TURNSTILE_SECRET_KEY", "TURNSTILE_SITE_KEY", "VITE_TURNSTILE_SITE_KEY", "EVERDOER_SITE_ORIGINS", "CRANKLEADS_SITE_ORIGINS"]) {
    vi.stubEnv(name, "");
  }
}

describe("GET /api/public/demo/config", () => {
  it("is 404 until the live demo is switched on, and says nothing else", async () => {
    clearEnv();
    const off = GET(ask());
    expect(off.status).toBe(404);
    expect(await off.json()).toEqual({ error: "Not found." });
    expect(off.headers.get("cache-control")).toBe("no-store");

    // The switch alone isn't enough: the sessions need the company they belong to.
    vi.stubEnv("EVERDOER_LIVE_DEMO_ENABLED", "1");
    expect(GET(ask()).status).toBe(404);
    // Builds being configured doesn't turn the live demo on.
    clearEnv();
    vi.stubEnv("EVERDOER_LIVE_DEMO_BUILDS", "1");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test");
    vi.stubEnv("TURNSTILE_SECRET_KEY", SECRET);
    vi.stubEnv("TURNSTILE_SITE_KEY", SITE_KEY);
    expect(GET(ask()).status).toBe(404);
  });

  it("answers the marketing site's pages and refuses a browser on any other site", async () => {
    clearEnv();
    previewOn();
    for (const origin of [SITE, "https://www.everdoer.com", "https://everdoer.com/"]) {
      const res = GET(ask({ origin }));
      expect(res.status, origin).toBe(200);
      expect(res.headers.get("access-control-allow-origin"), origin).toBe(origin.replace(/\/+$/, ""));
    }
    const other = GET(ask({ origin: "https://evil.example" }));
    expect(other.status).toBe(403);
    expect(await other.json()).toEqual({ error: "Origin not allowed." });
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
    expect(other.headers.get("cache-control")).toBe("no-store");

    // No Origin header is not a browser on another site (curl, a health check): answered, no CORS grant.
    const none = GET(ask({}));
    expect(none.status).toBe(200);
    expect(none.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("the allowed sites come from EVERDOER_SITE_ORIGINS", () => {
    clearEnv();
    previewOn();
    vi.stubEnv("EVERDOER_SITE_ORIGINS", "https://staging.everdoer.com");
    expect(GET(ask({ origin: "https://staging.everdoer.com" })).status).toBe(200);
    expect(GET(ask({ origin: SITE })).status).toBe(403);
  });

  it("offers the preview, with the bot check's site key, when a build would be accepted", async () => {
    clearEnv();
    previewOn();
    const res = GET(ask());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { preview: { turnstileSiteKey: SITE_KEY } } });
  });

  it("the live demo on with no preview: preview is null and no key is sent", async () => {
    clearEnv();
    demoOn();
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-test");
    vi.stubEnv("TURNSTILE_SECRET_KEY", SECRET);
    vi.stubEnv("TURNSTILE_SITE_KEY", SITE_KEY);
    const res = GET(ask());
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ data: { preview: null } });
    expect(text).not.toContain(SITE_KEY);
  });

  it.each([
    ["the builds switch", "EVERDOER_LIVE_DEMO_BUILDS"],
    ["the model key", "ANTHROPIC_API_KEY"],
    ["the bot check's secret", "TURNSTILE_SECRET_KEY"],
    ["the bot check's site key", "TURNSTILE_SITE_KEY"],
  ])("no preview without %s", async (_what, name) => {
    clearEnv();
    previewOn();
    vi.stubEnv(name, "");
    expect(previewOffered()).toBe(false);
    expect(await GET(ask()).json()).toEqual({ data: { preview: null } });
  });

  it("practice chats need the builds on and their own switch at exactly 1", () => {
    const on = { EVERDOER_LIVE_DEMO_ENABLED: "1", EVERDOER_LIVE_DEMO_BUILDS: "1", EVERDOER_CALLBACK_COMPANY_ID: "22222222-2222-4222-8222-222222222222", EVERDOER_LIVE_DEMO_TESTS: "1" };
    expect(practiceChatsEnabled(on)).toBe(true);
    expect(practiceChatsEnabled({ ...on, EVERDOER_LIVE_DEMO_TESTS: " 1 " })).toBe(true);
    for (const value of [undefined, "", "0", "true", "yes"]) expect(practiceChatsEnabled({ ...on, EVERDOER_LIVE_DEMO_TESTS: value }), String(value)).toBe(false);
    expect(practiceChatsEnabled({ ...on, EVERDOER_LIVE_DEMO_BUILDS: "" })).toBe(false);
    expect(practiceChatsEnabled({ ...on, EVERDOER_LIVE_DEMO_ENABLED: "" })).toBe(false);
  });

  it("the builds switch must be exactly 1", async () => {
    clearEnv();
    previewOn();
    for (const value of ["true", "yes", "0", "on"]) {
      vi.stubEnv("EVERDOER_LIVE_DEMO_BUILDS", value);
      expect(await GET(ask()).json(), value).toEqual({ data: { preview: null } });
    }
  });

  it("never sends the secret, whatever is set", async () => {
    clearEnv();
    previewOn();
    vi.stubEnv("VITE_TURNSTILE_SITE_KEY", "0x4AAAAAAA-vite-key");
    const res = GET(ask());
    const body = await res.text();
    expect(body).not.toContain(SECRET);
    expect(body).not.toContain("sk-ant-test");
    expect([...res.headers.values()].join("\n")).not.toContain(SECRET);
  });

  it("reads the site key the way the hosted pages do (TURNSTILE_SITE_KEY, else VITE_TURNSTILE_SITE_KEY, trimmed)", async () => {
    const cases: Array<[string, string, string | null]> = [
      [SITE_KEY, "0xVITE", SITE_KEY],
      ["", "0xVITE", "0xVITE"],
      [`  ${SITE_KEY}  `, "", SITE_KEY],
      ["   ", " 0xVITE ", "0xVITE"],
      ["", "", null],
    ];
    for (const [plain, vite, expected] of cases) {
      clearEnv();
      previewOn();
      vi.stubEnv("TURNSTILE_SITE_KEY", plain);
      vi.stubEnv("VITE_TURNSTILE_SITE_KEY", vite);
      expect(demoTurnstileSiteKey(), JSON.stringify([plain, vite])).toBe(expected);
      expect(demoTurnstileSiteKey(), "same answer as the hosted pages' reader").toBe(turnstileSiteKey());
      expect(await GET(ask()).json()).toEqual({ data: { preview: expected ? { turnstileSiteKey: expected } : null } });
    }
  });

  it("costs nothing: no database client, no rate-limit row", () => {
    clearEnv();
    previewOn();
    for (let i = 0; i < 50; i += 1) expect(GET(ask()).status).toBe(200);
    clearEnv();
    expect(GET(ask()).status).toBe(404);
    expect(adminClient).not.toHaveBeenCalled();
    expect(enforceRateLimit).not.toHaveBeenCalled();
  });

  it("a browser may keep the answer for a minute, per origin", () => {
    clearEnv();
    previewOn();
    const res = GET(ask());
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(res.headers.get("vary")).toBe("Origin");
  });

  it("answers the preflight", () => {
    clearEnv();
    const res = OPTIONS(new Request(API, { method: "OPTIONS", headers: { origin: SITE } }));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-methods")).toBe("GET, OPTIONS");
    expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    const other = OPTIONS(new Request(API, { method: "OPTIONS", headers: { origin: "https://evil.example" } }));
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });
});
