-- Cancelling an event keeps it, its bookings and its tickets, and says who did it and why.
-- Existing rows are kept. Rows that break a new rule stop the migration instead of being repaired.
-- PostgreSQL runs this file as one transaction. An explicit BEGIN would hide the reason for a failure.
-- Trusted since PostgreSQL 13, so the schema owner may install it. Needed by the overlap rule below.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- When an event really happens, as UTC like every other timestamp. Fixed when it is published, so
-- later changes to a time slot can't move it. Existing dates and times are read as UK local time.
ALTER TABLE "Event" ADD COLUMN "startsAt" TIMESTAMP(3), ADD COLUMN "endsAt" TIMESTAMP(3),
  ADD COLUMN "cancelledById" TEXT, ADD COLUMN "cancellationReason" TEXT;
UPDATE "Event" e SET
  "startsAt" = (e.date || ' ' || s."startTime")::timestamp AT TIME ZONE 'Europe/London' AT TIME ZONE 'UTC',
  "endsAt" = ((e.date || ' ' || s."endTime")::timestamp
    + CASE WHEN s."endTime" <= s."startTime" THEN interval '1 day' ELSE interval '0' END) AT TIME ZONE 'Europe/London' AT TIME ZONE 'UTC'
  FROM "TimeSlot" s WHERE s.id = e."timeSlotId";
ALTER TABLE "Event" ALTER COLUMN "startsAt" SET NOT NULL, ALTER COLUMN "endsAt" SET NOT NULL;
ALTER TABLE "Event" ADD CONSTRAINT "Event_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Event" ADD CONSTRAINT "Event_status_valid" CHECK (status IN ('APPROVED', 'CANCELLED'));
ALTER TABLE "Event" ADD CONSTRAINT "Event_times_ordered" CHECK ("endsAt" > "startsAt");
ALTER TABLE "Event" ADD CONSTRAINT "Event_cancellation_complete" CHECK (CASE WHEN status = 'CANCELLED'
  THEN "cancelledAt" IS NOT NULL AND "cancelledById" IS NOT NULL AND "cancellationReason" IS NOT NULL
  ELSE "cancelledAt" IS NULL AND "cancelledById" IS NULL AND "cancellationReason" IS NULL END);

-- A venue holds one event at a time. A cancelled event stays in the table but frees its place. This also
-- covers what the old unique index did, and catches different time slots whose hours overlap.
ALTER TABLE "Event" ADD CONSTRAINT "Event_venue_free" EXCLUDE USING gist
  ("locationId" WITH =, tsrange("startsAt", "endsAt") WITH &&) WHERE (status = 'APPROVED');
DROP INDEX "Event_locationId_date_timeSlotId_key";

-- EXPIRED: nobody paid in time. CANCELLED: ended for the reason given.
ALTER TABLE "Reservation" ADD COLUMN "cancellationReason" TEXT;
ALTER TABLE "Reservation" DROP CONSTRAINT "Reservation_status_valid";
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_status_valid" CHECK (status IN ('ACTIVE', 'EXPIRED', 'CONVERTED', 'CANCELLED'));
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_cancellation_reason" CHECK (CASE WHEN status = 'CANCELLED'
  THEN "cancellationReason" IS NOT NULL AND "cancellationReason" IN ('EVENT_CANCELLED', 'ACCOUNT_DEACTIVATED') ELSE "cancellationReason" IS NULL END);

-- CANCELLED: a held ticket that can no longer be bought. REFUNDED: a sold ticket whose simulated payment was
-- returned. No money is involved. Earlier refunds have no recorded time or reason.
ALTER TABLE "Ticket" ADD COLUMN "refundedAt" TIMESTAMP(3), ADD COLUMN "refundReason" TEXT;
ALTER TABLE "Ticket" DROP CONSTRAINT "Ticket_status_valid";
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_status_valid" CHECK (status IN ('RESERVED', 'SOLD', 'REFUNDED', 'EXPIRED', 'CANCELLED'));
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_refund_details" CHECK (("refundedAt" IS NULL) = ("refundReason" IS NULL)
  AND ("refundReason" IS NULL OR status = 'REFUNDED' AND "refundReason" IN ('EVENT_CANCELLED', 'ADMIN_REFUND')));
