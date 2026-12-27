#!/bin/bash
# Checks that Eventora works, and ends with an error if something needs attention:
#   sudo deploy/check.sh
# Runs every 15 minutes through deploy/systemd/eventora-check.timer.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
backups=${EVENTORA_BACKUP_DIR:-/var/backups/eventora}
encrypted=${EVENTORA_ENCRYPTED_DIR:-/var/backups/eventora-encrypted}
site=${EVENTORA_SITE-https://eventora.alibekkerimov.dev}
since=${EVENTORA_CHECK_SINCE:-15m}
failed=0
ok() { echo "ok    $*"; }
bad() { echo "FAIL  $*"; failed=1; }

if curl -fsS -m 8 -o /dev/null "http://127.0.0.1:${EVENTORA_PORT:-3001}/api/health/db"; then ok "application and database answer"; else bad "application or database does not answer"; fi
if [[ "$site" ]]; then
  if curl -fsS -m 10 -o /dev/null "$site/api/health"; then ok "$site answers"; else bad "$site does not answer (Nginx, certificate or DNS)"; fi
fi

for service in db app; do
  id=$(docker compose ps -aq "$service" 2> /dev/null)
  if [[ -z "$id" ]]; then bad "container $service does not exist"; continue; fi
  read -r state health oom restarts started <<< "$(docker inspect -f '{{.State.Status}} {{.State.Health.Status}} {{.State.OOMKilled}} {{.RestartCount}} {{.State.StartedAt}}' "$id")"
  line="container $service: $state, $health, $restarts automatic restarts, running since $started"
  if [[ "$state" == running && "$health" == healthy && "$oom" == false ]]; then ok "$line"; else bad "$line, out of memory: $oom"; fi
  docker stats --no-stream --format '      memory {{.MemUsage}}, processor {{.CPUPerc}}' "$id"
done

if log=$(docker compose logs --no-log-prefix --since "$since" app 2>&1); then
  errors=$(grep -c '"level":"error"' <<< "$log")
  if [[ "$errors" == 0 ]]; then ok "no application errors in the last $since"; else bad "$errors application errors in the last $since. See: docker compose logs --since $since app"; fi
else bad "the application log can't be read"; fi

used=$(df -P / | awk 'NR == 2 { print $5 + 0 }')
if (( used < 85 )); then ok "disk $used% full"; else bad "disk $used% full"; fi
if [[ -r /proc/meminfo ]]; then
  free=$(awk '/^MemTotal/ { t = $2 } /^MemAvailable/ { a = $2 } END { print int(a * 100 / t) }' /proc/meminfo)
  if (( free >= 10 )); then ok "server memory $free% available"; else bad "server memory only $free% available"; fi
fi

# One a day, plus two hours of tolerance.
recent=$(find "$backups" -maxdepth 1 -name 'eventora-*.dump' -mmin -1560 2> /dev/null | sort | tail -n 1)
if [[ "$recent" ]]; then ok "latest backup $(basename "$recent")"; else bad "no backup from the last 26 hours in $backups"; fi
if [[ -s "${EVENTORA_ENV_DIR:-/etc/eventora}/backup-recipient.txt" ]]; then
  if [[ "$(find "$encrypted" -maxdepth 1 -name 'eventora-*.dump.age' -mmin -1560 2> /dev/null)" ]]; then ok "encrypted copy ready to be fetched"; else bad "no encrypted copy from the last 26 hours in $encrypted"; fi
else echo "note  no encrypted copies are made yet. See deploy/RUNBOOK.md"; fi

# The nightly maintenance has two days of tolerance. Counts only.
overdue=$(docker compose exec -T db psql -X -q -A -t -U postgres -d eventora -c "SELECT
  (SELECT count(*) FROM \"User\" WHERE \"closureDueAt\" < now() AT TIME ZONE 'UTC' - interval '2 days')
  + (SELECT count(*) FROM \"EventComment\" WHERE content <> '' AND least(\"withdrawnAt\", \"hiddenAt\") < now() AT TIME ZONE 'UTC' - interval '92 days')
  + (SELECT count(*) FROM \"AuditLog\" WHERE \"createdAt\" < now() AT TIME ZONE 'UTC' - interval '12 months 2 days')" < /dev/null 2> /dev/null)
if [[ "$overdue" == 0 ]]; then ok "retention periods are applied"; else bad "retention is behind (${overdue:-unknown} records). See: journalctl -u eventora-retention"; fi
# restore.sh keeps the replaced database. It holds personal data too, so it may not stay longer than a backup.
limit=$(( $(date +%s) - 30 * 86400 ))
limit=$(date -u -d "@$limit" +%Y%m%d 2> /dev/null || date -u -r "$limit" +%Y%m%d)
old=$(docker compose exec -T db psql -X -q -A -t -U postgres -d postgres -c "SELECT datname FROM pg_database WHERE datname LIKE 'eventora\_before\_%' AND substr(datname, 17, 8) < '$limit'" < /dev/null 2> /dev/null)
[[ -z "$old" ]] || bad "a replaced database is older than 30 days: $old"
exit "$failed"
