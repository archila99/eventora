-- Shown to users so that they can recognise their own sessions.
ALTER TABLE "Session" ADD COLUMN "device" TEXT NOT NULL DEFAULT 'Unknown browser';

-- The application already follows these rules. They stop a mistake elsewhere, such as a manual
-- UPDATE, from creating a role nobody checks or two accounts that differ only by letter case.
ALTER TABLE "User" ADD CONSTRAINT "User_role_valid" CHECK (role IN ('ADMIN', 'ARTIST', 'USER'));
ALTER TABLE "User" ADD CONSTRAINT "User_email_normalised" CHECK (email = lower(btrim(email)));
