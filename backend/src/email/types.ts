import type { Template, TemplateData } from "./templates.js";

export type EmailMessage<T extends Template = Template> = {
  to: string;
  template: T;
  data: TemplateData[T];
  /** Unique to this email. If a request is repeated, the provider delivers only once. */
  idempotencyKey: string;
};

/**
 * `quota`: the sending limit is used up. `rejected`: repeating it can't help, usually a settings
 * problem. `unavailable`: the provider failed or didn't answer, so the email may have been sent.
 */
export type EmailFailure = "quota" | "rejected" | "unavailable";
export type EmailResult = { ok: true; id: string } | { ok: false; reason: EmailFailure };

/** Reports failure in its result and never throws, so callers must decide what the user sees. */
export interface EmailSender {
  send<T extends Template>(message: EmailMessage<T>): Promise<EmailResult>;
}
