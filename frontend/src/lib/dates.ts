/** Today's date in the UK, where events take place, as YYYY-MM-DD. */
export const todayUK = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** Compares event dates and times, which come from the server as exact instants. */
export const hasStarted = (event: { startsAt: string }) => new Date(event.startsAt) <= new Date();
export const hasEnded = (event: { endsAt: string }) => new Date(event.endsAt) <= new Date();

/** An event's date is the date on the wall at the venue, so no time zone may shift it. */
const onDay = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options });
  return (date: string) => format.format(new Date(date + "T00:00:00Z"));
};
/** "Sat, 6 Mar 2027" */
export const shortDay = onDay({ weekday: "short", day: "numeric", month: "short", year: "numeric" });
/** "Saturday 6 March 2027" */
export const longDay = onDay({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
export const dayOfMonth = onDay({ day: "numeric" });
export const monthName = onDay({ month: "short" });

type Slot = { startTime: string; endTime: string };
export const timeRange = ({ startTime, endTime }: Slot) => `${startTime}–${endTime}`;

/** When something was done, on the reader's own clock: "25 Dec 2026, 17:41". */
export const moment = (instant: string) => new Date(instant).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const clock = (instant: string) => new Date(instant).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
