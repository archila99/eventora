import { z, type ZodError } from "zod";

const kind = (value: unknown) => (value === null ? "null" : Array.isArray(value) ? "array" : Number.isNaN(value) ? "nan" : typeof value);

/*
 * The wording of messages that people see. Zod's own changes between versions, and version 4 says
 * "Too big: expected string to have <=100 characters". Messages given in a schema come first.
 */
z.config({
  customError: (issue) => {
    switch (issue.code) {
      case "invalid_type":
        if (issue.input === undefined) return "Required";
        // Text such as "Infinity" turned into a number.
        if (issue.expected === "number" && typeof issue.input === "number" && !Number.isNaN(issue.input)) return "Expected a finite number";
        return issue.expected === "int" ? "Expected integer, received float" : `Expected ${issue.expected}, received ${kind(issue.input)}`;
      case "invalid_value": {
        if (issue.input === undefined) return "Required";
        const options = issue.values.map((v) => `'${String(v)}'`).join(" | ");
        return typeof issue.input === "string" ? `Invalid enum value. Expected ${options}, received '${issue.input}'` : `Expected ${options}, received ${kind(issue.input)}`;
      }
      case "too_small":
        return issue.origin === "string" ? `String must contain at least ${issue.minimum} character(s)`
          : `Number must be greater than ${issue.inclusive ? "or equal to " : ""}${issue.minimum}`;
      case "too_big":
        return issue.origin === "string" ? `String must contain at most ${issue.maximum} character(s)`
          : `Number must be less than ${issue.inclusive ? "or equal to " : ""}${issue.maximum}`;
      case "invalid_format":
        return `Invalid ${issue.format}`;
      default:
        return undefined;
    }
  },
});

/**
 * Length limits for text: `z.string().check(characters(1, 100))`. Use this instead of `.min` and `.max`, which
 * count an emoji as one character since Zod 4. Browsers' `maxLength` and our limits count it as two.
 */
export const characters = (minimum: number, maximum: number) => (ctx: z.core.ParsePayload<string>) => {
  const { value: input, issues } = ctx;
  if (input.length < minimum) issues.push({ code: "too_small", origin: "string", minimum, inclusive: true, input });
  if (input.length > maximum) issues.push({ code: "too_big", origin: "string", maximum, inclusive: true, input });
};

/** The first problem as one readable sentence, such as "title: String must contain at most 100 character(s)". */
export function problem(error: ZodError): string {
  const { path, message } = error.issues[0];
  return path.length ? `${path.join(".")}: ${message}` : message;
}
