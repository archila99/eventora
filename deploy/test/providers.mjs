/** Stands in for Resend and Have I Been Pwned in the acceptance test. Keeps emails in memory and never sends anything. */
import { readFileSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import { createServer as createHttps } from "node:https";

const emails = [];
createHttps({ key: readFileSync("/test/key.pem"), cert: readFileSync("/test/cert.pem") }, async (req, res) => {
  if (req.headers.host === "api.pwnedpasswords.com") return res.end(`${"0".repeat(35)}:0`);
  if (req.method !== "POST" || req.url !== "/emails" || !/^Bearer re_/.test(req.headers.authorization ?? "")) return res.writeHead(404).end();
  let body = "";
  for await (const chunk of req) body += chunk;
  emails.push(JSON.parse(body));
  res.setHeader("Content-Type", "application/json").end(JSON.stringify({ id: `test-${emails.length}` }));
}).listen(443);
createHttp((_req, res) => res.setHeader("Content-Type", "application/json").end(JSON.stringify(emails))).listen(8025);
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => process.exit(0));
