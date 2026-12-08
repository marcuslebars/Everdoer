import { NextResponse } from "next/server";

import { errorResponse } from "@/server/api/route";
import { isAllowedDemoOrigin, liveDemoEnabled } from "@/server/services/demo-sessions/config";
import { parseAfterSeq } from "@/server/services/demo-sessions/events";
import { bearerToken, demoCorsHeaders } from "@/server/services/demo-sessions/http";
import { registerDemoStream, type DemoStreamSlot } from "@/server/services/demo-sessions/live";
import { findDemoSession, isDemoSessionId, listDemoEventsAfter, readDemoSessionState } from "@/server/services/demo-sessions/store";
import { createDemoEventStream } from "@/server/services/demo-sessions/stream";
import { enforceRateLimit, trustedClientIp } from "@/server/services/rate-limit";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: { sessionId: string };
}

/**
 * A live demo session's events, as a stream (docs/live-demo.md). The page on everdoer.com reads
 * it for as long as the visitor is watching.
 *
 *   GET  Authorization: Bearer <token>        (the token from POST /api/public/demo/sessions)
 *        Last-Event-ID: <n>   or  ?after=<n>  (optional: carry on after event n)
 *     → 200 text/event-stream: every event after n, then new ones as they are written.
 *
 * The token goes in a header on purpose, never the address, so it can't end up in a log or a
 * browser's history. That rules out the browser's built-in EventSource (it can't set headers);
 * the page reads the stream with fetch instead.
 *
 * The connection closes after 'session.ended', when the session runs out of time, or after a
 * few minutes (the page reconnects with Last-Event-ID and misses nothing).
 *
 * Layers, in order: the switch (off → 404) → Origin allow-list → per-IP limit → a well-formed
 * id and token → the session (unknown id and wrong token are the same 404) → per-session limit →
 * a free stream slot (three per session, six per visitor, a hundred on this instance).
 *
 * HEAD is refused outright: Next would otherwise answer it by running GET and dropping the body,
 * which opens a stream nobody reads.
 */

const METHODS = "GET, OPTIONS";

function json(body: unknown, status: number, origin: string | null, extra: Record<string, string> = {}): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...demoCorsHeaders(origin, METHODS), ...extra } });
}

export function OPTIONS(request: Request): NextResponse {
  return new NextResponse(null, { status: 204, headers: demoCorsHeaders(request.headers.get("origin"), METHODS) });
}

export function HEAD(request: Request): NextResponse {
  return new NextResponse(null, { status: 405, headers: { Allow: METHODS, "Cache-Control": "no-store", ...demoCorsHeaders(request.headers.get("origin"), METHODS) } });
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  const origin = request.headers.get("origin");
  const cors = demoCorsHeaders(origin, METHODS);

  if (!liveDemoEnabled()) return json({ error: "Not found." }, 404, origin);
  if (!isAllowedDemoOrigin(origin)) return json({ error: "Origin not allowed." }, 403, origin);

  // Reconnecting every few minutes is normal; this only stops a loop.
  const ip = trustedClientIp(request);
  const perIp = await enforceRateLimit(request, {
    scope: "demo_stream_open",
    limit: 60,
    windowSeconds: 600,
    keyParts: [ip],
    responseHeaders: cors,
  });
  if (perIp) return perIp;

  const sessionId = context.params.sessionId;
  const token = bearerToken(request);
  if (!isDemoSessionId(sessionId) || !token) return json({ error: "Not found." }, 404, origin);

  let slot: DemoStreamSlot | null = null;
  try {
    const session = await findDemoSession(sessionId, token);
    if (!session) return json({ error: "Not found." }, 404, origin);

    const perSession = await enforceRateLimit(request, {
      scope: "demo_stream_open_session",
      limit: 120,
      windowSeconds: 600,
      keyParts: [session.id],
      responseHeaders: cors,
      logContext: { organizationId: session.organizationId, companyId: session.companyId },
    });
    if (perSession) return perSession;

    // The stream's nudge isn't known until the stream exists, so the slot holds a relay.
    let nudge: (() => void) | null = null;
    const taken = registerDemoStream(session.id, () => nudge?.(), { visitor: ip });
    if ("refused" in taken) {
      return json({ error: "Too many open connections. Try again shortly." }, 429, origin, { "Retry-After": "5" });
    }
    slot = taken;
    const held = taken;

    const url = new URL(request.url);
    const afterSeq = parseAfterSeq(request.headers.get("last-event-id") ?? url.searchParams.get("after"));
    const body = createDemoEventStream({
      source: {
        listAfter: (after, limit) => listDemoEventsAfter(session, after, limit),
        state: () => readDemoSessionState(session),
      },
      afterSeq,
      expiresAtMs: session.expiresAtMs,
      signal: request.signal,
      subscribe: (wake) => {
        nudge = wake;
        return () => {
          nudge = null;
        };
      },
      onClose: () => held.release(),
    });

    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        // no-transform: nothing between us and the browser may buffer or compress the stream.
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
        ...cors,
      },
    });
  } catch (err) {
    // A slot taken before the failure must not stay taken.
    slot?.release();
    const response = errorResponse(err, request);
    Object.entries(cors).forEach(([name, value]) => response.headers.set(name, value));
    return response;
  }
}
