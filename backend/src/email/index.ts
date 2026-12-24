import path from "path";
import { fileURLToPath } from "url";
import { config } from "../config/env.js";
import type { AppConfig } from "../config/parseEnv.js";
import { FileSender, MemorySender } from "./localSenders.js";
import { ResendSender } from "./resendSender.js";
import type { EmailSender } from "./types.js";

/** backend/.mail, whether running from src/ or dist/. Ignored by Git and Docker. */
const MAIL_DIRECTORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", ".mail");

export function createEmailSender(email: AppConfig["email"]): EmailSender {
  switch (email.provider) {
    case "resend": return new ResendSender(email);
    case "file": return new FileSender(MAIL_DIRECTORY);
    case "memory": return new MemorySender();
  }
}

export const emailSender = createEmailSender(config.email);
