import { NextResponse } from "next/server";
import { z } from "zod";

import { errorResponse } from "@/server/api/route";
import { isAllowedDemoOrigin, liveDemoEnabled } from "@/server/services/demo-sessions/config";
import { DEMO_SLUG_RE } from "@/server/services/demo-sessions/events";
import { demoCorsHeaders, readJsonCapped } from "@/server/services/demo-sessions/http";
import { createDemoSession } from "@/server/services/demo-sessions/store";
import { enforceRateLimit, trustedClientIp } from "@/server/services/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Open a live demo session (docs/live-demo.md). Called by a page on everdoer.com when a visitor
 * starts something live; no login. Opening a session costs two rows and nothing else: it places
 * no call and runs no AI. Whatever does (Everly's call, a preview build) has its own checks.
 *
 *   POST { source?: "home" }
 *     → 201 { data: { sessionId, token, expiresAt, eventsPath } }
 *
 * The token is shown once, here. The page keeps it for the tab and sends it as
 * `Authorization: Bearer <token>` when it reads the session's events.
 *
 * Layers, in order: the switch (EVERDOER_LIVE_DEMO_ENABLED; off → 404) → Origin allow-list
 * (EVERDOER_SITE_ORIGINS) → per-IP and overall rate limits → body cap → zod → the two rows.
 */

const MAX_BODY_BYTES = 2_000;
const METHODS = "POST, OPTIONS";

const bodySchema = z.object({
  // Which page opened it. A label only: an address or anything else is dropped, not refused.
  source: z.string().regex(DEMO_SLUG_RE).optional().catch(undefined),
});

function json(body: unknown, status: number, origin: string | null, extra: Record<string, string> = {}): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...demoCorsHeaders(origin, METHODS), ...extra } });
}

export function OPTIONS(request: Request): NextResponse {
  return new NextResponse(null, { status: 204, headers: demoCorsHeaders(request.headers.get("origin"), METHODS) });
}

export async function POST(request: Request): Promise<NextResponse> {
  const origin = request.headers.get("origin");

  // (1) Off unless switched on: nothing is read or written.
  if (!liveDemoEnabled()) return json({ error: "Not found." }, 404, origin);

  // (2) A browser on some other website can't open sessions here.
  if (!isAllowedDemoOrigin(origin)) return json({ error: "Origin not allowed." }, 403, origin);

  // (3) Per visitor, then everyone together (a backstop against a spread-out flood).
  const cors = demoCorsHeaders(origin, METHODS);
  const perIp = await enforceRateLimit(request, {
    scope: "demo_session_open",
    limit: 12,
    windowSeconds: 600,
    keyParts: [trustedClientIp(request)],
    responseHeaders: cors,
  });
  if (perIp) return perIp;
  const overall = await enforceRateLimit(request, {
    scope: "demo_session_open_all",
    limit: 600,
    windowSeconds: 3600,
    keyParts: ["all"],
    responseHeaders: cors,
  });
  if (overall) return overall;

  // (4) A small JSON body, or none.
  const body = await readJsonCapped(request, MAX_BODY_BYTES);
  if (body.ok === false) {
    return body.reason === "too_large" ? json({ error: "Request too large." }, 413, origin) : json({ error: "Invalid JSON." }, 400, origin);
  }
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return json({ error: "Invalid request." }, 400, origin);

  // (5) The session and its first event.
  try {
    const session = await createDemoSession({ source: parsed.data.source ?? null });
    if (!session) return json({ error: "The live demo isn't available right now." }, 503, origin);
    return json(
      {
        data: {
          sessionId: session.id,
          token: session.token,
          expiresAt: session.expiresAt,
          eventsPath: `/api/public/demo/sessions/${session.id}/events`,
        },
      },
      201,
      origin,
    );
  } catch (err) {
    const response = errorResponse(err, request);
    Object.entries(cors).forEach(([name, value]) => response.headers.set(name, value));
    return response;
  }
}
