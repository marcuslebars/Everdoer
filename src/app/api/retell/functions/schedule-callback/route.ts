import { NextResponse } from "next/server";

import { readRetellFunctionRequest } from "@/server/services/retell/functions";
import { requestCallbackForCall } from "@/server/services/sales-calls/callback-request";

export const dynamic = "force-dynamic";

/**
 * POST /api/retell/functions/schedule-callback — the sales agent's `schedule_callback` tool
 * (docs/sales-calls.md → "Call backs they ask for"): the person asked to be called another time.
 * Gate: the shared function secret.
 *
 * Which call is decided by the call, not the model: the queued call named in Retell's trusted
 * `call.metadata` (set by us when we placed it). The time is written on that call; the call back
 * itself is queued when the call ends. Always answers 200 with a `note` for the assistant.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const guard = await readRetellFunctionRequest<Record<string, unknown>>(request, "schedule-callback");
  if ("response" in guard) return guard.response;
  const { args, call } = guard.data;
  const answer = await requestCallbackForCall({ salesCallId: call.salesCallId ?? null, args: args && typeof args === "object" ? args : {} });
  return NextResponse.json(answer, { status: 200 });
}
