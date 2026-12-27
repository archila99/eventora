/** Stands in for Resend, Have I Been Pwned and Cloudflare Turnstile in the acceptance test. Keeps emails in memory and never sends anything. */
import { readFileSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import { createServer as createHttps } from "node:https";

const emails = [];
/** Answers for the tokens of e2e/bot-check.ts, which say what they were made for. Each works once. */
const used = new Set();
function verify(request) {
  const { secret, response } = JSON.parse(request);
  const [state, action, hostname] = response.split("|");
  const success = state === "ok" && secret.startsWith("0x") && !used.has(response);
  used.add(response);
  return success ? { success, action, hostname } : { success, "error-codes": ["invalid-input-response"] };
}

createHttps({ key: readFileSync("/test/key.pem"), cert: readFileSync("/test/cert.pem") }, async (req, res) => {
  if (req.headers.host === "api.pwnedpasswords.com") return res.end(`${"0".repeat(35)}:0`);
  if (req.headers.host === "challenges.cloudflare.com" && req.url === "/turnstile/v0/siteverify") {
    let request = "";
    for await (const chunk of req) request += chunk;
    return res.setHeader("Content-Type", "application/json").end(JSON.stringify(verify(request)));
  }
  if (req.method !== "POST" || req.url !== "/emails" || !/^Bearer re_/.test(req.headers.authorization ?? "")) return res.writeHead(404).end();
  let body = "";
  for await (const chunk of req) body += chunk;
  emails.push(JSON.parse(body));
  res.setHeader("Content-Type", "application/json").end(JSON.stringify({ id: `test-${emails.length}` }));
}).listen(443);
createHttp((_req, res) => res.setHeader("Content-Type", "application/json").end(JSON.stringify(emails))).listen(8025);
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => process.exit(0));
