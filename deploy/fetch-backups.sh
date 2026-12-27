#!/bin/bash
# Run on the owner's own computer, not on the server. Copies the encrypted backups from the server to this computer:
#   deploy/fetch-backups.sh SSH_USER@SERVER:/var/backups/eventora-encrypted
# Only encrypted files are copied. The key that opens them never leaves this computer. See deploy/RUNBOOK.md.
set -euo pipefail
umask 077
source=${1:?Name the folder on the server, such as USER@SERVER:/var/backups/eventora-encrypted}
dir=${EVENTORA_COPIES_DIR:-$HOME/Eventora-backups}
keep_days=30

mkdir -p "$dir"
chmod 700 "$dir"
rsync -rt --chmod=Du=rwx,Dgo=,Fu=rw,Fgo= "${source%/}/" "$dir/"
cd "$dir"
if command -v sha256sum > /dev/null; then check=(sha256sum); else check=(shasum -a 256); fi
for list in eventora-*.dump.age.sha256; do
  [[ -f "$list" ]] || { echo "The server has no encrypted backups" >&2; exit 1; }
  "${check[@]}" --check --status "$list" || { echo "Damaged: ${list%.sha256}" >&2; exit 1; }
done
# Only after a good copy. The server does the same, so both sides forget a backup after 30 days.
find "$dir" -maxdepth 1 -type f -name 'eventora-*.dump*' -mtime "+$((keep_days - 1))" -delete
newest=$(find "$dir" -maxdepth 1 -name 'eventora-*.dump.age' -mmin -1560 | sort | tail -n 1)
[[ "$newest" ]] || { echo "The newest copy is older than 26 hours. Check the backups on the server." >&2; exit 1; }
echo "Copied and checked. Newest: $newest. Copies kept: $(find "$dir" -maxdepth 1 -name 'eventora-*.dump.age' | wc -l | tr -d ' ')."
