import { PrismaClient } from "@prisma/client";
import { config } from "../config/env.js";

// Pass the validated URL explicitly: Prisma otherwise reads the environment (and .env) itself.
export const prisma = new PrismaClient({ datasources: { db: { url: config.databaseUrl } } });
