#!/bin/bash
# Run once by the PostgreSQL image, when the data volume is empty: creates the database and its two roles.
set -euo pipefail
: "${EVENTORA_MIGRATOR_PASSWORD:?is missing in db.env}" "${EVENTORA_APP_PASSWORD:?is missing in db.env}"

psql -X -U postgres -d postgres -v dbname=eventora -v purpose='eventora production' -f /eventora/provision.sql

# psql reads the passwords from the environment, so they appear in no command line, and no failed statement is logged.
psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 --quiet <<'SQL'
SET log_statement = 'none';
SET log_min_error_statement = 'panic';
\getenv migrator EVENTORA_MIGRATOR_PASSWORD
\getenv app EVENTORA_APP_PASSWORD
ALTER ROLE eventora_migrator PASSWORD :'migrator';
ALTER ROLE eventora_app PASSWORD :'app';
SQL
