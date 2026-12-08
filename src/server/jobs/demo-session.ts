/**
 * Operator tool for live demo sessions (docs/live-demo.md): open one, write an event to it by
 * hand, end it, and clear out old ones. It is how you check the stream end to end before any
 * page uses it, and how you drive a page's "follow" mode from a terminal.
 *
 *   npm run job:demo-session                          # is it switched on? whose sessions? how many?
 *   npm run job:demo-session -- --open                # open a session; prints its id, token and a curl line
 *   npm run job:demo-session -- --emit <sessionId> screen.show section=pricing label="Plans and prices"
 *   npm run job:demo-session -- --end <sessionId>     # end it (the stream closes)
 *   npm run job:demo-session -- --purge               # how many sessions are past retention (dry run)
 *   npm run job:demo-session -- --purge --apply       # delete them
 *
 * Event fields are key=value pairs (works the same in PowerShell and bash); a single JSON object
 * is accepted too. Needs the service-role Supabase env and EVERDOER_CALLBACK_COMPANY_ID. It talks
 * to the database directly, so it works whether or not EVERDOER_LIVE_DEMO_ENABLED is set: that
 * switch only guards the public routes.
 */
import { demoSessionRetentionDays, demoSessionTtlMs, liveDemoEnabled } from "@/server/services/demo-sessions/config";
import { DEMO_PRODUCER_EVENT_TYPES, isDemoProducerEventType, parseEventFields } from "@/server/services/demo-sessions/events";
import { appendDemoEvent, createDemoSession, endDemoSession, isDemoSessionId, purgeDemoSessions, resolveDemoOwner } from "@/server/services/demo-sessions/store";
import { createSupabaseAdminClient } from "@/server/supabase/admin";

const TAG = "[demo-session]";

function valueAfter(flag: string): string[] {
  const at = process.argv.indexOf(flag);
  if (at < 0) return [];
  const rest = process.argv.slice(at + 1);
  const end = rest.findIndex((a) => a.startsWith("--"));
  return end < 0 ? rest : rest.slice(0, end);
}

async function main(): Promise<number> {
  const admin = createSupabaseAdminClient();
  const has = (flag: string): boolean => process.argv.includes(flag);

  if (has("--open")) {
    const source = valueAfter("--source")[0] ?? "operator";
    const session = await createDemoSession({ source }, { admin });
    if (!session) {
      console.error(`${TAG} no Everdoer company: set EVERDOER_CALLBACK_COMPANY_ID (npm run job:everdoer-callback-setup prints it).`);
      return 1;
    }
    const base = (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
    console.log(`${TAG} opened ${session.id} (until ${session.expiresAt})`);
    console.log(`token: ${session.token}`);
    console.log("");
    console.log("Watch it (leave this running in another terminal):");
    console.log(`  curl -N -H "Authorization: Bearer ${session.token}" ${base}/api/public/demo/sessions/${session.id}/events`);
    console.log("Then write an event:");
    console.log(`  npm run job:demo-session -- --emit ${session.id} screen.show section=pricing label="Plans and prices"`);
    if (!liveDemoEnabled()) console.log(`\n(EVERDOER_LIVE_DEMO_ENABLED is not 1 here: the public route above answers 404 until it is set on the web service.)`);
    return 0;
  }

  if (has("--emit")) {
    const [sessionId, type, ...fields] = valueAfter("--emit");
    if (!isDemoSessionId(sessionId) || !isDemoProducerEventType(type)) {
      console.error(`${TAG} usage: --emit <sessionId> <type> key=value …   (types: ${DEMO_PRODUCER_EVENT_TYPES.join(", ")})`);
      return 1;
    }
    const payload = parseEventFields(fields);
    if (!payload) {
      console.error(`${TAG} couldn't read the fields: use key=value pairs, or one JSON object.`);
      return 1;
    }
    const result = await appendDemoEvent(sessionId, type, payload, { admin });
    if (result.ok === false) {
      console.error(
        result.reason === "closed"
          ? `${TAG} nothing written: that session is unknown, ended, out of time or full.`
          : `${TAG} refused (${result.reason}${result.detail ? `: ${result.detail}` : ""}).`,
      );
      return 1;
    }
    console.log(`${TAG} wrote event ${result.seq} (${type}) to ${sessionId}`);
    return 0;
  }

  if (has("--end")) {
    const [sessionId, reason] = valueAfter("--end");
    if (!isDemoSessionId(sessionId)) {
      console.error(`${TAG} usage: --end <sessionId> [reason]`);
      return 1;
    }
    const seq = await endDemoSession(sessionId, reason ?? "operator", { admin });
    console.log(seq === null ? `${TAG} nothing to end: unknown session, or already ended.` : `${TAG} ended ${sessionId} (event ${seq})`);
    return seq === null ? 1 : 0;
  }

  if (has("--purge")) {
    const apply = has("--apply");
    const days = demoSessionRetentionDays();
    let total = 0;
    // A bounded batch per call: keep going until a batch comes back short.
    for (let round = 0; round < 50; round++) {
      const n = await purgeDemoSessions(admin, Date.now(), { dryRun: !apply, batch: 200 });
      total += n;
      if (!apply || n < 200) break;
    }
    console.log(
      apply
        ? `${TAG} deleted ${total} session(s) that expired more than ${days} day(s) ago.`
        : `${TAG} ${total === 200 ? "200 or more" : total} session(s) expired more than ${days} day(s) ago.\n(dry run: pass --apply to delete them)`,
    );
    return 0;
  }

  // No flag: say where things stand.
  const owner = await resolveDemoOwner(admin);
  console.log(`${TAG} public routes: ${liveDemoEnabled() ? "ON" : "off (EVERDOER_LIVE_DEMO_ENABLED is not 1, or EVERDOER_CALLBACK_COMPANY_ID is unset)"}`);
  console.log(`${TAG} sessions belong to: ${owner ? `company ${owner.companyId} (org ${owner.organizationId})` : "nobody: EVERDOER_CALLBACK_COMPANY_ID is unset or names no company"}`);
  console.log(`${TAG} a session stays open ${Math.round(demoSessionTtlMs() / 60_000)} min; kept ${demoSessionRetentionDays()} day(s) after that`);
  if (owner) {
    const nowIso = new Date().toISOString();
    const open = await admin.from("demo_sessions").select("id", { count: "exact", head: true }).eq("organization_id", owner.organizationId).eq("status", "open").gt("expires_at", nowIso);
    const all = await admin.from("demo_sessions").select("id", { count: "exact", head: true }).eq("organization_id", owner.organizationId);
    if (open.error || all.error) throw new Error(`count failed: ${(open.error ?? all.error)?.message}`);
    console.log(`${TAG} sessions: ${open.count ?? 0} open now, ${all.count ?? 0} on file`);
  }
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`${TAG} FAILED:`, err instanceof Error ? err.message : err);
    process.exit(1);
  });
