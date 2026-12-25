import { CalendarSearch, ServerOff, SlidersHorizontal, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ApiError, events, locations } from "../api";
import { EventCard } from "../components/events/EventCard";
import { LoadMore } from "../components/LoadMore";
import { SearchBox } from "../components/SearchBox";
import { LoadFailed } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { EmptyState } from "../components/ui/empty-state";
import { control, Field } from "../components/ui/field";
import { Skeleton } from "../components/ui/skeleton";
import { usePages } from "../hooks/usePages";
import { useTitle } from "../hooks/useTitle";
import { shortDay } from "../lib/dates";
import { cn } from "../lib/utils";

/** Quarter circles from the event artwork, in the colours of the header. */
const Pattern = () => (
  <svg viewBox="0 0 400 300" preserveAspectRatio="xMaxYMid slice" aria-hidden="true" className="absolute inset-y-0 right-0 hidden h-full w-[34%] lg:block">
    <g fill="#1d4ed8"><path d="M200 0h100v100A100 100 0 0 1 200 0Z" /><path d="M300 200a100 100 0 0 1 100-100v100Z" /><path d="M100 300a100 100 0 0 1 100-100v100Z" /><circle cx="350" cy="250" r="34" /></g>
    <g fill="#1b2f66"><path d="M300 0h100v100H300Z" /><path d="M200 100h100a100 100 0 0 1-100 100Z" /><path d="M200 200h100v100A100 100 0 0 1 200 200Z" /></g>
    <circle cx="350" cy="50" r="32" fill="#fbbf24" /><circle cx="250" cy="250" r="16" fill="#60a5fa" />
  </svg>
);

export default function Home() {
  useTitle();
  // Kept in the address, so that a search can be shared and is still there after looking at an event.
  const [params, setParams] = useSearchParams();
  const when = params.get("when") === "past" ? "past" : "upcoming";
  const [search, venue, fromDate, toDate] = ["search", "venue", "from", "to"].map((name) => params.get(name) ?? "");
  const change = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [name, value] of Object.entries(changes)) if (value) next.set(name, value); else next.delete(name);
    setParams(next, { replace: true });
  };

  const [venues, setVenues] = useState<Array<{ id: string; name: string }> | null>([]);
  useEffect(() => {
    const abort = new AbortController();
    locations.list(abort.signal).then(setVenues, () => { if (!abort.signal.aborted) setVenues(null); });
    return () => abort.abort();
  }, []);

  const wrongOrder = !!fromDate && !!toDate && toDate < fromDate;
  const until = wrongOrder ? "" : toDate;
  const filtered = !!(search || venue || fromDate || toDate);
  const clear = () => change({ search: "", venue: "", from: "", to: "" });
  const list = usePages(useCallback((cursor, signal) => events.list({ when, search, locationId: venue, fromDate, toDate: until, cursor }, signal), [when, search, venue, fromDate, until]));

  const [open, setOpen] = useState(false); // only matters on a narrow screen
  const day = (date: string) => (/^\d{4}-\d\d-\d\d$/.test(date) && !isNaN(Date.parse(date)) ? shortDay(date) : date);
  const active: [text: string, remove: Record<string, string>][] = [];
  if (venue) active.push([venues?.find((v) => v.id === venue)?.name ?? "Selected venue", { venue: "" }]);
  if (fromDate) active.push([`From ${day(fromDate)}`, { from: "" }]);
  if (until) active.push([`Until ${day(until)}`, { to: "" }]);

  return (
    <>
      <section aria-labelledby="discover" className="on-navy relative overflow-hidden bg-navy text-navy-foreground">
        <Pattern />
        <div className="page relative py-8 sm:py-12">
          <div className="max-w-2xl">
            <h1 id="discover" className="text-3xl font-bold tracking-tight sm:text-5xl">Discover your next experience.</h1>
            <p className="mb-5 mt-2 text-navy-muted sm:mb-7 sm:mt-3 sm:text-lg">Find events, explore new places and book your next experience.</p>
            <SearchBox id="search" label="Search events, artists or venues" placeholder="Search events, artists or venues..." value={search} onSearch={(text) => change({ search: text })} large />
          </div>
        </div>
      </section>

      <div className="border-b bg-card">
        <div className="page py-3 sm:py-4">
          <Button variant="ghost" size="sm" className="-ml-3 sm:hidden" aria-expanded={open} aria-controls="filters" onClick={() => setOpen(!open)}><SlidersHorizontal aria-hidden="true" className="size-4" />{active.length ? `Filters (${active.length})` : "Filters"}</Button>
          <div id="filters" className={cn("grid-cols-2 gap-3 pb-2 pt-3 sm:grid sm:gap-4 sm:py-0 lg:grid-cols-4", open ? "grid" : "hidden")}>
            <Field id="when" label="Show" plain>{(f) => (
              <select {...f} value={when} onChange={(e) => change({ when: e.target.value === "past" ? "past" : "", from: "", to: "" })} className={control()}>
                <option value="upcoming">Upcoming events</option>
                <option value="past">Past events</option>
              </select>)}
            </Field>
            <Field id="venue" label="Venue" plain>{(f) => (
              <select {...f} value={venue} onChange={(e) => change({ venue: e.target.value })} className={control()}>
                <option value="">{venues ? "All venues" : "Venues could not be loaded"}</option>
                {venue && !venues?.some((v) => v.id === venue) && <option value={venue}>Selected venue</option>}
                {venues?.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>)}
            </Field>
            <Field id="from-date" label="From date" plain>{(f) => <input {...f} type="date" value={fromDate} onChange={(e) => change({ from: e.target.value })} className={control()} />}</Field>
            <Field id="to-date" label="To date" plain>{(f) => <input {...f} type="date" value={toDate} min={fromDate || undefined} aria-invalid={wrongOrder || undefined} aria-describedby={wrongOrder ? "date-order" : undefined} onChange={(e) => change({ to: e.target.value })} className={control(wrongOrder)} />}</Field>
          </div>
          {wrongOrder && <p id="date-order" role="alert" className="mt-2 text-sm font-medium text-danger">The end date is before the start date, so it is not used.</p>}
          {filtered && (
            <div className="mt-2 flex flex-wrap items-center gap-2 sm:mt-3">
              {active.map(([text, remove]) => (
                <button key={text} type="button" onClick={() => change(remove)} className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full bg-info-soft py-1 pl-3 pr-2 text-sm font-medium text-info hover:bg-accent coarse:min-h-11">
                  <span className="sr-only">Remove filter: </span><span className="truncate">{text}</span><X aria-hidden="true" className="size-4 shrink-0" />
                </button>
              ))}
              <Button variant="ghost" size="sm" className={cn("text-link", !active.length && "-ml-3")} onClick={clear}>Clear filters</Button>
            </div>
          )}
        </div>
      </div>

      <section aria-labelledby="results" className="page py-6 sm:py-10">
        <h2 id="results" className="mb-4 text-xl font-bold tracking-tight sm:mb-6 sm:text-2xl">{when === "upcoming" ? "Upcoming events" : "Past events"}</h2>
        {!list.items && list.error ? (
          list.error instanceof ApiError
            ? <LoadFailed onRetry={list.reload}>{list.error.status === 400 ? list.error.message : "Events could not be loaded."}</LoadFailed>
            : <div role="alert"><EmptyState icon={ServerOff} title="Can’t reach Eventora" action={<Button variant="secondary" onClick={list.reload}>Retry</Button>}>Check your connection and try again.</EmptyState></div>
        ) : !list.items ? (
          <Skeleton shape="cards" label={filtered ? "Searching events…" : "Loading events…"} />
        ) : list.items.length === 0 ? (
          <div aria-live="polite">
            {filtered
              ? <EmptyState icon={CalendarSearch} title="No events match your search." action={<Button variant="secondary" onClick={clear}>Show all {when} events</Button>}>Try fewer or other words, another venue or other dates.</EmptyState>
              : <EmptyState icon={CalendarSearch} title={when === "upcoming" ? "No upcoming events." : "No past events."}>{when === "upcoming" ? "New events appear here as soon as an artist publishes them." : "Events move here once they have finished."}</EmptyState>}
          </div>
        ) : (
          <>
            <ul className="grid gap-5 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">{list.items.map((e) => <li key={e.id}><EventCard event={e} /></li>)}</ul>
            <LoadMore {...list} label="events" always={filtered} />
          </>
        )}
      </section>
    </>
  );
}
