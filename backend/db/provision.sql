-- Creates a NEW Eventora database and its two roles. Run once per server and database by a
-- PostgreSQL administrator, through psql:
--   psql -X -d postgres -v ON_ERROR_STOP=1 -v dbname=eventora_dev \
--        -v purpose='eventora local development' -f backend/db/provision.sql
--
-- eventora_migrator  owns the schema and applies migrations
-- eventora_app       runs the application; data access only, granted after each migration
--
-- An existing database is never altered: CREATE DATABASE fails and the script stops there.
-- No passwords are set here. Where the server requires them, use psql's hidden prompt:
--   \password eventora_migrator
--   \password eventora_app
\set ON_ERROR_STOP on

SELECT 'CREATE ROLE eventora_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'eventora_migrator') \gexec
SELECT 'CREATE ROLE eventora_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'eventora_app') \gexec

CREATE DATABASE :"dbname" OWNER eventora_migrator;
COMMENT ON DATABASE :"dbname" IS :'purpose';
REVOKE ALL ON DATABASE :"dbname" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"dbname" TO eventora_app;

\connect :"dbname"
ALTER SCHEMA public OWNER TO eventora_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO eventora_app;
