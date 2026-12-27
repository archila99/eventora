#!/bin/bash
# Proves that a backup can be restored, in a throwaway PostgreSQL container without any network:
#   sudo deploy/restore-check.sh                 the newest backup
#   sudo deploy/restore-check.sh FILE.dump
# Never touches the production database. Prints what the restored copy contains.
set -euo pipefail
cd "$(dirname "$0")/.."
dir=${EVENTORA_BACKUP_DIR:-/var/backups/eventora}
file=${1:-$(find "$dir" -maxdepth 1 -name 'eventora-*.dump' | sort | tail -n 1)}
[[ -n "$file" && -f "$file" ]] || { echo "No backup found" >&2; exit 1; }
echo "Checking $file" >&2
(cd "$(dirname "$file")" && sha256sum --check --status "$(basename "$file").sha256") || { echo "The checksum does not match" >&2; exit 1; }

image=$(docker compose config --images | grep '^postgres:' | head -n 1)
box=$(docker run -d --rm --network none --memory 1g -e POSTGRES_HOST_AUTH_METHOD=trust \
  -v "$PWD/backend/db/provision.sql:/eventora/provision.sql:ro" -v "$PWD/deploy/summary.sql:/eventora/summary.sql:ro" "$image")
# Started with --rm, so stopping it also deletes it and its data.
trap 'docker stop "$box" > /dev/null' EXIT
ready=
for _ in $(seq 120); do
  if docker exec "$box" pg_isready -q -h 127.0.0.1 -U postgres; then ready=1; break; fi
  sleep 0.5
done
[[ "$ready" ]] || { echo "The temporary server did not start" >&2; exit 1; }

docker exec "$box" psql -X -q -U postgres -v dbname=eventora -v purpose='restore check' -f /eventora/provision.sql >&2
docker exec -i "$box" pg_restore -U postgres -d eventora --single-transaction --exit-on-error < "$file"
summary=$(docker exec "$box" psql -X -q -A -t -U postgres -d eventora -v ON_ERROR_STOP=1 -f /eventora/summary.sql)
echo "$summary"
for expected in '^finished migrations: [1-9]' '^unfinished migrations: 0$' '^application can change the schema: false$'; do
  grep -q "$expected" <<< "$summary" || { echo "The restored copy is not usable" >&2; exit 1; }
done
echo "This backup can be restored." >&2
