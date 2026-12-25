/** Today's date in the UK, where events take place, as YYYY-MM-DD. */
export const todayUK = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** Compares event dates and times, which come from the server as exact instants. */
export const hasStarted = (event: { startsAt: string }) => new Date(event.startsAt) <= new Date();
