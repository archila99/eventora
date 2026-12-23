/**
 * Creates the first administrator. Run by a trusted operator with shell access:
 *   development: npm run admin:create      production: node dist/cli/createAdmin.js
 * The password is only ever read from a hidden terminal prompt.
 */
import { ConfigError } from "../config/parseEnv.js";
import { createPrompter, OperatorMessage } from "./terminalPrompt.js";

async function main() {
  if (process.argv.length > 2) {
    throw new OperatorMessage("This command takes no arguments. Never put a password on the command line.");
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new OperatorMessage("This command must be run from an interactive terminal.");
  }
  const { config } = await import("../config/env.js");
  const { prisma } = await import("../lib/prisma.js");
  const { AdminProvisioningError, createInitialAdmin } = await import("../services/adminService.js");
  const { databaseName } = await import("../config/parseEnv.js");
  try {
    const ask = createPrompter(process.stdin, process.stdout);
    console.log(`Creating the first administrator in database "${databaseName(config.databaseUrl)}" (${config.nodeEnv}).`);
    const email = await ask("Email: ");
    const name = await ask("Name: ");
    const password = await ask("Password (hidden, 14+ characters): ", { hidden: true });
    if (password !== await ask("Repeat password (hidden): ", { hidden: true })) {
      throw new AdminProvisioningError("Passwords do not match");
    }
    const admin = await createInitialAdmin({ email, name, password });
    console.log(`Administrator created: ${admin.email}`);
  } catch (error) {
    if (error instanceof AdminProvisioningError) throw new OperatorMessage(error.message);
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  // Prisma messages can include query arguments, so unexpected errors are reported by type only.
  const known = error instanceof OperatorMessage || error instanceof ConfigError;
  const code = (error as { code?: unknown })?.code;
  console.error(known ? (error as Error).message
    : `Administrator was not created (${(error as Error)?.name ?? "unknown error"}${typeof code === "string" ? ` ${code}` : ""}).`);
  process.exitCode = 1;
});
