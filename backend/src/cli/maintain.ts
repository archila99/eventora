/**
 * Applies the retention periods. Run every night by deploy/retention.sh:
 *   development: npm run retention:run      production: node dist/cli/maintain.js
 * With --after-restore it first reads the erasure record from standard input and repeats those erasures: see deploy/restore.sh.
 * Prints numbers only.
 */
import { text } from "stream/consumers";
import { connectAsOwner, reportFailure } from "./asOwner.js";
import { OperatorMessage } from "./terminalPrompt.js";

async function main() {
  const [option, ...rest] = process.argv.slice(2);
  if (rest.length || (option !== undefined && option !== "--after-restore")) throw new OperatorMessage("The only option is --after-restore.");
  connectAsOwner();
  const { prisma } = await import("../lib/prisma.js");
  const { applyRetention, reapplyErasures } = await import("../services/retentionService.js");
  try {
    if (option) {
      const { accountsErased, closuresRestored, textsRedacted, commentsWithdrawn } = await reapplyErasures(await text(process.stdin));
      console.log(`Repeated after the restore: ${accountsErased} accounts erased, ${closuresRestored} pending closures, ${textsRedacted} texts removed, ${commentsWithdrawn} comments withdrawn.`);
    }
    const { accountsErased, commentsEmptied, auditRecordsDeleted, failed } = await applyRetention();
    console.log(`Retention: ${accountsErased} accounts erased, ${commentsEmptied} comment texts deleted, ${auditRecordsDeleted} audit records deleted, ${failed} failed.`);
    if (failed) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  // The one plain error of ours: it names a line number and no content.
  const damaged = error instanceof Error && error.message.startsWith("The erasure record is damaged");
  reportFailure(damaged ? new OperatorMessage(error.message) : error, "The maintenance did not finish");
});
