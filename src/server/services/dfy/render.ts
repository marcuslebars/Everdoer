// Server-only. Reading a website that draws itself in the browser.
//
// The crawler (crawl.ts) reads the HTML a site's server sends. A site built as a JavaScript app
// (React, Vue, most AI site builders) sends an almost empty page and fills it in the visitor's
// browser, so the crawler finds a title and nothing else. For those pages, and only those, this
// asks Cloudflare's Browser Run to open the address in a real browser and return the HTML after
// the page's scripts have run (POST …/accounts/{id}/browser-run/content).
//
//   • OFF unless both CF_BROWSER_ACCOUNT_ID and CF_BROWSER_API_TOKEN are set. Without them the
//     crawler behaves exactly as it did.
//   • The browser runs on Cloudflare's network, not ours: it cannot reach anything private to
//     this service. It is still only ever given an http(s) address the crawler has already
//     fetched through the SSRF guard (safe-fetch.ts).
//   • It never throws. Anything but rendered HTML is an outcome the crawler can carry on from
//     with the page as the server sent it.
//   • What comes back is a web page like any other: untrusted text, cut to a size, read by the
//     same extractor.
//
// Cost: Cloudflare bills browser time. Workers Free allows 10 minutes a day and one request
// every 10 seconds; Workers Paid includes 10 hours a month. The crawler renders at most
// MAX_RENDERED_PAGES pages of a site and stops at the first "slow down".

const API_BASE = "https://api.cloudflare.com/client/v4";
/** How long one render may take, start to finish (ours; the browser's own navigation limit is shorter). */
export const RENDER_TIMEOUT_MS = 20_000;
const NAVIGATION_TIMEOUT_MS = 12_000;
/** Rendered HTML carries inlined styles and data: read more of it than a served page, then cut. */
export const RENDER_MAX_BYTES = 1_500_000;

export interface RenderConfig {
  accountId: string;
  token: string;
}

/** The Cloudflare account to render with, or null when rendering isn't set up. PURE. */
export function renderConfig(env: Record<string, string | undefined> = process.env): RenderConfig | null {
  const accountId = env.CF_BROWSER_ACCOUNT_ID?.trim() ?? "";
  const token = env.CF_BROWSER_API_TOKEN?.trim() ?? "";
  // An account id is 32 hex characters; anything else would be put into the request path.
  if (!/^[0-9a-f]{32}$/i.test(accountId) || !token) return null;
  return { accountId, token };
}

export type RenderOutcome =
  | { ok: true; html: string; ms: number }
  /** rate_limited: Cloudflare said slow down, or the day's browser time is used: don't ask again this crawl. */
  | { ok: false; reason: "not_configured" | "bad_address" | "rate_limited" | "timeout" | "failed" | "empty"; detail: string; ms: number };

export interface RenderDeps {
  config?: RenderConfig | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
  now?: () => number;
}

/** Pull the HTML out of Cloudflare's answer: its usual `{ success, result }` envelope, or the page itself. PURE. */
export function renderedHtml(contentType: string, body: string): string | null {
  if (/json/i.test(contentType) || body.trimStart().startsWith("{")) {
    try {
      const parsed = JSON.parse(body) as { success?: unknown; result?: unknown };
      if (parsed.success === false) return null;
      if (typeof parsed.result === "string") return parsed.result;
      const inner = (parsed.result as { content?: unknown; html?: unknown } | null) ?? null;
      if (inner && typeof inner.content === "string") return inner.content;
      if (inner && typeof inner.html === "string") return inner.html;
      return null;
    } catch {
      return null;
    }
  }
  return /<html|<body|<!doctype/i.test(body) ? body : null;
}

async function readCapped(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return (await response.text()).slice(0, maxBytes);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value.subarray(0, Math.max(0, maxBytes - total)));
    total += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  return Buffer.concat(chunks).toString("utf8");
}

/** Open one address in Cloudflare's browser and return its HTML after its scripts have run. Never throws. */
export async function renderPage(url: string, deps: RenderDeps = {}): Promise<RenderOutcome> {
  const now = deps.now ?? Date.now;
  const started = now();
  const out = (reason: Exclude<RenderOutcome, { ok: true }>["reason"], detail: string): RenderOutcome => ({ ok: false, reason, detail, ms: now() - started });
  const config = deps.config === undefined ? renderConfig() : deps.config;
  if (!config) return out("not_configured", "rendering is not set up");
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return out("bad_address", "not an address");
  }
  if ((target.protocol !== "https:" && target.protocol !== "http:") || target.username || target.password) return out("bad_address", "not a plain web address");

  const timer = new AbortController();
  const timeout = setTimeout(() => timer.abort(), deps.timeoutMs ?? RENDER_TIMEOUT_MS);
  const stop = (): void => timer.abort();
  deps.signal?.addEventListener("abort", stop, { once: true });
  if (deps.signal?.aborted) timer.abort();
  try {
    const response = await (deps.fetchImpl ?? fetch)(`${API_BASE}/accounts/${config.accountId}/browser-run/content`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.token}`, "content-type": "application/json" },
      body: JSON.stringify({
        url: target.toString(),
        // Text is all that is read: skip what only costs browser time.
        rejectResourceTypes: ["image", "media", "font"],
        gotoOptions: { waitUntil: "networkidle2", timeout: NAVIGATION_TIMEOUT_MS },
      }),
      signal: timer.signal,
      redirect: "error",
    });
    if (response.status === 429) {
      await response.body?.cancel().catch(() => undefined);
      return out("rate_limited", "Cloudflare said to slow down, or the day's browser time is used");
    }
    const body = await readCapped(response, RENDER_MAX_BYTES);
    if (!response.ok) return out("failed", `Cloudflare answered ${response.status}`);
    const html = renderedHtml(response.headers.get("content-type") ?? "", body);
    if (!html || !html.trim()) return out("empty", "no HTML came back");
    return { ok: true, html, ms: now() - started };
  } catch (err) {
    if (timer.signal.aborted) return out("timeout", deps.signal?.aborted ? "stopped" : "the browser took too long");
    return out("failed", err instanceof Error ? err.message : String(err));
  } finally {
    clearTimeout(timeout);
    deps.signal?.removeEventListener("abort", stop);
  }
}
