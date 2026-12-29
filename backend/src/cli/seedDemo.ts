/**
 * Fills a site with fictional venues, artists and events, so that visitors of the demonstration see something:
 *   sudo docker compose exec app node dist/cli/seedDemo.js --confirm demo
 * Safe to run again: it only adds what is missing, so it also replaces events that are over. Changes nothing that exists.
 * Nobody can sign in as the artists: their passwords are random and never shown.
 */
import { randomBytes } from "node:crypto";
import { auditLog } from "../lib/audit.js";
import { hashPassword } from "../lib/password.js";
import { prisma } from "../lib/prisma.js";
import { publishEvent } from "../services/eventService.js";

const NOTE = "This is a fictional demonstration event. It does not take place.";
const ARTISTS = { luna: "Luna Hart Trio", north: "Northlight Collective", velvet: "The Velvet Static" } as const;
const VENUES = { hall: ["Riverside Hall", 800], club: ["The Lantern Club", 120], garden: ["Harbour Garden Stage", 400] } as const;
const SLOTS = { afternoon: ["Afternoon", "13:00", "17:00"], evening: ["Evening", "18:00", "21:00"] } as const;

type Demo = { title: string; text: string; artist: keyof typeof ARTISTS; venue: keyof typeof VENUES; slot: keyof typeof SLOTS; days: number; capacity: number; image: number };
const EVENTS: Demo[] = [
  { title: "Midwinter Strings", text: "An evening of quiet chamber music by candlelight, from old folk tunes to new pieces.", artist: "luna", venue: "hall", slot: "evening", days: 12, capacity: 300, image: 1 },
  { title: "Vinyl Sunday", text: "Bring a favourite record and hear it on a proper sound system, with stories from the people who made it.", artist: "velvet", venue: "club", slot: "afternoon", days: 19, capacity: 60, image: 2 },
  { title: "City After Dark", text: "Slow electronic music and live visuals inspired by the city at night.", artist: "north", venue: "hall", slot: "evening", days: 33, capacity: 500, image: 3 },
  { title: "Open Mic at the Lantern", text: "Ten short sets by new voices. Songs, poems and anything in between.", artist: "luna", venue: "club", slot: "evening", days: 45, capacity: 100, image: 5 },
  { title: "Rhythm Workshop Live", text: "Four percussionists, one stage, and a last piece that the audience plays along with.", artist: "velvet", venue: "hall", slot: "afternoon", days: 61, capacity: 250, image: 6 },
  { title: "Spring in the Garden", text: "An afternoon of acoustic music outdoors by the water. Bring a blanket.", artist: "luna", venue: "garden", slot: "afternoon", days: 110, capacity: 350, image: 4 },
  { title: "Static & Stage Lights", text: "Loud guitars, bright lights and the first performance of a new album.", artist: "velvet", venue: "hall", slot: "evening", days: 128, capacity: 700, image: 1 },
  { title: "Harbour Sunset Sessions", text: "House and downtempo while the sun goes down over the harbour.", artist: "north", venue: "garden", slot: "evening", days: 172, capacity: 400, image: 4 },
];

async function artist(key: keyof typeof ARTISTS): Promise<string> {
  const email = `demo-${key}@example.com`;
  const found = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (found) return found.id;
  const password = await hashPassword(randomBytes(32).toString("base64url"));
  return (await prisma.user.create({ data: { email, name: ARTISTS[key], role: "ARTIST", password, emailVerifiedAt: new Date() }, select: { id: true } })).id;
}

const venue = (key: keyof typeof VENUES) => prisma.$transaction(async (tx) => {
  const [name, maxCapacity] = VENUES[key];
  const found = await tx.location.findFirst({ where: { name } });
  if (found) return found.id;
  const { id } = await tx.location.create({ data: { name, maxCapacity } });
  await auditLog("LOCATION_CREATED", "Location", id, null, { name, maxCapacity }, tx);
  return id;
});

const slot = (key: keyof typeof SLOTS) => prisma.$transaction(async (tx) => {
  const [name, startTime, endTime] = SLOTS[key];
  // One with these hours may exist under another name.
  const found = await tx.timeSlot.findFirst({ where: { startTime, endTime, isActive: true } });
  if (found) return found.id;
  const { id } = await tx.timeSlot.create({ data: { name, startTime, endTime } });
  await auditLog("TIME_SLOT_CREATED", "TimeSlot", id, null, { name, startTime, endTime }, tx);
  return id;
});

export async function seedDemo(): Promise<{ added: number; skipped: string[] }> {
  let added = 0; const skipped: string[] = [];
  for (const e of EVENTS) {
    const artistId = await artist(e.artist);
    if (await prisma.event.findFirst({ where: { artistId, title: e.title, endsAt: { gt: new Date() } }, select: { id: true } })) continue;
    try {
      await publishEvent(artistId, {
        locationId: await venue(e.venue), timeSlotId: await slot(e.slot), date: new Date(Date.now() + e.days * 86_400_000).toISOString().slice(0, 10),
        capacity: e.capacity, title: e.title, description: `${e.text}\n\n${NOTE}`, imageUrl: `/images/city-${e.image}.jpg`,
      });
      added++;
    } catch (error) {
      // Such as a venue that was deactivated or is taken that day. The others can still be added.
      skipped.push(`${e.title}: ${error instanceof Error ? error.message : "failed"}`);
    }
  }
  return { added, skipped };
}

if (process.argv[1]?.includes("seedDemo")) {
  if (process.argv.slice(2).join(" ") !== "--confirm demo") {
    console.error("This adds fictional events to the database of this site. Run it again with: --confirm demo");
    process.exitCode = 1;
  } else {
    try {
      const { added, skipped } = await seedDemo();
      console.log(`Added ${added} demonstration events.`);
      for (const line of skipped) console.log(`Skipped ${line}`);
    } catch (error) {
      // Query errors can include arguments such as the password hash.
      console.error(`Stopped (${error instanceof Error ? error.name : "unknown error"}).`);
      process.exitCode = 1;
    } finally { await prisma.$disconnect(); }
  }
}
