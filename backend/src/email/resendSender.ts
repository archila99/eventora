import { log } from "../lib/log.js";
import { render, type Template } from "./templates.js";
import type { EmailFailure, EmailMessage, EmailResult, EmailSender } from "./types.js";

type Options = { apiKey: string; from: string; endpoint?: string; timeoutMs?: number; retryDelayMs?: number };
type Attempt = EmailResult & { retry?: boolean; detail: string };

const failure = (reason: EmailFailure, detail: string, retry = false): Attempt => ({ ok: false, reason, detail, retry });

/** https://resend.com/docs/api-reference/errors */
function classify(status: number, name: string): Attempt {
  const detail = `${status} ${name}`;
  if (name === "daily_quota_exceeded" || name === "monthly_quota_exceeded") return failure("quota", detail);
  if (status >= 500 || status === 429 || name === "concurrent_idempotent_requests") return failure("unavailable", detail, true);
  return failure("rejected", detail);
}

export class ResendSender implements EmailSender {
  constructor(private readonly options: Options) {}

  async send<T extends Template>(message: EmailMessage<T>): Promise<EmailResult> {
    const started = Date.now();
    // Rendered once: the provider refuses a repeated key if the content differs at all.
    const body = JSON.stringify({ from: this.options.from, to: [message.to], ...render(message.template, message.data) });
    let result = await this.attempt(body, message.idempotencyKey);
    if (result.retry) {
      await new Promise((resolve) => setTimeout(resolve, this.options.retryDelayMs ?? 1000));
      result = await this.attempt(body, message.idempotencyKey);
    }
    // Never log the address, the content or the provider's message, which can quote them.
    const ms = Date.now() - started;
    if (result.ok) log("info", "email_sent", { template: message.template, id: result.id, ms });
    else log("error", "email_failed", { template: message.template, reason: result.reason, detail: result.detail, ms });
    return result.ok ? { ok: true, id: result.id } : { ok: false, reason: result.reason };
  }

  private async attempt(body: string, idempotencyKey: string): Promise<Attempt> {
    try {
      const response = await fetch(this.options.endpoint ?? "https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${this.options.apiKey}`, "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 5000),
      });
      const reply = (await response.json().catch(() => null)) as { id?: unknown; name?: unknown } | null;
      if (response.ok) return { ok: true, id: safe(reply?.id), detail: "" };
      return classify(response.status, safe(reply?.name));
    } catch (error) {
      return failure("unavailable", error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network error", true);
    }
  }
}

/** Identifiers from the provider go to the log, so accept only what an identifier can contain. */
function safe(value: unknown): string {
  return typeof value === "string" && /^[\w-]{1,64}$/.test(value) ? value : "unknown";
}
