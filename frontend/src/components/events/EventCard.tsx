import { Clock, MapPin, UserRound } from "lucide-react";
import { memo } from "react";
import { Link } from "react-router-dom";
import type { EventItem } from "../../api";
import { dayOfMonth, monthName, shortDay, timeRange } from "../../lib/dates";
import { count, titleOf } from "../../lib/utils";
import { Badge } from "../ui/badge";
import { EventImage } from "./EventImage";
import { eventState } from "./EventStatus";

/** What a visitor needs to know about booking, in a few words. */
function Availability({ event }: { event: EventItem }) {
  const left = event.available ?? event.capacity - (event.taken ?? 0);
  const state = eventState(event);
  if (state === "cancelled") return <Badge tone="danger">Cancelled</Badge>;
  if (state === "finished") return <Badge>Finished</Badge>;
  if (state === "running") return <Badge tone="info">In progress</Badge>;
  if (left <= 0) return <Badge tone="warning">Sold out</Badge>;
  return <span className="text-sm font-medium text-success">{count(left, "ticket")} left</span>;
}

/** One event in a list. The title is the link, and stretches over the whole card. */
export const EventCard = memo(function EventCard({ event }: { event: EventItem }) {
  return (
    <article className="card group relative flex h-full flex-col overflow-hidden transition-shadow focus-within:shadow-raised hover:shadow-raised">
      <div className="relative overflow-hidden">
        <EventImage src={event.imageUrl} sizes="(min-width: 1024px) 24rem, (min-width: 640px) 50vw, 100vw" className="aspect-[3/2] w-full" />
        <div aria-hidden="true" className="absolute left-3 top-3 w-12 overflow-hidden rounded-md bg-white text-center text-slate-900 shadow-raised">
          <span className="block bg-primary py-0.5 text-[0.6875rem] font-bold text-white">{monthName(event.date)}</span>
          <span className="block py-0.5 text-lg font-bold leading-tight">{dayOfMonth(event.date)}</span>
        </div>
      </div>
      <div className="flex flex-1 flex-col p-4 sm:p-5">
        <h3 className="written line-clamp-2 text-lg font-bold leading-snug tracking-tight">
          <Link to={"/events/" + event.id} className="after:absolute after:inset-0 after:rounded-lg group-hover:text-link focus-visible:ring-0 focus-visible:ring-offset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring">{titleOf(event)}</Link>
        </h3>
        <ul className="mt-3 space-y-1.5 text-sm text-muted-foreground">
          {([[Clock, `${shortDay(event.date)}, ${timeRange(event.timeSlot)}`], [MapPin, event.location.name], [UserRound, event.artist.name]] as const).map(([Icon, text], i) => (
            <li key={i} className="flex gap-2"><Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" /><span className="written line-clamp-2 min-w-0">{text}</span></li>
          ))}
        </ul>
        <div className="mt-auto flex items-center justify-between gap-3 pt-4"><Availability event={event} /><span aria-hidden="true" className="text-sm font-semibold text-link">View details</span></div>
      </div>
    </article>
  );
});
