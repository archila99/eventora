#!/bin/bash
# Creates the production settings in /etc/eventora with new random secrets. Run once per server:
#   sudo deploy/create-env.sh
# Asks for the Resend key, the two Turnstile keys and the privacy contact. Hides the private ones. Prints no secret and never overwrites a file.
set -euo pipefail
umask 077
here=$(cd "$(dirname "$0")" && pwd)
dir=${EVENTORA_ENV_DIR:-/etc/eventora}

for name in app db migrate; do
  if [[ -e "$dir/$name.env" ]]; then echo "$dir/$name.env already exists. Nothing was changed." >&2; exit 1; fi
done

# One answer per line, so that a test can pipe them in.
answer=
ask() {
  if [[ -t 0 ]]; then printf '%s: ' "$1"; fi
  if [[ "${2:-}" == hidden ]]; then IFS= read -rs answer || true; if [[ -t 0 ]]; then echo; fi; else IFS= read -r answer || true; fi
}
refuse() { echo "$1 Nothing was changed." >&2; exit 1; }
turnstile='^0x[A-Za-z0-9_-]{16,120}$'

ask 'Production Resend API key (hidden)' hidden; resend_key=$answer
[[ "$resend_key" =~ ^re_[A-Za-z0-9_]{16,}$ ]] || refuse "That is not a Resend API key."
ask 'Turnstile site key (public)'; site_key=$answer
[[ "$site_key" =~ $turnstile ]] || refuse "That is not a production Turnstile site key."
ask 'Turnstile secret key (hidden)' hidden; secret_key=$answer
[[ "$secret_key" =~ $turnstile && "$secret_key" != "$site_key" ]] || refuse "That is not a production Turnstile secret key."
ask 'Email address for privacy questions (shown publicly in the privacy notice)'; contact=$answer
[[ "$contact" =~ ^[^[:space:]@\<\>\"]+@[^[:space:]@\<\>\"]+\.[a-z]{2,}$ ]] || refuse "That is not an email address."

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
      TURNSTILE_SITE_KEY=) line+=$site_key ;;
      TURNSTILE_SECRET_KEY=) line+=$secret_key ;;
      PRIVACY_CONTACT_EMAIL=) line+=$contact ;;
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
