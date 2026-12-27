#!/bin/bash
# Brings the erasure record up to date: /var/lib/eventora/erasures.txt, readable only by root.
# Restoring a backup would bring erased people and withdrawn comments back. The record lies outside the database, so it survives that, and
# deploy/restore.sh repeats the erasures in it before the site opens. It names nobody: numbers and times only.
# Run by account.sh, retention.sh, backup.sh and restore.sh. Never needs to be run by hand.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
file=${EVENTORA_ERASURES:-/var/lib/eventora/erasures.txt}
# Longer than any backup is kept (30 days), with two weeks to spare. After that an entry serves no purpose.
keep_days=45

mkdir -p "$(dirname "$file")"
chmod 700 "$(dirname "$file")"
[[ -f "$file" ]] || : > "$file"
seconds=$(( $(date +%s) - keep_days * 86400 ))
oldest=$(date -u -d "@$seconds" +%Y-%m-%dT%H:%M:%SZ 2> /dev/null || date -u -r "$seconds" +%Y-%m-%dT%H:%M:%SZ)

current=$(docker compose exec -T db psql -X -q -A -t -U postgres -d eventora -v ON_ERROR_STOP=1 < deploy/erasures.sql)
# Erasures are only ever added, also when the database was replaced by an older one. Pending closures are taken as they are
# now, because an administrator can call them off.
{ grep -v '^closing ' "$file" || true; printf '%s\n' "$current"; } \
  | awk -v oldest="$oldest" 'NF && ($1 == "closing" || $3 >= oldest)' | sort -u > "$file.next"
mv "$file.next" "$file"
