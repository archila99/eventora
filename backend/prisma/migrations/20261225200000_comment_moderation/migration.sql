-- Comments are never deleted. Their author can withdraw them and an administrator can hide them; the two
-- are independent, and replies always stay.
-- PostgreSQL runs this file as one transaction. An explicit BEGIN would hide the reason for a failure.
ALTER TABLE "EventComment" ADD COLUMN "withdrawnAt" TIMESTAMP(3), ADD COLUMN "hiddenAt" TIMESTAMP(3),
  ADD COLUMN "hiddenById" TEXT, ADD COLUMN "hiddenReason" TEXT;
ALTER TABLE "EventComment" ADD CONSTRAINT "EventComment_hiddenById_fkey" FOREIGN KEY ("hiddenById") REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EventComment" ADD CONSTRAINT "EventComment_hiding_complete"
  CHECK (("hiddenAt" IS NULL) = ("hiddenById" IS NULL) AND ("hiddenAt" IS NULL) = ("hiddenReason" IS NULL));
-- Was CASCADE: deleting a comment deleted everyone's replies to it.
ALTER TABLE "EventComment" DROP CONSTRAINT "EventComment_parentId_fkey";
ALTER TABLE "EventComment" ADD CONSTRAINT "EventComment_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "EventComment"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
