import { randomUUID } from "crypto";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { render, type RenderedEmail, type Template } from "./templates.js";
import type { EmailFailure, EmailMessage, EmailResult, EmailSender } from "./types.js";

/** Development only: saves each email as a text file instead of sending it. */
export class FileSender implements EmailSender {
  constructor(private readonly directory: string) {}

  async send<T extends Template>(message: EmailMessage<T>): Promise<EmailResult> {
    const id = randomUUID();
    try {
      const { subject, text } = render(message.template, message.data);
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      const file = path.join(this.directory, `${new Date().toISOString().replace(/[:.]/g, "-")}-${message.template}-${id.slice(0, 8)}.txt`);
      await writeFile(file, `To: ${message.to}\nSubject: ${subject}\n\n${text}`, { mode: 0o600 });
      console.log(`[email] Not sent. Saved to ${file}`);
      return { ok: true, id };
    } catch {
      console.error("[email] could not save the email");
      return { ok: false, reason: "unavailable" };
    }
  }
}

/** Tests only: keeps emails in memory, and can be told to fail. */
export class MemorySender implements EmailSender {
  readonly sent: Array<EmailMessage & RenderedEmail> = [];
  failWith: EmailFailure | undefined;

  async send<T extends Template>(message: EmailMessage<T>): Promise<EmailResult> {
    if (this.failWith) return { ok: false, reason: this.failWith };
    this.sent.push({ ...(message as EmailMessage), ...render(message.template, message.data) });
    return { ok: true, id: randomUUID() };
  }
}
