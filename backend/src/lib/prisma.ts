import { PrismaClient } from "@prisma/client";
import { config } from "../config/env.js";

export const prisma = new PrismaClient({
  // Pass the validated URL explicitly: Prisma otherwise reads the environment (and .env) itself.
  datasources: { db: { url: config.databaseUrl } },
  // Longer formats quote query values, such as password hashes, in errors that reach the logs.
  errorFormat: "minimal",
});
