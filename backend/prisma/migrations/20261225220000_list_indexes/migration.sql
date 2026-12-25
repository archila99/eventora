-- Indexes for lists that are read page by page. No rows, columns or rules change.
-- Each table accepts no writes while its index is built (well under a second for 400,000 rows), but can
-- be read. The tables come in the order in which a booking uses them, so the two can't deadlock.

-- Public and administrator event lists. The ID keeps events with the same start in a fixed order.
-- Not limited to public events: PostgreSQL ignores such an index once it reuses a plan for any status.
CREATE INDEX "Event_startsAt_id_idx" ON "Event" ("startsAt", "id");

-- One customer's reservations, latest first. The existing index starts with the event.
CREATE INDEX "Reservation_userId_createdAt_idx" ON "Reservation" ("userId", "createdAt");

-- The latest audit records of all kinds. Few share a time, so sorting those by ID needs no larger index.
CREATE INDEX "AuditLog_createdAt_idx" ON "AuditLog" ("createdAt");
