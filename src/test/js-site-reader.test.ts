// @vitest-environment node
/**
 * Reading a website that draws itself in the browser (src/server/services/dfy/render.ts, and
 * its use in crawl.ts). Proves: it is off unless both settings are there; what is sent to
 * Cloudflare and that only a plain web address ever is; every answer but rendered HTML is an
 * outcome, never a throw; and that the crawler opens a page in the browser only when the served
 * page is nearly empty, only for addresses that passed its own guard, never more than a few,
 * and reads the site exactly as before when the browser can't help.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { crawlWebsite, MAX_RENDERED_PAGES, THIN_PAGE_CHARS } from "@/server/services/dfy/crawl";
import { renderConfig, renderedHtml, renderPage, RENDER_MAX_BYTES, type RenderOutcome } from "@/server/services/dfy/render";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const CONFIG = { accountId: ACCOUNT, token: "cf-token" };
const PAGE = "<!doctype html><html><head><title>Acme</title></head><body><h1>Acme Plumbing</h1><p>Drain cleaning from $180.</p></body></html>";
const envelope = (result: unknown, success = true): Response => new Response(JSON.stringify({ success, result }), { status: 200, headers: { "content-type": "application/json" } });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("whether rendering is set up", () => {
  it("needs a real account id and a token; anything else is off", () => {
    expect(renderConfig({ CF_BROWSER_ACCOUNT_ID: ` ${ACCOUNT} `, CF_BROWSER_API_TOKEN: " t " })).toEqual({ accountId: ACCOUNT, token: "t" });
    for (const env of [{}, { CF_BROWSER_ACCOUNT_ID: ACCOUNT }, { CF_BROWSER_API_TOKEN: "t" }, { CF_BROWSER_ACCOUNT_ID: "", CF_BROWSER_API_TOKEN: "t" }, { CF_BROWSER_ACCOUNT_ID: "../../zones", CF_BROWSER_API_TOKEN: "t" }, { CF_BROWSER_ACCOUNT_ID: `${ACCOUNT}/x`, CF_BROWSER_API_TOKEN: "t" }]) {
      expect(renderConfig(env), JSON.stringify(env)).toBeNull();
    }
  });

  it("not set up: nothing is sent", async () => {
    const fetchImpl = vi.fn();
    expect(await renderPage("https://acme.ca/", { config: null, fetchImpl: fetchImpl as unknown as typeof fetch })).toMatchObject({ ok: false, reason: "not_configured" });
    vi.stubEnv("CF_BROWSER_ACCOUNT_ID", "");
    vi.stubEnv("CF_BROWSER_API_TOKEN", "");
    expect(await renderPage("https://acme.ca/", { fetchImpl: fetchImpl as unknown as typeof fetch })).toMatchObject({ ok: false, reason: "not_configured" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("one render", () => {
  it("asks Cloudflare's browser for the page, with the token in a header, and returns the HTML", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => envelope(PAGE));
    const out = await renderPage("https://acme.ca/services?x=1", { config: CONFIG, fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(out).toMatchObject({ ok: true, html: PAGE });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/browser-run/content`);
    expect(url).not.toContain("cf-token");
    expect(init).toMatchObject({ method: "POST", redirect: "error", headers: { authorization: "Bearer cf-token", "content-type": "application/json" } });
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(body).toEqual({ url: "https://acme.ca/services?x=1", rejectResourceTypes: ["image", "media", "font"], gotoOptions: { waitUntil: "networkidle2", timeout: 12_000 } });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it("only a plain web address is ever sent", async () => {
    const fetchImpl = vi.fn(async () => envelope(PAGE));
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "ftp://acme.ca/", "not an address", "https://user:pass@acme.ca/", "data:text/html,<p>x</p>", ""]) {
      expect(await renderPage(url, { config: CONFIG, fetchImpl: fetchImpl as unknown as typeof fetch }), url).toMatchObject({ ok: false, reason: "bad_address" });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("reads the HTML out of whatever shape the answer has, and nothing out of a failure", () => {
    expect(renderedHtml("application/json", JSON.stringify({ success: true, result: PAGE }))).toBe(PAGE);
    expect(renderedHtml("application/json", JSON.stringify({ success: true, result: { content: PAGE } }))).toBe(PAGE);
    expect(renderedHtml("text/html; charset=utf-8", PAGE)).toBe(PAGE);
    expect(renderedHtml("application/json", JSON.stringify({ success: false, errors: [{ code: 2001, message: "Rate limit exceeded" }], result: PAGE }))).toBeNull();
    expect(renderedHtml("application/json", JSON.stringify({ success: true, result: null }))).toBeNull();
    expect(renderedHtml("application/json", "{not json")).toBeNull();
    expect(renderedHtml("text/plain", "just words")).toBeNull();
  });

  it("every other answer is an outcome, never a throw", async () => {
    const cases: Array<[string, () => Promise<Response>, RenderOutcome["ok"] extends true ? never : string]> = [
      ["rate_limited", async () => new Response(JSON.stringify({ success: false, errors: [{ code: 2001 }] }), { status: 429, headers: { "retry-after": "10" } }), "rate_limited"],
      ["failed", async () => new Response("bad token", { status: 403 }), "failed"],
      ["failed", async () => new Response("oops", { status: 500 }), "failed"],
      ["empty", async () => envelope(""), "empty"],
      ["empty", async () => envelope(null), "empty"],
      ["empty", async () => envelope(PAGE, false), "empty"],
      ["failed", async () => Promise.reject(new TypeError("fetch failed")), "failed"],
    ];
    for (const [label, answer, reason] of cases) {
      const out = await renderPage("https://acme.ca/", { config: CONFIG, fetchImpl: answer as unknown as typeof fetch });
      expect(out, label).toMatchObject({ ok: false, reason });
      expect(JSON.stringify(out)).not.toContain("cf-token");
    }
  });

  it("gives up after its own time limit, and at once when told to stop", async () => {
    const hang = (_url: string, init?: RequestInit): Promise<Response> => new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
    expect(await renderPage("https://acme.ca/", { config: CONFIG, fetchImpl: hang as unknown as typeof fetch, timeoutMs: 20 })).toMatchObject({ ok: false, reason: "timeout", detail: "the browser took too long" });
    const stop = new AbortController();
    const pending = renderPage("https://acme.ca/", { config: CONFIG, fetchImpl: hang as unknown as typeof fetch, signal: stop.signal });
    stop.abort();
    expect(await pending).toMatchObject({ ok: false, reason: "timeout", detail: "stopped" });
  });

  it("reads only so much of a huge answer", async () => {
    const huge = `<html><body>${"x".repeat(RENDER_MAX_BYTES * 2)}</body></html>`;
    const out = await renderPage("https://acme.ca/", { config: CONFIG, fetchImpl: (async () => new Response(huge, { status: 200, headers: { "content-type": "text/html" } })) as unknown as typeof fetch });
    expect(out.ok && out.html.length).toBeLessThanOrEqual(RENDER_MAX_BYTES);
  });
});

describe("the crawler and a site that draws itself in the browser", () => {
  const HOME = "https://jsapp.ca/";
  const SHELL = `<!doctype html><html><head><title>Bright Windows</title><meta name="description" content="Window cleaning in Barrie."></head><body><div id="root"></div><script src="/assets/app.js"></script></body></html>`;
  const words = (n: number): string => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");
  const DRAWN_HOME = `<html><head><title>Bright Windows</title></head><body><h1>Bright Windows</h1><p>Window cleaning for homes in Barrie and Orillia. Call (705) 555-0188. Mon - Fri 8am - 5pm. ${words(80)}</p><a href="/services">Services</a><a href="/pricing">Pricing</a><a href="/about">About us</a><a href="/contact">Contact</a><a href="/faq">FAQ</a><a href="https://elsewhere.example/services">Partner</a></body></html>`;
  const drawn = (path: string): string => `<html><body><h1>${path}</h1><p>All about ${path} at Bright Windows. Exterior windows — $220. ${words(60)}</p></body></html>`;
  const publicDns = async () => ["93.184.216.34"];
  const page = (body: string): Response => new Response(body, { status: 200, headers: { "content-type": "text/html" } });
  /** A JavaScript app: every address answers with the same empty shell. */
  const shellEverywhere = (): typeof fetch => (async () => page(SHELL)) as unknown as typeof fetch;
  const ok = (html: string): RenderOutcome => ({ ok: true, html, ms: 5 });

  it("opens the empty home page in a browser, follows the links only the browser showed, and reads those the same way", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const asked: string[] = [];
    const reported: string[] = [];
    const result = await crawlWebsite(HOME, null, {
      fetchImpl: shellEverywhere(),
      resolveHost: publicDns,
      render: async (url) => {
        asked.push(url);
        return ok(url === HOME ? DRAWN_HOME : drawn(new URL(url).pathname));
      },
      onPage: (p) => void reported.push(`${new URL(p.url).pathname}:${p.ok}`),
    });
    expect(asked[0]).toBe(HOME);
    expect(asked).toHaveLength(MAX_RENDERED_PAGES);
    // Never an address off the site.
    expect(asked.every((url) => url.startsWith("https://jsapp.ca/"))).toBe(true);
    expect(result.pages[0].text).toContain("Window cleaning for homes in Barrie and Orillia");
    expect(result.pages).toHaveLength(MAX_RENDERED_PAGES);
    expect(result.pages[1].text).toContain("Exterior windows — $220");
    expect(result.rendered).toEqual(asked);
    expect(result.phones).toEqual(["+17055550188"]);
    expect(result.hoursText).toContain("Mon - Fri 8am - 5pm");
    // Pages past the limit come back as the bare shell, which adds nothing: not counted as read.
    expect(result.pages.some((p) => p.text === "Bright Windows")).toBe(false);
    expect(reported.filter((r) => r.endsWith(":true"))).toHaveLength(MAX_RENDERED_PAGES);
  });

  it("an ordinary site is never opened in a browser, not even for a short inner page", async () => {
    const render = vi.fn(async () => ok(DRAWN_HOME));
    const full = `<html><body><h1>Jane's Roofing</h1><p>${words(120)}</p><a href="/contact">Contact</a></body></html>`;
    const result = await crawlWebsite("https://janesroofing.ca/", null, {
      fetchImpl: (async (url: string) => page(url.endsWith("/contact") ? "<p>Call us.</p>" : full)) as unknown as typeof fetch,
      resolveHost: publicDns,
      render,
    });
    expect(render).not.toHaveBeenCalled();
    expect(result.pages.map((p) => p.text.length > 0)).toEqual([true, true]);
    expect(result).not.toHaveProperty("rendered");
    expect(THIN_PAGE_CHARS).toBeLessThan(words(120).length);
  });

  it("an address the guard refuses is never handed to the browser", async () => {
    const render = vi.fn(async () => ok(DRAWN_HOME));
    await expect(crawlWebsite("http://127.0.0.1/", null, { fetchImpl: shellEverywhere(), resolveHost: publicDns, render })).rejects.toThrow("That host isn't reachable.");
    await expect(crawlWebsite("https://sneaky.example/", null, { fetchImpl: shellEverywhere(), resolveHost: async () => ["10.0.0.7"], render })).rejects.toThrow("That host isn't reachable.");
    expect(render).not.toHaveBeenCalled();
  });

  it("told to slow down: the home page that was drawn is kept, nothing more is asked, and the bare shells aren't counted as pages", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const render = vi.fn(async (url: string): Promise<RenderOutcome> => (url === HOME ? ok(DRAWN_HOME) : { ok: false, reason: "rate_limited", detail: "slow down", ms: 3 }));
    const result = await crawlWebsite(HOME, null, { fetchImpl: shellEverywhere(), resolveHost: publicDns, render });
    expect(render).toHaveBeenCalledTimes(2);
    expect(result.pages).toHaveLength(1);
    expect(result.rendered).toEqual([HOME]);
  });

  it("the browser can't help (down, empty, nothing more than was served, or it throws): the site is read as it always was", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const outcomes: Array<() => Promise<RenderOutcome>> = [
      async () => ({ ok: false, reason: "failed", detail: "Cloudflare answered 500", ms: 1 }),
      async () => ({ ok: false, reason: "timeout", detail: "the browser took too long", ms: 1 }),
      async () => ok(SHELL),
      async () => {
        throw new Error("boom");
      },
    ];
    const plain = await crawlWebsite(HOME, null, { fetchImpl: shellEverywhere(), resolveHost: publicDns, render: null });
    expect(plain.pages).toEqual([{ url: HOME, text: "Bright Windows" }]);
    for (const render of outcomes) {
      const result = await crawlWebsite(HOME, null, { fetchImpl: shellEverywhere(), resolveHost: publicDns, render });
      expect(result.pages).toEqual(plain.pages);
      expect(result.description).toBe("Window cleaning in Barrie.");
      expect(result).not.toHaveProperty("rendered");
    }
  });

  it("with nothing set up, the default is not to render at all", async () => {
    vi.stubEnv("CF_BROWSER_ACCOUNT_ID", "");
    vi.stubEnv("CF_BROWSER_API_TOKEN", "");
    const calls: string[] = [];
    const result = await crawlWebsite(HOME, null, {
      fetchImpl: (async (url: string) => {
        calls.push(url);
        return page(SHELL);
      }) as unknown as typeof fetch,
      resolveHost: publicDns,
    });
    expect(result.pages).toEqual([{ url: HOME, text: "Bright Windows" }]);
    expect(calls.every((url) => !url.includes("cloudflare"))).toBe(true);
  });
});
