import type { ZodError } from "zod";

/** The first problem as one readable sentence, such as "title: String must contain at most 100 character(s)". */
export function problem(error: ZodError): string {
  const { path, message } = error.issues[0];
  return path.length ? `${path.join(".")}: ${message}` : message;
}
