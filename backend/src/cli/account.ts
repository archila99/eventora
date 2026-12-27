/**
 * Answers requests about personal data: closes or erases an account, saves a copy of what is stored, corrects a name or an email
 * address, or finds and removes text that names somebody. For a trusted operator with
 * shell access, who also has to sign in as an administrator, so that the audit log says who decided:
 *   development: npm run account:manage      production: deploy/account.sh
 * Everything is typed into the terminal, because command lines are kept in the shell's history.
 */
import { writeFileSync } from "fs";
import path from "path";
import { connectAsOwner, exportFolder, reportFailure } from "./asOwner.js";
import { createPrompter, OperatorMessage } from "./terminalPrompt.js";

const HELP = `What do you want to do?
  review   show what an account wrote, or every text that contains a phrase
  close    close an account for good: nobody can sign in, and its personal data is erased in 30 days
  erase    the same, but erase the personal data now, after a verified request
  redact   remove the text of one comment or event
  export   save a copy of everything stored about a person to a file, after a verified request
  correct  change the name or email address of an account, after a verified request`;

async function main() {
  if (process.argv.length > 2) throw new OperatorMessage("This command takes no arguments.");
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new OperatorMessage("This command must be run from an interactive terminal.");
  connectAsOwner();
  const { config } = await import("../config/env.js");
  const { databaseName } = await import("../config/parseEnv.js");
  const { prisma } = await import("../lib/prisma.js");
  const { verifyPassword } = await import("../lib/password.js");
  const { RequestError } = await import("../lib/requestError.js");
  const { eraseAccount, redact, scheduleClosure, textOf } = await import("../services/closureService.js");
  const { correctAccount, personalDataOf } = await import("../services/personalDataService.js");
  const ask = createPrompter(process.stdin, process.stdout);
  // Comments may contain control characters, which could rewrite what the terminal shows.
  const show = (text: string) => console.log(text.replace(/[\p{Cc}\p{Cf}]/gu, " "));

  const find = async (typed: string) => {
    const account = await prisma.user.findFirst({ where: { OR: [{ email: typed.trim().toLowerCase() }, { id: typed.trim() }] } });
    if (!account) throw new OperatorMessage("There is no such account.");
    return account;
  };

  try {
    console.log(`Database "${databaseName(config.databaseUrl)}" (${config.nodeEnv}).`);
    const admin = await prisma.user.findUnique({ where: { email: (await ask("Your administrator email: ")).trim().toLowerCase() } });
    const password = await ask("Your password (hidden): ", { hidden: true });
    if (!admin || admin.role !== "ADMIN" || admin.deletedAt || !(await verifyPassword(password, admin.password))) throw new OperatorMessage("That is not an active administrator.");

    console.log(HELP);
    const action = (await ask("Action: ")).trim();
    if (action === "review") {
      const typed = (await ask("Account (email or ID), or a phrase in quotes: ")).trim();
      const phrase = /^"(.{3,})"$/.exec(typed)?.[1];
      const texts = await textOf(phrase ? { phrase } : { userId: (await find(typed)).id });
      for (const t of texts) show(`${t.kind} ${t.id}: ${t.text}`);
      console.log(`${texts.length} texts. Use "redact" to remove one.`);
    } else if (action === "redact") {
      const kind = (await ask("comment or event: ")).trim();
      if (kind !== "comment" && kind !== "event") throw new OperatorMessage("Nothing was changed.");
      const id = (await ask("ID: ")).trim();
      if ((await ask("The text is removed for good. Type \"redact\" to continue: ")).trim() !== "redact") throw new OperatorMessage("Nothing was changed.");
      await redact(kind, id, admin.id);
      console.log("The text was removed.");
    } else if (action === "export") {
      const folder = exportFolder();
      const account = await find(await ask("Account (email or ID): "));
      const data = await personalDataOf(account.id, admin.id);
      const name = `account-${account.id}-${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}.json`;
      // "wx" never overwrites a file or follows a link that is already there.
      writeFileSync(path.join(folder, name), JSON.stringify(data, null, 2) + "\n", { mode: 0o600, flag: "wx" });
      console.log(`Saved ${name}. Read it before you send it: a moderator's reason may name somebody else.`);
    } else if (action === "correct") {
      const account = await find(await ask("Account (email or ID): "));
      show(`${account.email}, ${account.name}, ${account.role}, ID ${account.id}`);
      const field = (await ask("name or email: ")).trim();
      if (field !== "name" && field !== "email") throw new OperatorMessage("Nothing was changed.");
      const value = (await ask(`New ${field}: `)).trim();
      if (field === "email") console.log("Every device is signed out. Continue only if the person has proved that they read the new mailbox.");
      if ((await ask(`Type "correct ${account.email}" to continue: `)).trim() !== `correct ${account.email}`) throw new OperatorMessage("Nothing was changed.");
      await correctAccount(account.id, admin.id, field, value);
      console.log("Corrected.");
    } else if (action === "close" || action === "erase") {
      const account = await find(await ask("Account (email or ID): "));
      const events = await prisma.event.findMany({ where: { artistId: account.id, status: "APPROVED", startsAt: { gt: new Date() } }, select: { _count: { select: { tickets: { where: { status: "SOLD" } } } } } });
      const [holds, tickets] = await Promise.all([
        prisma.reservation.count({ where: { userId: account.id, status: "ACTIVE" } }), prisma.ticket.count({ where: { userId: account.id, status: "SOLD", event: { startsAt: { gt: new Date() } } } }),
      ]);
      show(`${account.email}, ${account.name}, ${account.role}, ID ${account.id}`);
      if (account.anonymisedAt) throw new OperatorMessage("This account was erased already.");
      const sold = events.reduce((sum, e) => sum + e._count.tickets, 0);
      console.log(`Unpaid reservations: ${holds}, which are released now. Bought tickets for upcoming events: ${tickets}, which stay valid.`);
      console.log(`Upcoming events: ${events.length} with ${sold} sold tickets. ${action === "close" ? "They are hidden now, and cancelled and refunded (simulated) in 30 days." : "They are cancelled and refunded (simulated) now."}`);
      let removeComments = false;
      if (action === "erase") {
        const answer = (await ask("Remove the text of all their comments too? (yes or no): ")).trim();
        if (answer !== "yes" && answer !== "no") throw new OperatorMessage("Nothing was changed.");
        removeComments = answer === "yes";
        console.log("Erasing can't be undone.");
      }
      if ((await ask(`Type "${action} ${account.email}" to continue: `)).trim() !== `${action} ${account.email}`) throw new OperatorMessage("Nothing was changed.");
      if (action === "close") {
        const { changed, dueAt } = await scheduleClosure(account.id, admin.id);
        console.log(`${changed ? "Closed" : "Closed already"}. The personal data is erased on ${dueAt?.toISOString().slice(0, 10)}. Until then an administrator can reactivate the account.`);
      } else {
        const { eventsCancelled } = await eraseAccount(account.id, admin.id, { removeComments });
        console.log(`Erased. Events cancelled: ${eventsCancelled}.`);
      }
      const left = (await textOf({ userId: account.id })).length;
      if (left) console.log(`${left} comments and events of account ${account.id} still have text. Read them with "review", because they may name somebody.`);
    } else throw new OperatorMessage("Nothing was changed.");
  } catch (error) {
    if (error instanceof RequestError) throw new OperatorMessage(error.message);
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => reportFailure(error, "The command did not finish"));
