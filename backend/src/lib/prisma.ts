import { Prisma, PrismaClient } from "@prisma/client";
import { config } from "../config/env.js";
import { withLimits } from "./databaseUrl.js";

export const prisma = new PrismaClient({
  // Pass the validated URL explicitly: Prisma otherwise reads the environment (and .env) itself.
  datasources: { db: { url: withLimits(config.databaseUrl) } },
  // Longer formats quote query values, such as password hashes, in errors that reach the logs.
  errorFormat: "minimal",
});

/**
 * A date for hand-written SQL. Columns hold UTC without a time zone, but a raw parameter would be
 * converted to the database server's own zone. Prisma's normal queries don't need this.
 */
export const utc = (date: Date) => Prisma.sql`(${date}::timestamptz AT TIME ZONE 'UTC')`;
