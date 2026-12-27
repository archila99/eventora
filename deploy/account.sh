#!/bin/bash
# Answers requests about personal data: closes, erases, copies or corrects an account, or removes text that names somebody. Asks for everything it needs:
#   sudo deploy/account.sh
# You sign in with your Eventora administrator account. See "Requests about personal data" in deploy/RUNBOOK.md.
set -euo pipefail
cd "$(dirname "$0")/.."
result=0
# Copies for people who asked for their data. Only root can read them, and retention.sh deletes them after a week.
exports=${EVENTORA_EXPORT_DIR:-/var/lib/eventora/exports}
mkdir -p "$exports"
chmod 700 "$exports"
# Runs as the user who started this script, who therefore owns the copy. The container has no other rights and no network but the database's.
docker compose run --rm --user "$(id -u):$(id -g)" --volume "$exports:/exports" -e ACCOUNT_EXPORT_DIR=/exports maintenance node dist/cli/account.js || result=$?
# Also after a failure: what was erased must be on record.
deploy/erasures.sh
exit "$result"
