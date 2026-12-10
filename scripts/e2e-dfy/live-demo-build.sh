#!/usr/bin/env bash
# Preview builds (docs/live-demo.md, "Preview builds") end to end (scripts/e2e-dfy/live-demo-build.ts).
# Fresh stack (start.sh) on the live-demo ports (571xx) with its own data dirs (/var/tmp/e2e-ldb …),
# the live demo AND its preview builds switched ON for a seeded "Everdoer" company, a Turnstile
# secret (verified by the harness's fake Cloudflare) and a small daily cap, then the driver.
#   scripts/e2e-dfy/live-demo-build.sh                    # start + run (exit 0 = all pass)
#   E2E_SKIP_START=1 scripts/e2e-dfy/live-demo-build.sh   # re-run the driver only (rate-limit counts accumulate)
#   E2E_STOP=1 scripts/e2e-dfy/live-demo-build.sh         # stop the stack afterwards
set -euo pipefail
cd "$(dirname "$0")/../.."
export E2E_PGPORT="${E2E_PGPORT:-57134}"
export E2E_POSTGREST_PORT="${E2E_POSTGREST_PORT:-57135}"
export E2E_FAKES_PORT="${E2E_FAKES_PORT:-57136}"
export E2E_VITE_PORT="${E2E_VITE_PORT:-57137}"
export E2E_NEXT_PORT="${E2E_NEXT_PORT:-57138}"
export E2E_GATEWAY_PORT="${E2E_GATEWAY_PORT:-57139}"
export E2E_ROOT="${E2E_ROOT:-/var/tmp/e2e-ldb}"
export E2E_PGDATA="${E2E_PGDATA:-/var/tmp/e2epg-ldb/data}"
export E2E_PGSOCK="${E2E_PGSOCK:-/var/tmp/e2esock-ldb}"
export E2E_CLOCK_FILE="${E2E_CLOCK_FILE:-/var/tmp/e2e-faketime-ldb}"
# Both switches this run proves (off in production until they are set on the web service), the
# company the sessions belong to (the driver seeds it under this id), the bot check's secret
# (builds refuse to run without one) and its site key (without one the config route offers no
# preview), and a daily cap small enough to reach.
export EVERDOER_LIVE_DEMO_ENABLED=1
export EVERDOER_LIVE_DEMO_BUILDS=1
export EVERDOER_CALLBACK_COMPANY_ID="${EVERDOER_CALLBACK_COMPANY_ID:-e2e0d000-0000-4000-8000-0000000000c1}"
export TURNSTILE_SECRET_KEY="e2e-turnstile-secret"
export TURNSTILE_SITE_KEY="e2e-turnstile-site-key"
export DEMO_BUILD_DAILY_CAP="${DEMO_BUILD_DAILY_CAP:-40}"
# Sites that draw themselves in the browser are opened with Cloudflare Browser Run (render.ts);
# api.cloudflare.com is the harness's fake.
export CF_BROWSER_ACCOUNT_ID="0123456789abcdef0123456789abcdef"
export CF_BROWSER_API_TOKEN="e2e-cf-browser-token"
# "Have Everly call me" from a page with a session (docs/live-demo.md → "The call"): outbound
# calls go to the Retell fake, and the driver signs call_started / call_ended the way Retell does.
export RETELL_OUTBOUND_ENABLED=1
export RETELL_FROM_NUMBER="+12495550100"
export RETELL_SALES_AGENT_ID="agent_e2e_sales"
# Everly's screen tools (docs/live-demo.md → "Everly and the page"): the driver calls the tool
# route the way Retell does, with the shared function secret.
export RETELL_INTAKE_ENABLED=1
export RETELL_FUNCTION_SECRET="e2e-retell-fn-secret"
port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
if [ "${E2E_SKIP_START:-0}" != 1 ]; then
  scripts/e2e-dfy/stop.sh >/dev/null 2>&1 || true
  for _ in $(seq 1 30); do
    busy=0
    for p in "$E2E_POSTGREST_PORT" "$E2E_FAKES_PORT" "$E2E_VITE_PORT" "$E2E_NEXT_PORT" "$E2E_GATEWAY_PORT"; do port_busy "$p" && busy=1; done
    [ $busy = 0 ] && break
    sleep 1
  done
  rm -rf "$E2E_ROOT/storage"
  scripts/e2e-dfy/start.sh
fi
source scripts/e2e-dfy/env.sh
status=0
env $FAKETIME_ENV npx tsx scripts/e2e-dfy/live-demo-build.ts || status=$?
[ "${E2E_STOP:-0}" = 1 ] && scripts/e2e-dfy/stop.sh
exit $status
