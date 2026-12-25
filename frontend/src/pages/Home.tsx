import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ApiError, events, locations } from "../api";
import { useAuth } from "../AuthContext";
import { EventPost } from "../components/events/EventPost";
import { LoadMore } from "../components/LoadMore";
import { SearchBox } from "../components/SearchBox";
import { usePages } from "../lib/usePages";

const field = "h-11 w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b1736]";
const label = "mb-1.5 block text-sm font-medium text-slate-200";

export default function Home() {
  const { user } = useAuth();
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

  return (
    <>
      <section aria-labelledby="discover" className="mb-8 rounded-xl bg-[#0b1736] p-5 text-white sm:p-8">
        <h1 id="discover" className="text-2xl font-semibold tracking-tight sm:text-3xl">Discover your next experience.</h1>
        <p className="mb-5 mt-2 text-sm text-slate-200 sm:text-base">Find events, explore new places and book your next experience.</p>
        <SearchBox id="search" label="Search events, artists or venues" placeholder="Search events, artists or venues..." value={search} onSearch={(text) => change({ search: text })} onDark />
        <div className="mt-4 grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 md:grid-cols-4">
          <div className="min-w-0">
            <label htmlFor="when" className={label}>Show</label>
            <select id="when" value={when} onChange={(e) => change({ when: e.target.value === "past" ? "past" : "", from: "", to: "" })} className={field}>
              <option value="upcoming">Upcoming events</option>
              <option value="past">Past events</option>
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor="venue" className={label}>Venue</label>
            <select id="venue" value={venue} onChange={(e) => change({ venue: e.target.value })} className={field}>
              <option value="">{venues ? "All venues" : "Venues could not be loaded"}</option>
              {venue && !venues?.some((v) => v.id === venue) && <option value={venue}>Selected venue</option>}
              {venues?.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor="from-date" className={label}>From date</label>
            <input id="from-date" type="date" value={fromDate} onChange={(e) => change({ from: e.target.value })} className={field} />
          </div>
          <div className="min-w-0">
            <label htmlFor="to-date" className={label}>To date</label>
            <input id="to-date" type="date" value={toDate} min={fromDate || undefined} aria-invalid={wrongOrder} aria-describedby={wrongOrder ? "date-order" : undefined} onChange={(e) => change({ to: e.target.value })} className={field} />
          </div>
        </div>
        {wrongOrder && <p id="date-order" role="alert" className="mt-3 text-sm text-amber-200">The end date is before the start date, so it is not used.</p>}
        {filtered && <button type="button" onClick={clear} className="mt-3 min-h-[44px] rounded-md text-sm font-medium underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300">Clear filters</button>}
      </section>

      <h2 className="mb-4 text-lg font-semibold tracking-tight">{when === "upcoming" ? "Upcoming events" : "Past events"}</h2>
      {!list.items && list.error ? (
        list.error instanceof ApiError ? (
          <p role="alert" className="text-sm text-message-error">
            {list.error.status === 400 ? list.error.message : "Events could not be loaded."} <button type="button" className="btn btn-secondary btn-sm" onClick={list.reload}>Retry</button>
          </p>
        ) : (
          <div role="alert" className="card max-w-lg">
            <p className="text-sm text-muted-foreground">
              <span className="font-semibold text-foreground">Can’t reach the server.</span> Check your connection and try again.
            </p>
            {import.meta.env.DEV && <pre className="mt-3 rounded-md border bg-background p-3 text-xs text-muted-foreground">npm run dev:backend</pre>}
            <button type="button" className="btn btn-secondary btn-sm mt-3" onClick={list.reload}>Retry</button>
          </div>
        )
      ) : !list.items ? (
        <p aria-live="polite" className="text-sm text-muted-foreground">{filtered ? "Searching events…" : "Loading events…"}</p>
      ) : list.items.length === 0 ? (
        filtered ? (
          <div aria-live="polite" className="card max-w-lg">
            <p className="font-semibold">No events match your search.</p>
            <p className="mt-1 text-sm text-muted-foreground">Try fewer or other words, another venue or other dates.</p>
            <button type="button" className="btn btn-secondary btn-sm mt-3" onClick={clear}>Show all {when} events</button>
          </div>
        ) : <p className="text-sm text-muted-foreground">{when === "upcoming" ? "No upcoming events" : "No past events"}.</p>
      ) : (
        <div className="mx-auto flex w-full max-w-xl flex-col gap-4 pb-8">
          {list.items.map((e) => (
            <EventPost key={e.id} e={e} viewerRole={user?.role} />
          ))}
          <LoadMore {...list} label="events" always={filtered} />
        </div>
      )}
    </>
  );
}
