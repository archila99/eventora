-- Permanent closure, which is not the same as a deactivation. An administrator can take a deactivation (deletedAt) back at
-- any time and nothing follows from it. closureDueAt is set only when an account is to be closed for good, and
-- anonymisedAt once everything that identified the person is gone.
ALTER TABLE "User" ADD COLUMN "closureDueAt" TIMESTAMP(3), ADD COLUMN "anonymisedAt" TIMESTAMP(3);

-- A closing account can't be used, and administrators can't be closed.
ALTER TABLE "User" ADD CONSTRAINT "User_closure_valid" CHECK (
  ("closureDueAt" IS NULL OR "deletedAt" IS NOT NULL AND "anonymisedAt" IS NULL AND role <> 'ADMIN'));
-- "Erased" is a fact here, not a label: such a row holds no name, address or password, and can't be opened again.
ALTER TABLE "User" ADD CONSTRAINT "User_anonymised_complete" CHECK ("anonymisedAt" IS NULL OR
  "deletedAt" IS NOT NULL AND "emailVerifiedAt" IS NULL AND role <> 'ADMIN' AND password = '!'
  AND name = 'Deleted account' AND email = 'erased-' || lower(id) || '@erased.invalid');

-- The nightly maintenance looks for accounts that are due.
CREATE INDEX "User_closureDueAt_idx" ON "User" ("closureDueAt");
