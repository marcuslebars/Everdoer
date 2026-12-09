#!/usr/bin/env bash
# Practice chats after a preview build (docs/live-demo.md, "Practice chats") end to end: the
# preview-build stack (live-demo-build.sh) with EVERDOER_LIVE_DEMO_TESTS=1, and the driver's
# practice run (live-demo-build.ts → practiceMain). The receptionist, the caller and the grader
# are the harness's fakes. Kept apart from live-demo-build.sh, which proves a build is unchanged
# while the chats are switched off.
#   scripts/e2e-dfy/live-demo-practice.sh                    # start + run (exit 0 = all pass)
#   E2E_SKIP_START=1 scripts/e2e-dfy/live-demo-practice.sh   # re-run the driver only
#   E2E_STOP=1 scripts/e2e-dfy/live-demo-practice.sh         # stop the stack afterwards
set -euo pipefail
cd "$(dirname "$0")/../.."
export EVERDOER_LIVE_DEMO_TESTS=1
export E2E_PRACTICE=1
exec scripts/e2e-dfy/live-demo-build.sh
