/**
 * The call joins the session (docs/live-demo.md → "The call"): when a visitor with a demo session
 * asks Everly to call, the call's state is written to that session's events, so their page can
 * show "ringing", "on the call" and "ended", or say why the call wasn't placed.
 *
 * Everything here is best-effort and never throws: a call is never delayed, failed or changed
 * because the page couldn't be told. The session is found from the queued call's id, which the
 * server set when it placed the call. It never comes from the visitor or from the model.
 *
 * The sentences are written for the visitor. The owner-facing lines placeSalesCall returns
 * ("Didn't call Sam - …") are never shown to them.
 */
import type { PlaceSalesCallResult } from "@/server/services/sales-calls/queue";

import { liveDemoEnabled } from "./config";
import type { DemoCallState } from "./events";
import { appendDemoEvent, endDemoSession, findDemoSession, findDemoSessionForCall, type StoreDeps } from "./store";

type Env = Record<string, string | undefined>;

/**
 * Is there a visitor's page behind this call (an open session that asked for it)? Decides
 * whether the call's prompt tells Everly about their screen. Never throws: no is the safe answer.
 */
export async function demoCallHasPage(salesCallId: string, deps: StoreDeps & { env?: Env } = {}): Promise<boolean> {
  if (!liveDemoEnabled(deps.env ?? process.env)) return false;
  try {
    return (await findDemoSessionForCall(salesCallId, deps)) !== null;
  } catch (err) {
    console.error(`[demo-call] page lookup failed: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

export interface VerifiedDemoSession {
  id: string;
  organizationId: string;
  companyId: string;
}

/**
 * The live-demo session a form submission came from, or null. Used only when the live demo is
 * on, the form belongs to the company the sessions belong to (EVERDOER_CALLBACK_COMPANY_ID), the
 * token matches the stored one and the session is still open. Never throws and never fails a
 * submission: anything else is simply not used, and the lead and the call go ahead as always.
 */
export async function verifiedDemoSession(
  sessionId: string | undefined,
  token: string | undefined,
  form: { organizationId: string; companyId: string | null },
  deps: StoreDeps & { env?: Env; nowMs?: number } = {},
): Promise<VerifiedDemoSession | null> {
  const env = deps.env ?? process.env;
  if (!sessionId || !token || !form.companyId || !liveDemoEnabled(env)) return null;
  if (env.EVERDOER_CALLBACK_COMPANY_ID?.trim().toLowerCase() !== form.companyId.toLowerCase()) return null;
  try {
    const session = await findDemoSession(sessionId, token, deps);
    if (!session || session.status !== "open" || session.expiresAtMs <= (deps.nowMs ?? Date.now())) return null;
    if (session.organizationId !== form.organizationId || session.companyId !== form.companyId) return null;
    return { id: session.id, organizationId: session.organizationId, companyId: session.companyId };
  } catch (err) {
    console.error("[demo-sessions] session check for a form failed:", err instanceof Error ? err.message : err);
    return null;
  }
}

export const CALL_NOT_PLACED = {
  /** Outside calling hours, or today's limit on calls is reached: it is queued for the next opening. */
  later: "Everly can't call this minute. She'll call you when calling hours next open.",
  /** The number can't be called (it asked not to be, or it isn't one we can dial). */
  never: "Everly isn't able to call that number.",
  /** Something went wrong placing it. */
  failed: "Everly couldn't place that call just now. Try again in a few minutes.",
  /** Calls are switched off for now. */
  off: "Everly isn't taking call requests right now.",
  /** A call to this number is already on its way. */
  already: "Everly is already set to call that number.",
} as const;

export interface CallPlacement {
  state: Extract<DemoCallState, "ringing" | "not_placed">;
  reason?: string;
}

/** What the visitor is told about a call that was just queued and tried. PURE. */
export function callPlacement(result: Pick<PlaceSalesCallResult, "status"> | null): CallPlacement {
  switch (result?.status) {
    case "placed":
      return { state: "ringing" };
    case "deferred":
      return { state: "not_placed", reason: CALL_NOT_PLACED.later };
    case "skipped":
      return { state: "not_placed", reason: CALL_NOT_PLACED.never };
    case "already":
      return { state: "not_placed", reason: CALL_NOT_PLACED.already };
    default:
      return { state: "not_placed", reason: CALL_NOT_PLACED.failed };
  }
}

/**
 * Tell the page of the session that asked for this call where the call has got to. A call no
 * session asked for (every call but the few made from the live demo) costs one indexed lookup
 * and writes nothing. When the call is over, the session ends with it. Never throws.
 */
export async function noteDemoCallState(salesCallId: string | null | undefined, state: DemoCallState, reason?: string, deps: StoreDeps & { env?: Env } = {}): Promise<boolean> {
  if (!salesCallId || !liveDemoEnabled(deps.env ?? process.env)) return false;
  try {
    const sessionId = await findDemoSessionForCall(salesCallId, deps);
    if (!sessionId) return false;
    const written = await appendDemoEvent(sessionId, "call.state", reason ? { state, reason } : { state }, deps);
    if (state === "ended") await endDemoSession(sessionId, "call_ended", deps);
    return written.ok;
  } catch (err) {
    console.error("[demo-sessions] call state not written:", err instanceof Error ? err.message : err);
    return false;
  }
}
