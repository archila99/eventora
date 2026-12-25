import { ArrowRight, CalendarPlus, Plus } from "lucide-react";
import { useCallback } from "react";
import { Link } from "react-router-dom";
import { events, type OwnEvent } from "../../api";
import { useAuth } from "../../AuthContext";
import { EventImage } from "../../components/events/EventImage";
import { EventStatus, eventState } from "../../components/events/EventStatus";
import { LoadFailed } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { EmptyState } from "../../components/ui/empty-state";
import { PageHeader } from "../../components/ui/page-header";
import { Skeleton } from "../../components/ui/skeleton";
import { Stats } from "../../components/ui/stat";
import { usePages } from "../../hooks/usePages";
import { useTitle } from "../../hooks/useTitle";
import { shortDay, timeRange } from "../../lib/dates";
import { titleOf } from "../../lib/utils";

const isNext = (event: OwnEvent) => ["upcoming", "running"].includes(eventState(event));

export default function ArtistOverview() {
  useTitle("Artist dashboard");
  const { user } = useAuth();
  const list = usePages(useCallback((cursor, signal) => events.myEvents(cursor, signal), []));
  const { items } = list;
  // The server sends the latest date first. The totals and the next dates are only right once nothing is missing.
  const complete = !!items && !list.next;
  const next = items?.filter(isNext).reverse() ?? [];
  const create = <Button asChild><Link to="/artist/events/new"><Plus aria-hidden="true" className="size-4" />Create an event</Link></Button>;

  return (
    <>
      <PageHeader title="Artist dashboard" action={create}>Welcome back, {user?.name}.</PageHeader>
      {!items && list.error ? <LoadFailed onRetry={list.reload}>Your events could not be loaded. Please try again.</LoadFailed>
        : !items ? <Skeleton label="Loading your events…" />
        : items.length === 0 ? <EmptyState icon={CalendarPlus} title="Publish your first event">Choose a venue, a date and a free time. Your event is public as soon as you publish it.</EmptyState>
        : (
          <div className="space-y-8">
            {complete ? (
              <Stats items={[
                ["Upcoming events", next.length],
                ["Tickets sold for them", next.reduce((sum, e) => sum + e.tickets.sold, 0)],
                ["Finished events", items.filter((e) => eventState(e) === "finished").length],
                ["Cancelled events", items.filter((e) => eventState(e) === "cancelled").length],
              ]} />
            ) : <p className="card p-5 text-sm text-muted-foreground">You have more than {items.length} events, so totals are not shown here. My events lists all of them.</p>}
            <section aria-labelledby="next">
              <div className="mb-3 flex items-center justify-between gap-4">
                <h2 id="next" className="text-lg font-bold tracking-tight">{complete ? "Coming up next" : "Latest dates"}</h2>
                <Link to="/artist/events" className="link inline-flex min-h-9 items-center gap-1.5 text-sm coarse:min-h-11">All my events<ArrowRight aria-hidden="true" className="size-4" /></Link>
              </div>
              {(complete ? next : items).length === 0 ? <p className="card p-5 text-sm text-muted-foreground">Nothing is planned at the moment.</p> : (
                <ul className="card divide-y overflow-hidden">
                  {(complete ? next : items).slice(0, 4).map((e) => (
                    <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
                      <EventImage src={e.imageUrl} sizes="5rem" className="h-14 w-20 shrink-0 rounded-md" />
                      <div className="min-w-0 flex-1 basis-40">
                        <h3 className="written font-semibold"><Link to={"/events/" + e.id} className="hover:underline">{titleOf(e)}</Link></h3>
                        <p className="written text-sm text-muted-foreground">{shortDay(e.date)}, {timeRange(e.timeSlot)} · {e.location.name}</p>
                      </div>
                      <div className="flex items-center gap-4 text-sm"><span className="tabular-nums"><strong>{e.tickets.sold}</strong> of {e.capacity} sold</span><EventStatus event={e} /></div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
    </>
  );
}
