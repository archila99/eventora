import { databaseNow } from "../lib/bookingTransaction.js";
import { describe, log } from "../lib/log.js";
import { prisma, utc } from "../lib/prisma.js";
import { RequestError } from "../lib/requestError.js";
import { eraseAccount, redact } from "./closureService.js";

/** The approved periods. The privacy notice names the same ones. */
export const COMMENT_TEXT_DAYS = 90;
export const AUDIT_MONTHS = 12;
const DAY = 86_400_000;

/** Small steps, so that no lock is held for long, and an end, so that one night's work stays limited. The next night goes on. */
const ACCOUNTS_PER_RUN = 200;
const BATCH = 500;
const BATCHES_PER_RUN = 200;

async function inBatches(step: () => Promise<number>): Promise<number> {
  let total = 0;
  for (let i = 0; i < BATCHES_PER_RUN; i++) {
    const done = await step();
    total += done;
    if (done < BATCH) break;
  }
  return total;
}

/**
 * The nightly maintenance. Every step finds its own work, so running it twice, at the same time or after a crash
 * is harmless. Returns numbers only. `failed` counts accounts that will be tried again the next night.
 */
export async function applyRetention(): Promise<{ accountsErased: number; commentsEmptied: number; auditRecordsDeleted: number; failed: number }> {
  const now = await databaseNow(prisma);
  const due = await prisma.user.findMany({ where: { closureDueAt: { lte: now } }, orderBy: { closureDueAt: "asc" }, take: ACCOUNTS_PER_RUN, select: { id: true } });
  let accountsErased = 0; let failed = 0;
  for (const { id } of due) {
    // One account that is in use or unusual must not stop the others.
    try { if ((await eraseAccount(id, null, { onlyIfDue: true })).changed) accountsErased++; } catch (error) {
      failed++;
      log("error", "scheduled_erasure_failed", { userId: id, ...describe(error) });
    }
  }

  const textUntil = utc(new Date(now.getTime() - COMMENT_TEXT_DAYS * DAY));
  // SKIP LOCKED: a comment that somebody is changing right now waits for the next night.
  const commentsEmptied = await inBatches(() => prisma.$executeRaw`
    UPDATE "EventComment" SET content = '' WHERE id IN (
      SELECT id FROM "EventComment" WHERE content <> '' AND ("withdrawnAt" <= ${textUntil} OR "hiddenAt" <= ${textUntil})
      ORDER BY id LIMIT ${BATCH} FOR NO KEY UPDATE SKIP LOCKED)`);

  const auditUntil = new Date(now);
  auditUntil.setUTCMonth(auditUntil.getUTCMonth() - AUDIT_MONTHS);
  const auditRecordsDeleted = await inBatches(() => prisma.$executeRaw`
    DELETE FROM "AuditLog" WHERE id IN (
      SELECT id FROM "AuditLog" WHERE "createdAt" < ${utc(auditUntil)} ORDER BY "createdAt" LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)`);
  return { accountsErased, commentsEmptied, auditRecordsDeleted, failed };
}

const LINE = /^(erased|closing|comment|event|withdrawn) ([a-z0-9-]{1,64}) (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ)( comments)?$/i;

/**
 * Repeats on a restored database what happened after its backup was made. `record` comes from deploy/erasures.sh, one line each:
 *   erased USER_ID TIME [comments]     closing USER_ID DUE     comment ID TIME     event ID TIME
 *   withdrawn COMMENT_ID TIME
 * Refuses a damaged record before it changes anything, and stops at the first failure: the site must stay closed then.
 * People and texts that the backup doesn't contain need nothing.
 */
export async function reapplyErasures(record: string): Promise<{ accountsErased: number; closuresRestored: number; textsRedacted: number; commentsWithdrawn: number }> {
  const lines = record.split("\n").map((line) => line.trim()).filter(Boolean).map((line, i) => {
    const match = LINE.exec(line);
    if (!match || (match[4] && match[1] !== "erased")) throw new Error(`The erasure record is damaged at line ${i + 1}`);
    return { kind: match[1], id: match[2], time: new Date(match[3]), removeComments: !!match[4] };
  });
  const result = { accountsErased: 0, closuresRestored: 0, textsRedacted: 0, commentsWithdrawn: 0 };
  for (const { kind, id, time, removeComments } of lines) {
    try {
      if (kind === "erased") result.accountsErased += Number((await eraseAccount(id, null, { removeComments })).changed);
      else if (kind === "closing") {
        // Closed again with its old date. The caller runs applyRetention next, which erases it if that has passed.
        const restored = await prisma.$executeRaw`
          UPDATE "User" SET "deletedAt" = coalesce("deletedAt", ${utc(new Date())}), "closureDueAt" = ${utc(time)}
          WHERE id = ${id} AND "anonymisedAt" IS NULL AND "closureDueAt" IS NULL AND role <> 'ADMIN'`;
        await prisma.session.deleteMany({ where: { userId: id } });
        if (restored) await prisma.event.updateMany({ where: { artistId: id, startsAt: { gt: new Date() }, accountRestrictedAt: null }, data: { accountRestrictedAt: new Date() } });
        result.closuresRestored += restored;
      } else if (kind === "withdrawn") {
        // With its old time, so that the 90 days until its text is deleted don't start again.
        result.commentsWithdrawn += await prisma.$executeRaw`UPDATE "EventComment" SET "withdrawnAt" = ${utc(time)} WHERE id = ${id} AND "withdrawnAt" IS NULL`;
      } else { await redact(kind as "comment" | "event", id, null); result.textsRedacted++; }
    } catch (error) {
      if (!(error instanceof RequestError && error.status === 404)) throw error;
    }
  }
  return result;
}
