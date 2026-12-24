/**
 * Sends one real email through Resend, to check the key, sender and domain.
 *   development: npm run email:test      production: node dist/cli/testEmail.js
 */
import { randomUUID } from "crypto";
import { emailAddress } from "../lib/emailAddress.js";
import { createPrompter, OperatorMessage } from "./terminalPrompt.js";

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new OperatorMessage("This command must be run from an interactive terminal.");
  const { config } = await import("../config/env.js");
  if (config.email.provider !== "resend") throw new OperatorMessage("Set EMAIL_PROVIDER=resend, EMAIL_FROM and RESEND_API_KEY first");
  const to = emailAddress.safeParse(await createPrompter(process.stdin, process.stdout)("Send a test email to: "));
  if (!to.success) throw new OperatorMessage("Email address is not valid");
  const { emailSender } = await import("../email/index.js");
  // An example code: it belongs to no account.
  const result = await emailSender.send({ to: to.data, template: "verificationCode", data: { code: "000000", minutes: 10 }, idempotencyKey: `test/${randomUUID()}` });
  if (!result.ok) throw new OperatorMessage(`Not sent: ${result.reason}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Test email failed");
  process.exitCode = 1;
});
