-- Photos that artists upload. In the database, so that they are part of every backup and appear or disappear with their
-- event in one transaction. A photo belongs to no event until one is saved with it; such leftovers are deleted after a day.
CREATE TABLE "EventPhoto" (
  "id" TEXT NOT NULL,
  "artistId" TEXT NOT NULL,
  "eventId" TEXT,
  "data" BYTEA NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EventPhoto_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EventPhoto_size" CHECK (octet_length("data") BETWEEN 1 AND 2000000)
);
CREATE UNIQUE INDEX "EventPhoto_eventId_key" ON "EventPhoto" ("eventId");
CREATE INDEX "EventPhoto_artistId_idx" ON "EventPhoto" ("artistId");
ALTER TABLE "EventPhoto" ADD CONSTRAINT "EventPhoto_artistId_fkey" FOREIGN KEY ("artistId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EventPhoto" ADD CONSTRAINT "EventPhoto_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
