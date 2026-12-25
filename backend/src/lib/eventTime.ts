import { RequestError } from "./requestError.js";

/**
 * Event dates and time slots are what the clocks in the UK show, wherever the server or the visitor
 * is. The database stores the matching instants, and deadlines compare only those.
 */
export const EVENT_TIME_ZONE = "Europe/London";
const DAY = 86_400_000;

const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: EVENT_TIME_ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

/** How far UK clocks are ahead of UTC at this instant. */
function offsetAt(instant: number): number {
  const p = Object.fromEntries(clock.formatToParts(instant).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(instant / 1000) * 1000;
}

/** Whether YYYY-MM-DD is a date that exists. */
export function isCalendarDate(date: string): boolean {
  const day = new Date(`${date}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(date);
}

export const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * The instant at which UK clocks show this date and time. Null if they skip it, as for an hour each
 * March. In October one hour happens twice; the first one counts.
 */
export function ukInstant(date: string, time: string): Date | null {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const matches = [offsetAt(wall - DAY), offsetAt(wall + DAY)].map((offset) => wall - offset).filter((instant) => instant + offsetAt(instant) === wall);
  return matches.length ? new Date(Math.min(...matches)) : null;
}

/** When an event starts and ends. A slot that ends at or before its start time ends the next day. */
export function eventTimes(date: string, startTime: string, endTime: string): { startsAt: Date; endsAt: Date } {
  if (!isCalendarDate(date)) throw new RequestError(400, "This date does not exist");
  const endDate = endTime > startTime ? date : new Date(Date.parse(`${date}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
  const startsAt = ukInstant(date, startTime);
  const endsAt = ukInstant(endDate, endTime);
  if (!startsAt || !endsAt) throw new RequestError(400, "The clocks change that night, so this time does not exist. Choose another time slot.");
  if (endsAt <= startsAt) throw new RequestError(400, "This time slot has no length on that date");
  return { startsAt, endsAt };
}
