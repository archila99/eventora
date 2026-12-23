import { z } from "zod";

/** The one place email addresses are validated and normalised before being stored or looked up. */
export const emailAddress = z.string().email().transform((s) => s.trim().toLowerCase());
