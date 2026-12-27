#!/bin/bash
# Applies the retention periods. Run every night by deploy/systemd/eventora-retention.timer:
#   sudo deploy/retention.sh
# Accounts that are due, old comment text and old audit records are handled by a short-lived container, which alone holds
# the rights for it. Doing it twice is harmless. Then container logs that are too old are deleted.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
result=0
docker compose run --rm -T maintenance || result=$?
deploy/erasures.sh
# Copies that deploy/account.sh made for people who asked for their data.
exports=${EVENTORA_EXPORT_DIR:-/var/lib/eventora/exports}
if [[ -d "$exports" ]]; then find "$exports" -maxdepth 1 -type f -name 'account-*.json' -mtime +6 -delete; fi

# Docker limits its logs by size, not by age, and deletes them only together with their container. So a container is replaced
# before its oldest line is 30 days old. Its last week is saved, and deleted before that is 30 days old too.
logs=${EVENTORA_LOG_DIR:-/var/log/eventora}
replace_after=${EVENTORA_LOG_DAYS:-28}
[[ "$replace_after" =~ ^[0-9]{1,2}$ ]] || { echo "EVENTORA_LOG_DAYS must be a number of days" >&2; exit 1; }
mkdir -p "$logs"
chmod 700 "$logs"
find "$logs" -maxdepth 1 -type f -name 'eventora-*.log' -mtime +21 -delete
seconds=$(( $(date +%s) - replace_after * 86400 ))
oldest=$(date -u -d "@$seconds" +%Y-%m-%dT%H:%M:%S 2> /dev/null || date -u -r "$seconds" +%Y-%m-%dT%H:%M:%S)
for service in db app; do
  id=$(docker compose ps -aq "$service")
  [[ "$id" ]] || continue
  created=$(docker inspect -f '{{.Created}}' "$id")
  [[ "$created" < "$oldest" ]] || continue
  docker compose logs --no-color --no-log-prefix --since 168h "$service" > "$logs/eventora-$service-$(date -u +%Y%m%d).log"
  docker compose up -d --no-deps --force-recreate --wait "$service"
  echo "Replaced the container $service, whose log began on ${created%%T*}."
done
exit "$result"
