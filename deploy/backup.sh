#!/bin/bash
# Saves the production database to one compressed file and checks that the file is complete:
#   sudo deploy/backup.sh
# A complete file is not yet a proven backup. deploy/restore-check.sh proves it.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
dir=${EVENTORA_BACKUP_DIR:-/var/backups/eventora}
# Proposed period, waiting for the owner's decision on retention.
keep_days=${EVENTORA_BACKUP_DAYS:-30}
[[ "$keep_days" =~ ^[1-9][0-9]{0,3}$ ]] || { echo "EVENTORA_BACKUP_DAYS must be a number of days" >&2; exit 1; }

mkdir -p "$dir"
chmod 700 "$dir"
name=eventora-$(date -u +%Y%m%dT%H%M%SZ).dump
# Always the same name, so what a failed run leaves behind is overwritten by the next one.
partial=$dir/unfinished.partial

docker compose exec -T db pg_dump -U postgres -d eventora --format=custom > "$partial"
# Reads and unpacks everything. A list of the contents alone would not notice a file that was cut off.
docker compose exec -T db pg_restore --file=/dev/null < "$partial"

mv "$partial" "$dir/$name"
(cd "$dir" && sha256sum "$name" > "$name.sha256")
# Reached only after a good backup, so a failing one never causes old files to be deleted.
find "$dir" -maxdepth 1 -type f \( -name 'eventora-*.dump' -o -name 'eventora-*.dump.sha256' \) -mtime "+$keep_days" -delete
echo "Saved $dir/$name ($(wc -c < "$dir/$name" | tr -d ' ') bytes). Backups kept: $(find "$dir" -maxdepth 1 -name 'eventora-*.dump' | wc -l | tr -d ' ')."
