/**
 * Fictional demonstration data for local development only. Creates no administrator.
 *   npm run db:seed -- --confirm eventora_dev
 * SEED_DEMO_PASSWORD (backend/.env) becomes the password of the demo accounts.
 */
import { loadEnvFile } from "../src/config/loadEnvFile.js";
import { seedIdentityProblem, seedTargetProblem } from "./devSeedGuards.js";

const ARTIST = "demo-artist@example.com";
const ATTENDEE = "demo-user@example.com";

function refuse(problem: string): never {
  console.error(`Refusing to seed: ${problem}.`);
  process.exit(1);
}

function futureDate(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

async function main() {
  loadEnvFile();
  const problem = seedTargetProblem(process.env, process.argv.slice(2));
  if (problem) refuse(problem);

  const { hashPassword, passwordProblem: problemWith } = await import("../src/lib/password.js");
  const demoPassword = process.env.SEED_DEMO_PASSWORD ?? "";
  const passwordProblem = problemWith(demoPassword, ARTIST) ?? problemWith(demoPassword, ATTENDEE);
  if (passwordProblem) refuse(`SEED_DEMO_PASSWORD is not acceptable (${passwordProblem.toLowerCase()})`);

  const { prisma } = await import("../src/lib/prisma.js");
  const { eventTimes } = await import("../src/lib/eventTime.js");
  try {
    const [row] = await prisma.$queryRaw<Array<{ name: string; purpose: string | null }>>`
      SELECT current_database() AS name, shobj_description(oid, 'pg_database') AS purpose
      FROM pg_database WHERE datname = current_database()`;
    const identityProblem = seedIdentityProblem(row);
    if (identityProblem) refuse(identityProblem);

    const password = await hashPassword(demoPassword);
    await prisma.$transaction(async (tx) => {
      const account = (email: string, name: string, role: string) =>
        tx.user.upsert({ where: { email }, update: {}, create: { email, name, role, password, emailVerifiedAt: new Date() } });
      const venue = async (name: string, maxCapacity: number) =>
        (await tx.location.findFirst({ where: { name } })) ?? tx.location.create({ data: { name, maxCapacity } });
      const slot = async (name: string, startTime: string, endTime: string) =>
        (await tx.timeSlot.findFirst({ where: { name } })) ?? tx.timeSlot.create({ data: { name, startTime, endTime } });

      const artist = await account(ARTIST, "Demo Artist", "ARTIST");
      await account(ATTENDEE, "Demo User", "USER");
      const hall = await venue("Demo Riverside Hall", 1000);
      const club = await venue("Demo Lantern Club", 120);
      const afternoon = await slot("Afternoon", "13:00", "17:00");
      const evening = await slot("Evening", "18:00", "22:00");

      const events = [
        { title: "Demo: Midwinter Strings", description: "A fictional chamber concert.", locationId: hall.id, slot: evening, date: futureDate(21), capacity: 200, imageUrl: "/images/city-1.jpg" },
        { title: "Demo: Lantern Sessions", description: "A fictional small-venue show, handy for testing sell-outs.", locationId: club.id, slot: afternoon, date: futureDate(35), capacity: 4, imageUrl: "/images/city-5.jpg" },
      ];
      for (const { slot, ...event } of events) {
        if (!(await tx.event.findFirst({ where: { artistId: artist.id, title: event.title } }))) {
          await tx.event.create({ data: { ...event, artistId: artist.id, timeSlotId: slot.id, ...eventTimes(event.date, slot.startTime, slot.endTime) } });
        }
      }
    });
    console.log(`Development data ready. Demo accounts: ${ARTIST}, ${ATTENDEE} (password: your SEED_DEMO_PASSWORD).`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  // Query errors can include arguments such as the password hash, so report only the type.
  const known = (error as Error)?.name === "ConfigError";
  console.error(known ? (error as Error).message : `Seeding failed (${(error as Error)?.name ?? "unknown error"}).`);
  process.exit(1);
});
