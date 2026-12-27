#!/bin/bash
# Replaces the production database with a backup. Eventora is offline for a moment:
#   sudo deploy/restore.sh FILE.dump
# Restores into a new database first. The current one is only renamed, never deleted.
# Everybody who was erased since the backup is erased again, and comments withdrawn since are withdrawn again, before the site
# opens. That needs the erasure record.
set -euo pipefail
cd "$(dirname "$0")/.."
file=${1:?Name the backup file}
[[ -f "$file" ]] || { echo "No such file: $file" >&2; exit 1; }
(cd "$(dirname "$file")" && sha256sum --check --status "$(basename "$file").sha256") || { echo "The checksum does not match" >&2; exit 1; }
erasures=${EVENTORA_ERASURES:-/var/lib/eventora/erasures.txt}
[[ -f "$erasures" ]] || { echo "The erasure record $erasures is missing. Erased people would come back. See deploy/RUNBOOK.md." >&2; exit 1; }
# Adds what is new, if the current database still answers.
deploy/erasures.sh 2> /dev/null || echo "The current database can't be read, so the erasure record is used as it is." >&2
stamp=$(date -u +%Y%m%d%H%M%S)
new=eventora_restore_$stamp
old=eventora_before_$stamp
sql() { docker compose exec -T db psql -X -q -U postgres -v ON_ERROR_STOP=1 "$@"; }

echo "This replaces the production database with $file."
echo "$(grep -c . "$erasures" || true) entries of the erasure record are applied to it, last changed on $(date -r "$erasures" +%F)."
echo "Everything saved since that backup disappears from the site. The current database stays on the server as $old."
printf 'Type "restore" to continue: '
IFS= read -r answer
[[ "$answer" == restore ]] || { echo "Nothing was changed."; exit 1; }

sql -d postgres -v dbname="$new" -v purpose='eventora production' -f /eventora/provision.sql < /dev/null
docker compose exec -T db pg_restore -U postgres -d "$new" --single-transaction --exit-on-error < "$file"
# Sessions ended and links used since the backup must not work again. Everyone signs in anew.
sql -d "$new" -c 'TRUNCATE "Session", "PasswordResetToken", "SignupChallenge"' < /dev/null

docker compose stop app
sql -d postgres <<SQL
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('eventora', '$new') \g /dev/null
BEGIN;
ALTER DATABASE eventora RENAME TO $old;
ALTER DATABASE $new RENAME TO eventora;
COMMIT;
SQL
closed() { echo "The site stays closed, because erased people or withdrawn comments could be visible in it. Solve the problem above, then run the two commands in deploy/RUNBOOK.md." >&2; exit 1; }
# The migration step comes first, in case the backup is older than this release.
docker compose run --rm -T migrate < /dev/null || closed
docker compose run --rm -T maintenance node dist/cli/maintain.js --after-restore < "$erasures" || closed
docker compose up -d app
echo "Restored. Check the site with deploy/check.sh. The previous database is still there as $old."
