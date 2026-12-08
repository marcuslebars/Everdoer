/**
 * What the public live-demo routes share (docs/live-demo.md): CORS for the marketing site, the
 * bearer token, and a size-capped body read. PURE except readJsonCapped (reads the request).
 */
import { demoSiteOrigins } from "./config";

/**
 * CORS headers for a live-demo route. The marketing site is another origin (everdoer.com →
 * api.everdoer.com), so its pages need these; no credentials are ever allowed: the session token
 * travels in the Authorization header, never a cookie.
 */
export function demoCorsHeaders(origin: string | null, methods: string, allowed: Set<string> = demoSiteOrigins()): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Last-Event-ID",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
  const clean = origin?.replace(/\/+$/, "") ?? null;
  if (clean && allowed.has(clean)) headers["Access-Control-Allow-Origin"] = clean;
  return headers;
}

/** The token from `Authorization: Bearer …`, or null. */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  const match = header ? /^Bearer\s+(\S+)\s*$/i.exec(header) : null;
  return match ? match[1] : null;
}

/**
 * Read a JSON body of at most `max` bytes. The stream itself is capped (Content-Length can be
 * missing or wrong). Returns `too_large`, `invalid`, or the parsed value (an empty body is {}).
 */
export async function readJsonCapped(request: Request, max: number): Promise<{ ok: true; value: unknown } | { ok: false; reason: "too_large" | "invalid" }> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > max) return { ok: false, reason: "too_large" };

  let text = "";
  if (request.body) {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: "too_large" };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    text = new TextDecoder().decode(bytes);
  }
  if (!text.trim()) return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}
