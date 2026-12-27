#!/bin/bash
# Creates the production settings in /etc/eventora with new random secrets. Run once per server:
#   sudo deploy/create-env.sh
# Asks for the Resend API key without showing it. Prints no secret and never overwrites a file.
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd)
dir=${EVENTORA_ENV_DIR:-/etc/eventora}

for name in app db migrate; do
  if [[ -e "$dir/$name.env" ]]; then echo "$dir/$name.env already exists. Nothing was changed." >&2; exit 1; fi
done

[[ -t 0 ]] && printf 'Production Resend API key (hidden): '
IFS= read -rs resend_key || true
[[ -t 0 ]] && echo
if [[ ! "$resend_key" =~ ^re_[A-Za-z0-9_]{16,}$ ]]; then echo "That is not a Resend API key. Nothing was changed." >&2; exit 1; fi

# Hexadecimal, so that no value needs escaping in a URL or an environment file.
random() { openssl rand -hex "$1"; }
admin_password=$(random 32); migrator_password=$(random 32); app_password=$(random 32); hmac_secret=$(random 48)

# Copies a template and fills in its empty settings. Uses only what is built into the shell, so no value shows up in `ps`.
fill() {
  local line
  while IFS= read -r line; do
    case $line in
      POSTGRES_PASSWORD=) line+=$admin_password ;;
      EVENTORA_MIGRATOR_PASSWORD=) line+=$migrator_password ;;
      EVENTORA_APP_PASSWORD=) line+=$app_password ;;
      MIGRATION_DATABASE_URL=) line+="postgresql://eventora_migrator:${migrator_password}@db:5432/eventora" ;;
      DATABASE_URL=) line+="postgresql://eventora_app:${app_password}@db:5432/eventora" ;;
      OTP_HMAC_SECRET=) line+=$hmac_secret ;;
      RESEND_API_KEY=) line+=$resend_key ;;
      \#*|"") ;;
      *=) echo "No value for ${line%=} in $1" >&2; return 1 ;;
    esac
    printf '%s\n' "$line"
  done < "$here/$1.example" > "$dir/$1"
}

mkdir -p "$dir"
chmod 700 "$dir"
fill app.env; fill db.env; fill migrate.env
echo "Created app.env, db.env and migrate.env in $dir. Only their owner can read them."
