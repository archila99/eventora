-- Rules that must hold whatever the application does. Existing rows are kept. A row that breaks a rule
-- stops the migration instead of being repaired.
-- PostgreSQL runs this file as one transaction. An explicit BEGIN would hide the reason for a failure.
-- An artist can't be in two places at once, at any venue. Together with Event_venue_free this covers
-- different time slots whose hours overlap. A cancelled event doesn't count.
ALTER TABLE "Event" ADD CONSTRAINT "Event_artist_free" EXCLUDE USING gist
  ("artistId" WITH =, tsrange("startsAt", "endsAt") WITH &&) WHERE (status = 'APPROVED');

-- An end at or before the start means the next day, so only equal times are meaningless.
ALTER TABLE "TimeSlot" ADD CONSTRAINT "TimeSlot_times_valid" CHECK (
  "startTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "endTime" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "startTime" <> "endTime");
ALTER TABLE "Location" ADD CONSTRAINT "Location_capacity_positive" CHECK ("maxCapacity" > 0);

-- Was SET NULL: deleting a reservation or a user would have cut tickets loose from their history.
ALTER TABLE "Ticket" DROP CONSTRAINT "Ticket_reservationId_fkey", DROP CONSTRAINT "Ticket_userId_fkey";
ALTER TABLE "Ticket"
  ADD CONSTRAINT "Ticket_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Ticket_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Finds one person's or one record's history quickly.
CREATE INDEX "AuditLog_entityType_entityId_createdAt_idx" ON "AuditLog" ("entityType", "entityId", "createdAt");
