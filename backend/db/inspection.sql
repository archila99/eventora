-- Creates or refreshes the read-only role used to look at the local development database.
-- Run by a PostgreSQL administrator after migrations:  npm run db:inspect:setup
-- Safe to repeat. It changes only the eventora_inspector role, never any data.

DO $$
BEGIN
  IF current_database() <> 'eventora_dev' OR (
    SELECT shobj_description(oid, 'pg_database') FROM pg_database WHERE datname = current_database()
  ) IS DISTINCT FROM 'eventora local development' THEN
    RAISE EXCEPTION 'Refusing: this is not the marked eventora_dev development database';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'eventora_inspector') THEN
    CREATE ROLE eventora_inspector;
  END IF;
END $$;

GRANT CONNECT ON DATABASE eventora_dev TO eventora_inspector;

-- Access. The statements below are also run against a temporary role by tests/database.test.ts.
ALTER ROLE eventora_inspector LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 10;
-- Defence in depth: the missing write privileges below are what actually prevent changes.
ALTER ROLE eventora_inspector SET default_transaction_read_only = on;
ALTER ROLE eventora_inspector SET statement_timeout = '30s';
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM eventora_inspector;
GRANT USAGE ON SCHEMA public TO eventora_inspector;
GRANT SELECT ON "Event", "EventComment", "Location", "TimeSlot", "Reservation", "Ticket", "AuditLog" TO eventora_inspector;
-- Every User column except the password hash. New columns stay hidden until listed here.
GRANT SELECT (id, email, name, role, "emailVerifiedAt", "deletedAt", "createdAt", "updatedAt") ON "User" TO eventora_inspector;
-- Deliberately no access: Session, SignupChallenge, PasswordResetToken, AuthThrottle, RefreshToken, VerificationCode, OtpCode, PendingSignupSession,
-- the legacy authentication tables and _prisma_migrations.
