import { NextResponse } from "next/server";

import { runDemoScreenTool } from "@/server/services/demo-sessions/screen";
import { readRetellFunctionRequest } from "@/server/services/retell/functions";

export const dynamic = "force-dynamic";

/**
 * POST /api/retell/functions/demo-screen — Everly's two tools for a visitor's page on
 * Everdoer's own demo call-back (docs/live-demo.md → "Everly and the page"): `show_on_screen`
 * and `preview_status`, picked by the `name` Retell sends. Gate: the shared function secret.
 *
 * Which page is decided by the call, not the model: the session is the one that asked for the
 * queued call named in Retell's trusted `call.metadata` (set by us when we placed it). A call
 * with no session behind it gets "there is no page". Always answers 200 with a `note` for the
 * assistant (Retell hands any status to the model).
 */
export async function POST(request: Request): Promise<NextResponse> {
  const guard = await readRetellFunctionRequest<Record<string, unknown>>(request, "demo-screen");
  if ("response" in guard) return guard.response;
  const { name, args, call } = guard.data;
  return NextResponse.json(await runDemoScreenTool({ name, args: args && typeof args === "object" ? args : {}, salesCallId: call.salesCallId ?? null }), { status: 200 });
}
