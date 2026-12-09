import { NextResponse } from "next/server";
import { z } from "zod";

import { DEFAULT_VOICE_NAME } from "@/server/agent/profile";
import { isAIConfigured } from "@/server/ai/claude";
import { errorResponse } from "@/server/api/route";
import { runPreviewBuild, takeBuildSlot } from "@/server/services/demo-sessions/build";
import { countBuildsSince, countSessionBuilds, findReusableBuild, insertBuild } from "@/server/services/demo-sessions/build-store";
import { DEMO_BUILD_REUSE_MS, DEMO_BUILD_TIMEOUT_MS, DEMO_BUILDS_PER_SESSION, demoBuildDailyCap, isAllowedDemoOrigin, practiceChatsEnabled, previewBuildsEnabled } from "@/server/services/demo-sessions/config";
import { PRACTICE_TIMEOUT_MS } from "@/server/services/demo-sessions/practice";
import { bearerToken, demoCorsHeaders, readJsonCapped } from "@/server/services/demo-sessions/http";
import { findDemoSession, isDemoSessionId } from "@/server/services/demo-sessions/store";
import { checkPreviewWebsite } from "@/server/services/demo-sessions/website";
import { enforceRateLimit, trustedClientIp } from "@/server/services/rate-limit";
import { verifyTurnstile } from "@/server/services/turnstile";

export const dynamic = "force-dynamic";

interface RouteContext {
  params: { sessionId: string };
}

/**
 * Start a preview build in a live demo session (docs/live-demo.md, "Preview builds"): read the
 * visitor's website and write their agent card. The answer says only that it started; what it
 * finds arrives on the session's event stream (build.started … build.card, or build.failed).
 *
 *   POST Authorization: Bearer <token>            (the session's token)
 *        { website: "acme.ca", turnstileToken }
 *     → 202 { data: { status: "started", site: "acme.ca", reused: false } }
 *
 * A build is the one thing in a session that spends money before anyone has paid (two model
 * calls), so every refusal below comes before any of it is spent. In order:
 *   1. the switches (EVERDOER_LIVE_DEMO_ENABLED and EVERDOER_LIVE_DEMO_BUILDS; off → 404)
 *   2. Origin allow-list
 *   3. a loose per-visitor limit on this route (stops a loop; it is not the build limit)
 *   4. a well-formed id and token → the session (unknown id and wrong token are the same 404),
 *      which must still be open
 *   5. body cap → zod → the address (their own website: public, no social or listing pages)
 *   6. the model and the bot check must both be configured (a build never runs unguarded)
 *   7. three builds per session
 *   8. the bot check must really pass (Turnstile verified by Cloudflare; a skipped or
 *      unreachable check is not a pass here)
 *   9. five builds an hour per visitor
 *  10. a card built for the same address in the last ten minutes is shown again (costs nothing)
 *  11. otherwise the daily cap, everyone together (DEMO_BUILD_DAILY_CAP; unknown = refuse)
 *  12. a free build slot on this instance
 *  13. one build at a time per session (decided by the database)
 * Then the build runs in this process; the route does not wait for it.
 *
 * Every refusal carries `code` beside `error`, so the page can say the right thing.
 */

const MAX_BODY_BYTES = 6_000;
const METHODS = "POST, OPTIONS";
const SLOT_BACKSTOP_MS = 60_000;

const bodySchema = z.object({
  website: z.string().min(1).max(600),
  turnstileToken: z.string().min(1).max(4_000).optional(),
});

function json(body: unknown, status: number, origin: string | null, extra: Record<string, string> = {}): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...demoCorsHeaders(origin, METHODS), ...extra } });
}

function refuse(status: number, code: string, error: string, origin: string | null, extra: Record<string, string> = {}): NextResponse {
  return json({ error, code }, status, origin, extra);
}

const UNAVAILABLE = `The preview isn't available right now. Ask ${DEFAULT_VOICE_NAME} to call you instead.`;

export function OPTIONS(request: Request): NextResponse {
  return new NextResponse(null, { status: 204, headers: demoCorsHeaders(request.headers.get("origin"), METHODS) });
}

export async function POST(request: Request, context: RouteContext): Promise<NextResponse> {
  const origin = request.headers.get("origin");
  const cors = demoCorsHeaders(origin, METHODS);

  // (1) Off unless both switches are on: nothing is read or written.
  if (!previewBuildsEnabled()) return json({ error: "Not found." }, 404, origin);

  // (2) A browser on some other website can't start builds here.
  if (!isAllowedDemoOrigin(origin)) return refuse(403, "origin", "Origin not allowed.", origin);

  // (3) Loose, and before anything else is looked up.
  const ip = trustedClientIp(request);
  const perIp = await enforceRateLimit(request, { scope: "demo_build_route", limit: 30, windowSeconds: 600, keyParts: [ip], responseHeaders: cors });
  if (perIp) return perIp;

  // (4) The session this visitor holds.
  const sessionId = context.params.sessionId;
  const token = bearerToken(request);
  if (!isDemoSessionId(sessionId) || !token) return json({ error: "Not found." }, 404, origin);

  let release: (() => void) | null = null;
  try {
    const session = await findDemoSession(sessionId, token);
    if (!session) return json({ error: "Not found." }, 404, origin);
    if (session.status !== "open" || session.expiresAtMs <= Date.now()) {
      return refuse(409, "session_ended", "This session has ended. Reload the page to start again.", origin);
    }
    const logContext = { organizationId: session.organizationId, companyId: session.companyId };

    // (5) A small JSON body, and an address we are willing to read.
    const body = await readJsonCapped(request, MAX_BODY_BYTES);
    if (body.ok === false) {
      return body.reason === "too_large" ? refuse(413, "too_large", "Request too large.", origin) : refuse(400, "invalid", "Invalid JSON.", origin);
    }
    const parsed = bodySchema.safeParse(body.value);
    if (!parsed.success) return refuse(400, "invalid", "Enter your website address, like yourbusiness.ca.", origin);
    const site = checkPreviewWebsite(parsed.data.website);
    if (site.ok === false) return refuse(400, site.code === "invalid" ? "invalid_website" : site.code, site.error, origin);

    // (6) Never unguarded: without the model there is nothing to run, and without the bot
    // check's secret the check below would be skipped.
    if (!isAIConfigured() || !process.env.TURNSTILE_SECRET_KEY) {
      console.warn("[demo-builds] refused: ANTHROPIC_API_KEY and TURNSTILE_SECRET_KEY must both be set for preview builds.");
      return refuse(503, "unavailable", UNAVAILABLE, origin);
    }

    // (7) A session's own allowance. Checked before the bot check so a visitor who has used
    // it isn't asked to prove anything first.
    if ((await countSessionBuilds(session)) >= DEMO_BUILDS_PER_SESSION) {
      return refuse(429, "session_limit", `That's as many previews as one visit gets. Ask ${DEFAULT_VOICE_NAME} to call you, or start your setup.`, origin);
    }

    // (8) A real pass. verifyTurnstile lets a form through when Cloudflare can't be reached
    // (`degraded`); a build doesn't accept that.
    const turnstile = await verifyTurnstile(request, parsed.data.turnstileToken);
    if (!turnstile.ok) return refuse(403, "challenge_failed", "We couldn't confirm you're not a robot. Try again.", origin);
    if (turnstile.degraded) return refuse(503, "challenge_unavailable", "We couldn't run the robot check just now. Try again in a moment.", origin, { "Retry-After": "10" });

    // (9) Builds this visitor has started (only requests that got this far count).
    const perVisitor = await enforceRateLimit(request, {
      scope: "demo_build_start",
      limit: 5,
      windowSeconds: 3600,
      keyParts: [ip],
      responseHeaders: cors,
      logContext,
    });
    if (perVisitor) return perVisitor;

    // (10) The same address, built in the last few minutes: show that card again.
    const nowMs = Date.now();
    const practising = practiceChatsEnabled();
    const reusable = await findReusableBuild(site, new Date(nowMs - DEMO_BUILD_REUSE_MS).toISOString(), { withTests: practising }).catch((err: unknown) => {
      console.error("[demo-builds] reuse lookup failed (building fresh):", err instanceof Error ? err.message : err);
      return null;
    });

    // (11) Everyone's builds in the last 24 hours. If we can't count, we don't build.
    if (!reusable) {
      const cap = demoBuildDailyCap();
      const today =
        cap > 0
          ? await countBuildsSince(new Date(nowMs - 86_400_000).toISOString()).catch((err: unknown) => {
              console.error("[demo-builds] the daily count could not be read (refusing):", err instanceof Error ? err.message : err);
              return null;
            })
          : 0;
      if (today === null || today >= cap) {
        if (today !== null) console.warn(`[demo-builds] refused: daily cap reached (${today} of ${cap}).`);
        return refuse(503, "daily_limit", `We've built a lot of previews today. Ask ${DEFAULT_VOICE_NAME} to call you instead, or try again tomorrow.`, origin);
      }
    }

    // (12) Room on this instance.
    release = takeBuildSlot();
    if (!release) return refuse(503, "busy", "A lot of previews are being built right now. Try again in a minute.", origin, { "Retry-After": "30" });

    // (13) One at a time per session.
    const inserted = await insertBuild(session, { website: site.website, siteKey: site.siteKey, reusedFrom: reusable?.id ?? null });
    if (inserted === "active") return refuse(409, "build_running", "Your preview is already being built.", origin);

    // The build itself: not awaited. runPreviewBuild never throws; the slot is given back when
    // it ends, or a minute after its time limit if it somehow hasn't (a database that hangs
    // must not use up this instance's slots for good).
    const slot = release;
    release = null;
    const backstop = setTimeout(slot, DEMO_BUILD_TIMEOUT_MS + SLOT_BACKSTOP_MS + (practising ? PRACTICE_TIMEOUT_MS : 0));
    backstop.unref?.();
    void runPreviewBuild({
      buildId: inserted.id,
      session: { id: session.id, organizationId: session.organizationId, companyId: session.companyId },
      website: site.website,
      ...(reusable ? { reuse: { card: reusable.card, tests: reusable.tests } } : {}),
    })
      .catch((err: unknown) => console.error("[demo-builds] runner failed:", err instanceof Error ? err.message : err))
      .finally(() => {
        clearTimeout(backstop);
        slot();
      });

    return json({ data: { status: "started", site: site.siteKey, reused: Boolean(reusable) } }, 202, origin);
  } catch (err) {
    const response = errorResponse(err, request);
    Object.entries(cors).forEach(([name, value]) => response.headers.set(name, value));
    return response;
  } finally {
    // A slot taken for a build that never started must not stay taken.
    release?.();
  }
}
