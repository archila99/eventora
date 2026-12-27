#!/bin/bash
# Runs the production image, compose.yaml, Nginx configuration and operations scripts together on this computer:
#   deploy/test/acceptance.sh                     this computer's own architecture
#   deploy/test/acceptance.sh linux/amd64         the server's architecture, emulated if necessary
# Uses its own containers, volume, settings and made-up secrets. Sends no email, and reads no local settings.
# Needs Docker, Google Chrome, Python 3 and `npm ci` in the repository root.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ $# -gt 0 ]] && export DOCKER_DEFAULT_PLATFORM=$1
arch=${1:-native}; arch=${arch#linux/}
# Two architectures can run side by side.
case $arch in amd64) base=18100 ;; arm64) base=18200 ;; *) base=18300 ;; esac

ACCEPTANCE_DIR=$(mktemp -d "${TMPDIR:-/tmp}/eventora-acceptance.XXXXXX")
ACCEPTANCE_PASSWORD="Quartz-$(openssl rand -hex 8)-lemur"
export ACCEPTANCE_DIR ACCEPTANCE_PASSWORD ACCEPTANCE_ADMIN=admin@example.invalid
export ACCEPTANCE_HTTPS_PORT=$((base + 1)) ACCEPTANCE_HTTP_PORT=$((base + 2)) ACCEPTANCE_MAIL_PORT=$((base + 3)) EVENTORA_PORT=$((base + 4))
export COMPOSE_PROJECT_NAME=eventora-acceptance-$arch COMPOSE_FILE=compose.yaml:deploy/test/compose.yaml
export EVENTORA_VERSION=acceptance-$arch EVENTORA_ENV_DIR=$ACCEPTANCE_DIR/env EVENTORA_BACKUP_DIR=$ACCEPTANCE_DIR/backups EVENTORA_SITE=

step() { printf '%3ss  %s\n' "$SECONDS" "$*"; }
# Docker's progress is only worth reading after a failure.
quiet() { "$@" >> "$ACCEPTANCE_DIR/docker.log" 2>&1; }
fail() { echo "FAILED: $*" >&2; exit 1; }
finish() {
  code=$?
  if [[ $code != 0 ]]; then
    docker compose logs --tail 15 migrate app >&2 || true
    tail -n 15 "$ACCEPTANCE_DIR/docker.log" >&2 || true
  fi
  docker compose down --volumes --timeout 5 > /dev/null 2>&1 || true
  echo "Exit code $code. Test files stay in $ACCEPTANCE_DIR."
}
trap finish EXIT
sql() { docker compose exec -T db psql -X -q -A -t -U "$1" -h 127.0.0.1 -d eventora -v ON_ERROR_STOP=1 -c "$2" < /dev/null; }
summary() { docker compose exec -T db psql -X -q -A -t -U postgres -d eventora < deploy/summary.sql; }
healthy() { for _ in $(seq 120); do [[ $(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -aq app)") == healthy ]] && return; sleep 0.5; done; fail "the application is not healthy"; }

step "settings, certificate and image"
echo "re_acceptance_$(openssl rand -hex 12)" | deploy/create-env.sh
if printf 're_%020d\n' 0 | deploy/create-env.sh 2> /dev/null; then fail "create-env.sh overwrote existing settings"; fi
mkdir -p "$ACCEPTANCE_DIR/tls" "$ACCEPTANCE_DIR/letsencrypt/live/eventora.alibekkerimov.dev"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=eventora-acceptance -keyout "$ACCEPTANCE_DIR/tls/key.pem" -out "$ACCEPTANCE_DIR/tls/cert.pem" \
  -addext 'subjectAltName=DNS:eventora.alibekkerimov.dev,DNS:api.resend.com,DNS:api.pwnedpasswords.com' 2> /dev/null
cp "$ACCEPTANCE_DIR/tls/cert.pem" "$ACCEPTANCE_DIR/letsencrypt/live/eventora.alibekkerimov.dev/fullchain.pem"
cp "$ACCEPTANCE_DIR/tls/key.pem" "$ACCEPTANCE_DIR/letsencrypt/live/eventora.alibekkerimov.dev/privkey.pem"
echo 'ssl_protocols TLSv1.2 TLSv1.3;' > "$ACCEPTANCE_DIR/letsencrypt/options-ssl-nginx.conf"
openssl dhparam -dsaparam -out "$ACCEPTANCE_DIR/letsencrypt/ssl-dhparams.pem" 2048 2> /dev/null
# The containers' own users must be able to read these throwaway files.
chmod 755 "$ACCEPTANCE_DIR"; chmod -R a+rX "$ACCEPTANCE_DIR/tls" "$ACCEPTANCE_DIR/letsencrypt"
# The only change to the configuration: the application is a neighbouring container here, not this computer.
sed 's#http://127.0.0.1:3001#http://app:3001#' deploy/nginx/eventora.conf > "$ACCEPTANCE_DIR/nginx.conf"
quiet docker compose pull db nginx
quiet docker compose build app
docker compose run --rm --no-deps -T --entrypoint sh app -c 'uname -m; id -un; node -v; test ! -e node_modules/typescript && test ! -e .env && test ! -e tests && ! touch dist/x 2> /dev/null' \
  || fail "the image contains development files or writable code"

step "a new database, and no application before its migrations"
quiet docker compose up -d --wait db
if output=$(docker compose run --rm --no-deps -T app 2>&1); then fail "the application started without tables"; fi
grep -q 'apply the migrations first' <<< "$output" || fail "unexpected reason: $output"

step "migrations, then the application"
quiet docker compose up -d
healthy
[[ $(sql postgres 'SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL') == $(find backend/prisma/migrations -name migration.sql | wc -l | tr -d ' ') ]] || fail "migrations are missing"
[[ $(sql postgres "SELECT count(*) FROM pg_constraint WHERE conname IN ('Event_venue_free', 'Event_artist_free')") == 2 ]] || fail "the rules against overlapping events are missing"
[[ $(sql postgres 'SELECT (SELECT count(*) FROM "User") + (SELECT count(*) FROM "Event") + (SELECT count(*) FROM "Location")') == 0 ]] || fail "a new database is not empty"
[[ $(docker inspect -f '{{json .HostConfig.PortBindings}}' "$(docker compose ps -q db)") == '{}' ]] || fail "PostgreSQL is published"
[[ $(docker compose port app 3001) == "127.0.0.1:$EVENTORA_PORT" ]] || fail "the application is not limited to 127.0.0.1"
if grep -q 'MIGRATOR\|MIGRATION\|POSTGRES' <<< "$(docker compose exec -T app env)"; then fail "the application holds the owner's password"; fi

step "rights of the application's database role"
for refused in 'CREATE TABLE x (id int)' 'DROP TABLE "User"' 'ALTER TABLE "User" ADD x int' 'DELETE FROM "User"' 'DELETE FROM "Event"' 'DELETE FROM "Ticket"' 'DELETE FROM "Reservation"' \
  'DELETE FROM "EventComment"' 'UPDATE "AuditLog" SET action = action' 'DELETE FROM "AuditLog"' 'TRUNCATE "AuditLog"' 'SELECT 1 FROM _prisma_migrations' 'CREATE ROLE x' 'SET ROLE eventora_migrator'; do
  if message=$(sql eventora_app "$refused" 2>&1); then fail "allowed: $refused"; fi
  grep -Eq 'permission denied|must be owner' <<< "$message" || fail "$refused: $message"
done

step "the first administrator, once"
python3 deploy/test/create-admin.py > "$ACCEPTANCE_DIR/admin.log" || { cat "$ACCEPTANCE_DIR/admin.log"; fail "createAdmin"; }
if grep -q "$ACCEPTANCE_PASSWORD" "$ACCEPTANCE_DIR/admin.log"; then fail "the password was shown"; fi
if python3 deploy/test/create-admin.py > /dev/null; then fail "a second first administrator was created"; fi

step "journeys in a browser through Nginx"
docker compose exec -T nginx nginx -t 2> /dev/null || fail "Nginx refuses the configuration"
[[ $(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -H 'Host: eventora.alibekkerimov.dev' "http://127.0.0.1:$ACCEPTANCE_HTTP_PORT/events/1") == '301 https://eventora.alibekkerimov.dev/events/1' ]] || fail "HTTP does not lead to HTTPS"
headers=$(curl -sk -o /dev/null -D - -H 'Accept-Encoding: gzip' --resolve "eventora.alibekkerimov.dev:$ACCEPTANCE_HTTPS_PORT:127.0.0.1" "https://eventora.alibekkerimov.dev:$ACCEPTANCE_HTTPS_PORT/favicon.svg")
grep -qi '^content-encoding: gzip' <<< "$headers" || fail "public files are not compressed"
[[ $(head -c 200000 /dev/zero | curl -sk -o /dev/null -w '%{http_code}' --data-binary @- --resolve "eventora.alibekkerimov.dev:$ACCEPTANCE_HTTPS_PORT:127.0.0.1" "https://eventora.alibekkerimov.dev:$ACCEPTANCE_HTTPS_PORT/api/auth/login") == 413 ]] || fail "a large request was accepted"
node_modules/.bin/playwright test --config deploy/test/playwright.config.ts
before=$(summary)

step "closing sign-up in Nginx"
sed 's#http://127.0.0.1:3001#http://app:3001#' deploy/nginx/eventora-signup-closed.conf | docker compose exec -T nginx sh -c 'mkdir -p /etc/nginx/snippets && cat > /etc/nginx/snippets/eventora-signup-closed.conf && nginx -t -q && nginx -s reload'
sleep 1
signup() { curl -sk -w ' %{http_code}' -H 'Content-Type: application/json' -H 'Origin: https://eventora.alibekkerimov.dev' --resolve "eventora.alibekkerimov.dev:$ACCEPTANCE_HTTPS_PORT:127.0.0.1" "https://eventora.alibekkerimov.dev:$ACCEPTANCE_HTTPS_PORT/api/auth/register" "$@"; }
[[ $(signup -d '{}') == *'not open yet'*503 ]] || fail "sign-up is still open"
[[ $(signup) == *pending*200 ]] || fail "the sign-up page no longer works"

step "backup, and its restore in a separate server"
deploy/backup.sh
restored=$(deploy/restore-check.sh) || fail "restore-check.sh"
diff <(echo "$before") <(echo "$restored") || fail "the restored copy differs"
backup=$(find "$EVENTORA_BACKUP_DIR" -name '*.dump')
[[ $(find "$EVENTORA_BACKUP_DIR" -name '*.dump' -perm 600) == "$backup" ]] || fail "others can read the backup"
mkdir "$ACCEPTANCE_DIR/broken"; head -c 20000 "$backup" > "$ACCEPTANCE_DIR/broken/$(basename "$backup")"; cp "$backup.sha256" "$ACCEPTANCE_DIR/broken/"
if deploy/restore-check.sh "$ACCEPTANCE_DIR/broken/$(basename "$backup")" 2> /dev/null; then fail "a damaged backup passed"; fi

step "orderly stop, automatic restart, and data that outlives its containers"
docker compose exec -T app node -e 'process.kill(1, "SIGTERM")'
sleep 2; healthy
[[ $(docker inspect -f '{{.RestartCount}}' "$(docker compose ps -q app)") == 1 ]] || fail "no automatic restart"
quiet docker compose stop app
[[ $(docker inspect -f '{{.State.ExitCode}}' "$(docker compose ps -aq app)") == 0 ]] || fail "the application was killed instead of stopping"
[[ $(docker compose logs --no-log-prefix app | grep -c shutdown_complete) == 2 ]] || fail "no orderly shutdown"
quiet docker compose down
quiet docker compose up -d app
healthy
diff <(echo "$before") <(summary) || fail "data changed when the containers were replaced"

step "recovery: replacing the database with the backup"
sql postgres 'DELETE FROM "Ticket"'
echo restore | deploy/restore.sh "$backup" > /dev/null 2>&1 || fail "restore.sh"
healthy
diff <(echo "$before" | grep -v 'Session\|PasswordResetToken\|SignupChallenge') <(summary | grep -v 'Session\|PasswordResetToken\|SignupChallenge') || fail "the recovered database differs"

step "health check"
deploy/check.sh || fail "check.sh reports a problem"
quiet docker compose stop db
if deploy/check.sh > /dev/null 2>&1; then fail "check.sh misses a stopped database"; fi
step "all acceptance checks passed on $(docker image inspect -f '{{.Os}}/{{.Architecture}}' "eventora:$EVENTORA_VERSION")"
