#!/bin/bash
# Saves the production database to one compressed file and checks that the file is complete:
#   sudo deploy/backup.sh
# If /etc/eventora/backup-recipient.txt holds a public age key, it also makes an encrypted copy for another computer, which
# only the private key can open. That key is never on this server. deploy/fetch-backups.sh collects the copies.
# A complete file is not yet a proven backup. deploy/restore-check.sh proves it.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
dir=${EVENTORA_BACKUP_DIR:-/var/backups/eventora}
encrypted=${EVENTORA_ENCRYPTED_DIR:-/var/backups/eventora-encrypted}
recipient=${EVENTORA_ENV_DIR:-/etc/eventora}/backup-recipient.txt
erasures=${EVENTORA_ERASURES:-/var/lib/eventora/erasures.txt}
# The approved period, which the privacy notice names.
keep_days=${EVENTORA_BACKUP_DAYS:-30}
[[ "$keep_days" =~ ^[1-9][0-9]{0,3}$ ]] || { echo "EVENTORA_BACKUP_DAYS must be a number of days" >&2; exit 1; }

mkdir -p "$dir"
chmod 700 "$dir"
deploy/erasures.sh
name=eventora-$(date -u +%Y%m%dT%H%M%SZ).dump
# Always the same name, so what a failed run leaves behind is overwritten by the next one.
partial=$dir/unfinished.partial

docker compose exec -T db pg_dump -U postgres -d eventora --format=custom > "$partial"
# Reads and unpacks everything. A list of the contents alone would not notice a file that was cut off.
docker compose exec -T db pg_restore --file=/dev/null < "$partial"

mv "$partial" "$dir/$name"
(cd "$dir" && sha256sum "$name" > "$name.sha256")
# Reached only after a good backup, so a failing one never causes old files to be deleted.
find "$dir" -maxdepth 1 -type f \( -name 'eventora-*.dump' -o -name 'eventora-*.dump.sha256' \) -mtime "+$((keep_days - 1))" -delete
if [[ -s "$recipient" ]]; then
  command -v age > /dev/null || { echo "Install age: apt install age" >&2; exit 1; }
  mkdir -p "$encrypted"
  # The group may read these. The owner of the server decides who is in it: see deploy/RUNBOOK.md.
  chmod 750 "$encrypted"
  age --encrypt --recipients-file "$recipient" --output "$encrypted/unfinished.partial" "$dir/$name"
  mv "$encrypted/unfinished.partial" "$encrypted/$name.age"
  # Without the erasure record a recovery on a new server would bring erased people back.
  age --encrypt --recipients-file "$recipient" --output "$encrypted/unfinished.partial" "$erasures"
  mv "$encrypted/unfinished.partial" "$encrypted/erasures.txt.age"
  (cd "$encrypted" && sha256sum "$name.age" > "$name.age.sha256" && cp "$dir/$name.sha256" "$name.sha256")
  chmod 640 "$encrypted/$name.age" "$encrypted/$name.age.sha256" "$encrypted/$name.sha256" "$encrypted/erasures.txt.age"
  find "$encrypted" -maxdepth 1 -type f -name 'eventora-*.dump*' -mtime "+$((keep_days - 1))" -delete
  echo "Encrypted copy: $encrypted/$name.age"
else
  echo "No encrypted copy, because $recipient does not exist."
fi
echo "Saved $dir/$name ($(wc -c < "$dir/$name" | tr -d ' ') bytes). Backups kept: $(find "$dir" -maxdepth 1 -name 'eventora-*.dump' | wc -l | tr -d ' ')."
