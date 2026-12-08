#!/usr/bin/env bash
# Live demo sessions (docs/live-demo.md) end to end (scripts/e2e-dfy/live-demo.ts). Fresh stack
# (start.sh) on its own ports / data dirs (571xx, /var/tmp/e2e-ld …) with the live demo switched
# ON for a seeded "Everdoer" company, then the driver.
#   scripts/e2e-dfy/live-demo.sh                    # start + run (exit 0 = all pass)
#   E2E_SKIP_START=1 scripts/e2e-dfy/live-demo.sh   # re-run the driver only (rate-limit counts accumulate)
#   E2E_STOP=1 scripts/e2e-dfy/live-demo.sh         # stop the stack afterwards
set -euo pipefail
cd "$(dirname "$0")/../.."
export E2E_PGPORT="${E2E_PGPORT:-57134}"
export E2E_POSTGREST_PORT="${E2E_POSTGREST_PORT:-57135}"
export E2E_FAKES_PORT="${E2E_FAKES_PORT:-57136}"
export E2E_VITE_PORT="${E2E_VITE_PORT:-57137}"
export E2E_NEXT_PORT="${E2E_NEXT_PORT:-57138}"
export E2E_GATEWAY_PORT="${E2E_GATEWAY_PORT:-57139}"
export E2E_ROOT="${E2E_ROOT:-/var/tmp/e2e-ld}"
export E2E_PGDATA="${E2E_PGDATA:-/var/tmp/e2epg-ld/data}"
export E2E_PGSOCK="${E2E_PGSOCK:-/var/tmp/e2esock-ld}"
export E2E_CLOCK_FILE="${E2E_CLOCK_FILE:-/var/tmp/e2e-faketime-ld}"
# The switch this run proves (off in production until it is set on the web service), and the
# company the sessions belong to (the driver seeds it under this id).
export EVERDOER_LIVE_DEMO_ENABLED=1
# Preview builds have their own switch: this run leaves it off and checks the route answers 404
# (live-demo-build.sh is the run with it on).
export EVERDOER_LIVE_DEMO_BUILDS=
export EVERDOER_CALLBACK_COMPANY_ID="${EVERDOER_CALLBACK_COMPANY_ID:-e2e0d000-0000-4000-8000-0000000000c1}"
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
env $FAKETIME_ENV npx tsx scripts/e2e-dfy/live-demo.ts || status=$?
[ "${E2E_STOP:-0}" = 1 ] && scripts/e2e-dfy/stop.sh
exit $status
