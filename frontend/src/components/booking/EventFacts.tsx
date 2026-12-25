import { CalendarDays, Clock, MapPin } from "lucide-react";
import type { BookedEvent } from "../../api";
import { shortDay, timeRange } from "../../lib/dates";

/** When and where, for something that was booked. */
export const EventFacts = ({ event }: { event: Pick<BookedEvent, "date" | "location"> & { timeSlot: { startTime: string; endTime: string } } }) => (
  <ul className="flex flex-col gap-1.5 text-sm text-muted-foreground sm:flex-row sm:flex-wrap sm:gap-x-5">
    {([[CalendarDays, shortDay(event.date)], [Clock, timeRange(event.timeSlot)], [MapPin, event.location.name]] as const).map(([Icon, text], i) => (
      <li key={i} className="flex gap-2"><Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" /><span className="written min-w-0">{text}</span></li>
    ))}
  </ul>
);
