import { NextResponse } from "next/server";

import { demoTurnstileSiteKey, isAllowedDemoOrigin, liveDemoEnabled, previewOffered } from "@/server/services/demo-sessions/config";
import { demoCorsHeaders } from "@/server/services/demo-sessions/http";

export const dynamic = "force-dynamic";

/**
 * What the live demo offers right now (docs/live-demo.md → "The routes"). A page on everdoer.com
 * asks once, when it loads, so it can leave out a live part that is switched off instead of
 * showing a box that fails on the first tap. No login.
 *
 *   GET → 200 { data: { preview: { turnstileSiteKey } | null } }
 *         404 when the live demo is off: hide every live part
 *
 * `preview` is null when a preview build would be refused for everyone (its switch is off, a
 * key it needs isn't set, or there is no site key for the page's bot check). When it is offered
 * it carries the one thing the page needs first: the bot check's site key.
 *
 * It reads the environment and nothing else: no database, no session, no AI. That is why it has
 * no rate limit (the shared limiter is a database call, which would be the only cost here) and
 * why a browser may keep the answer for a minute. Nothing it says is secret: the site key is
 * printed in every page that shows the check, and the secret that pairs with it never leaves
 * the server.
 *
 * Layers: the switch (EVERDOER_LIVE_DEMO_ENABLED; off → 404) → Origin allow-list
 * (EVERDOER_SITE_ORIGINS) → the answer.
 */

const METHODS = "GET, OPTIONS";

function json(body: unknown, status: number, origin: string | null, cacheControl: string): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": cacheControl, ...demoCorsHeaders(origin, METHODS) } });
}

export function OPTIONS(request: Request): NextResponse {
  return new NextResponse(null, { status: 204, headers: demoCorsHeaders(request.headers.get("origin"), METHODS) });
}

export function GET(request: Request): NextResponse {
  const origin = request.headers.get("origin");

  // (1) Off unless switched on.
  if (!liveDemoEnabled()) return json({ error: "Not found." }, 404, origin, "no-store");

  // (2) A browser on some other website learns nothing here.
  if (!isAllowedDemoOrigin(origin)) return json({ error: "Origin not allowed." }, 403, origin, "no-store");

  // (3) What is on. The key goes out only with an offer it is for.
  const preview = previewOffered() ? { turnstileSiteKey: demoTurnstileSiteKey() } : null;
  return json({ data: { preview } }, 200, origin, "public, max-age=60");
}
