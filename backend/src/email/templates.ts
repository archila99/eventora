/**
 * Every email the application sends. Never include text typed by an unverified visitor, such as a
 * name: anyone could then use Eventora to send their own message to someone else.
 */
export type TemplateData = {
  verificationCode: { code: string; minutes: number };
  existingAccount: { loginUrl: string; resetUrl: string };
  passwordReset: { url: string; minutes: number };
  passwordChanged: { resetUrl: string | null };
};
export type Template = keyof TemplateData;
export type RenderedEmail = { subject: string; text: string; html: string };

type Block = string | { code: string } | { button: string; url: string };
type Content = { subject: string; blocks: Block[] };

const content: { [T in Template]: (data: TemplateData[T]) => Content } = {
  verificationCode: ({ code, minutes }) => ({
    subject: "Your Eventora verification code",
    blocks: [
      "Enter this code to finish creating your account:",
      { code },
      `It expires in ${minutes} minutes and works only in the browser where you signed up.`,
      "Never share this code. Eventora will not ask you for it. If you didn't sign up, ignore this email.",
    ],
  }),
  existingAccount: ({ loginUrl, resetUrl }) => ({
    subject: "You already have an Eventora account",
    blocks: [
      "Someone tried to create an Eventora account with this email address, but you already have one.",
      { button: "Log in", url: loginUrl },
      `If you forgot your password, choose a new one here: ${resetUrl}`,
      "If this wasn't you, ignore this email. Nothing about your account has changed.",
    ],
  }),
  passwordReset: ({ url, minutes }) => ({
    subject: "Reset your Eventora password",
    blocks: [
      "Use this link to choose a new password:",
      { button: "Choose a new password", url },
      `It expires in ${minutes} minutes and works once.`,
      "Never share this link. If you didn't ask for it, ignore this email and your password will stay the same.",
    ],
  }),
  passwordChanged: ({ resetUrl }) => ({
    subject: "Your Eventora password was changed",
    blocks: [
      "The password of your Eventora account was just changed, and other devices were signed out.",
      resetUrl ? `If this wasn't you, reset your password now: ${resetUrl}` : "If this wasn't you, contact the person who runs the server now.",
    ],
  }),
};

export function escapeHtml(value: string): string {
  const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return value.replace(/[&<>"']/g, (c) => entities[c]);
}

export function render<T extends Template>(template: T, data: TemplateData[T]): RenderedEmail {
  const { subject, blocks } = content[template](data);
  const text = blocks.map((b) => (typeof b === "string" ? b : "code" in b ? `    ${b.code}` : `${b.button}: ${b.url}`));
  const html = blocks.map((b) => {
    if (typeof b === "string") return `<p style="margin:0 0 16px">${escapeHtml(b)}</p>`;
    if ("code" in b) return `<p style="margin:0 0 16px;font:bold 32px monospace;letter-spacing:6px">${escapeHtml(b.code)}</p>`;
    const url = escapeHtml(b.url);
    return `<p style="margin:0 0 16px"><a href="${url}" style="display:inline-block;padding:12px 20px;background:#111827;color:#ffffff;border-radius:6px;text-decoration:none">${escapeHtml(b.button)}</a></p>`
      + `<p style="margin:0 0 16px;font-size:13px;color:#4b5563">Or open: ${url}</p>`;
  });
  return {
    subject,
    text: `${text.join("\n\n")}\n\nEventora\n`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(subject)}</title></head>`
      + `<body style="margin:0;padding:24px;font:16px/1.5 sans-serif;color:#111827"><div style="max-width:480px;margin:0 auto">`
      + `${html.join("")}<p style="margin:24px 0 0;font-size:13px;color:#4b5563">Eventora</p></div></body></html>`,
  };
}
