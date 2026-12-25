-- Whether the public can see an event is separate from whether it takes place. Two independent
-- restrictions can apply, and lifting one never lifts the other.
-- PostgreSQL runs this file as one transaction. An explicit BEGIN would hide the reason for a failure.
ALTER TABLE "Event" ADD COLUMN "hiddenAt" TIMESTAMP(3), ADD COLUMN "hiddenById" TEXT, ADD COLUMN "hiddenReason" TEXT,
  ADD COLUMN "accountRestrictedAt" TIMESTAMP(3);
ALTER TABLE "Event" ADD CONSTRAINT "Event_hiddenById_fkey" FOREIGN KEY ("hiddenById") REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Event" ADD CONSTRAINT "Event_hiding_complete" CHECK (("hiddenAt" IS NULL) = ("hiddenById" IS NULL) AND ("hiddenAt" IS NULL) = ("hiddenReason" IS NULL));
-- Artists who are already deactivated: the events that were still to come at that moment.
UPDATE "Event" e SET "accountRestrictedAt" = u."deletedAt" FROM "User" u WHERE u.id = e."artistId" AND u."deletedAt" < e."startsAt";
