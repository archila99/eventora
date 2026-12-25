import { CalendarDays, CalendarX, Clock, MapPin, UserRound } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError, events, type EventItem } from "../api";
import { BookingPanel } from "../components/booking/BookingPanel";
import { Comments } from "../components/events/Comments";
import { EventImage } from "../components/events/EventImage";
import { EventStatus } from "../components/events/EventStatus";
import { Alert, LoadFailed } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { EmptyState } from "../components/ui/empty-state";
import { Skeleton } from "../components/ui/skeleton";
import { useTitle } from "../hooks/useTitle";
import { longDay, timeRange } from "../lib/dates";
import { titleOf } from "../lib/utils";

type Shown = EventItem & { taken: number; available: number };

export default function EventDetail() {
  const { id } = useParams<{ id: string }>();
  const [event, setEvent] = useState<Shown | null>(null);
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null);
  useTitle(event ? titleOf(event) : problem === "missing" ? "Event not found" : "Event");

  const load = useCallback((signal?: AbortSignal) => {
    if (!id) return;
    setProblem(null);
    events.get(id, signal).then(setEvent, (err) => { if (!signal?.aborted) setProblem(err instanceof ApiError && err.status === 404 ? "missing" : "failed"); });
  }, [id]);
  useEffect(() => {
    const abort = new AbortController();
    setEvent(null);
    load(abort.signal);
    return () => abort.abort();
  }, [load]);

  if (!event) {
    return problem === "missing" ? <EmptyState icon={CalendarX} title="Event not found." action={<Button asChild><Link to="/">Discover events</Link></Button>}>It may have been removed, or the address is not complete.</EmptyState>
      : problem ? <LoadFailed onRetry={() => load()}>This event could not be loaded.</LoadFailed>
      : <Skeleton shape="detail" label="Loading the event…" />;
  }

  const facts = [[CalendarDays, "Date", longDay(event.date)], [Clock, "Time", `${timeRange(event.timeSlot)} (UK time)`], [MapPin, "Venue", event.location.name], [UserRound, "Artist", event.artist.name]] as const;
  return (
    <>
      <p className="mb-4"><Link to="/" className="link inline-flex min-h-9 items-center coarse:min-h-11">← Events</Link></p>
      {!event.isPublic && (
        <Alert kind="warning" className="mb-5"><strong>This event is hidden from the public.</strong> {event.hiddenReason ? `Reason: ${event.hiddenReason}` : "Its artist's account is deactivated."}</Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_21rem] lg:grid-rows-[auto_1fr] lg:gap-x-8">
        <div className="card overflow-hidden">
          <EventImage src={event.imageUrl} eager sizes="(min-width: 1024px) 50rem, 100vw" className="aspect-[3/2] w-full sm:aspect-[2/1]" />
          <div className="p-5 sm:p-7">
            <EventStatus event={event} />
            <h1 className="written mt-3 text-2xl font-bold leading-tight tracking-tight sm:text-4xl">{titleOf(event)}</h1>
            <dl className="mt-5 grid gap-4 sm:grid-cols-2">
              {facts.map(([Icon, name, value]) => (
                <div key={name} className="relative min-h-10 pl-[3.25rem]">
                  <dt className="text-xs text-muted-foreground"><span className="absolute left-0 top-0 grid size-10 place-items-center rounded-md bg-info-soft text-info"><Icon aria-hidden="true" className="size-5" /></span>{name}</dt>
                  <dd className="written text-sm font-semibold sm:text-base">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
        <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1"><div className="lg:sticky lg:top-24"><BookingPanel event={event} onChanged={() => { events.get(event.id).then(setEvent).catch(() => undefined); }} /></div></div>
        <div className="min-w-0 space-y-6 lg:row-start-2">
          {event.description && (
            <section aria-labelledby="about" className="card p-5 sm:p-7">
              <h2 id="about" className="text-lg font-bold tracking-tight">About this event</h2>
              <p className="written mt-3 max-w-prose whitespace-pre-line leading-relaxed text-foreground/90">{event.description}</p>
            </section>
          )}
          <Comments eventId={event.id} open={event.status === "APPROVED" && event.isPublic} />
        </div>
      </div>
    </>
  );
}
