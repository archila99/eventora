#!/bin/bash
# Closes or erases an account, or finds and removes text that names somebody. Asks for everything it needs:
#   sudo deploy/account.sh
# You sign in with your Eventora administrator account. See "Closing and erasing accounts" in deploy/RUNBOOK.md.
set -euo pipefail
cd "$(dirname "$0")/.."
result=0
docker compose run --rm maintenance node dist/cli/account.js || result=$?
# Also after a failure: what was erased must be on record.
deploy/erasures.sh
exit "$result"
