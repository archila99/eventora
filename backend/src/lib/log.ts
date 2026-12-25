import { AsyncLocalStorage } from "async_hooks";

type Level = "info" | "warn" | "error";
export type Fields = Record<string, string | number | boolean | undefined>;
export type Entry = { time: string; level: Level; event: string; requestId?: string } & Fields;

/** Set by app.ts. Until then, so also when the configuration can't be read, lines are plain text. */
let environment = "development";
export const logFor = (nodeEnv: string) => { environment = nodeEnv; };

/** Makes every line written while answering a request carry that request's ID. */
export const currentRequest = new AsyncLocalStorage<{ requestId: string }>();

/**
 * One line per event: JSON in production, short text in development. Tests see only warnings and errors.
 * Give it names, codes and numbers. Never pass request bodies, search terms, cookies, codes, tokens or email
 * addresses: nothing here can recognise and remove them.
 */
export function log(level: Level, event: string, fields: Fields = {}): void {
  if (level === "info" && environment === "test") return;
  const entry: Entry = { time: new Date().toISOString(), level, event, ...currentRequest.getStore(), ...fields };
  const { time: _, level: _level, event: _event, stack, ...rest } = entry;
  const line = environment === "production" ? JSON.stringify(entry)
    : [`[${event}]`, ...Object.entries(rest).filter(([, value]) => value !== undefined).map(([key, value]) => `${key}=${value}`)].join(" ") + (stack ? `\n${stack}` : "");
  if (level === "info") console.log(line);
  else if (level === "warn") console.warn(line);
  else console.error(line);
}

/**
 * What is worth knowing about an error. PostgreSQL adds the refused row to some messages, which can hold a
 * password hash or an address, so that part is removed.
 */
export function describe(error: unknown): Fields {
  if (!(error instanceof Error)) return { error: typeof error };
  const { code, errorCode, meta } = error as { code?: unknown; errorCode?: unknown; meta?: { code?: unknown } };
  return {
    error: error.name,
    code: [code, errorCode].find((c) => typeof c === "string") as string | undefined,
    sqlState: typeof meta?.code === "string" ? meta.code : undefined,
    message: withoutRow(error.message),
    stack: error.stack?.split("\n").filter((line) => /^\s+at /.test(line)).join("\n"),
  };
}

const withoutRow = (message: string) =>
  message.replace(/(detail: Some\()"(?:[^"\\]|\\.)*"/g, "$1removed").replace(/DETAIL:[\s\S]*/, "DETAIL: removed").slice(0, 1000);
