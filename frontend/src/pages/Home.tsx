import { useCallback, useState } from "react";
import { ApiError, events } from "../api";
import { useAuth } from "../AuthContext";
import { EventPost } from "../components/events/EventPost";
import { LoadMore } from "../components/LoadMore";
import { Input } from "../components/ui/input";
import { usePages } from "../lib/usePages";

export default function Home() {
  const { user } = useAuth();
  const [when, setWhen] = useState<"upcoming" | "past">("upcoming");
  const [fromDate, setFromDate] = useState("");
  const list = usePages(useCallback((cursor, signal) => events.list({ when, fromDate, cursor }, signal), [when, fromDate]));

  return (
    <>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Events</h1>
          <p className="text-sm text-muted-foreground">Browse upcoming concerts and view event details.</p>
        </div>
        <div className="flex w-full min-w-0 flex-col gap-4 min-[420px]:flex-row sm:w-auto">
          <div className="form-group min-w-0 flex-1 sm:w-[160px]">
            <label htmlFor="when" className="text-sm font-medium text-muted-foreground">Show</label>
            <select id="when" value={when} onChange={(e) => { setWhen(e.target.value as typeof when); setFromDate(""); }} className="min-h-[44px]">
              <option value="upcoming">Upcoming events</option>
              <option value="past">Past events</option>
            </select>
          </div>
          <div className="form-group min-w-0 flex-1 sm:w-[180px]">
            <label htmlFor="from-date" className="text-sm font-medium text-muted-foreground">From date</label>
            <Input id="from-date" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="min-h-[44px]" />
          </div>
        </div>
      </div>
      {!list.items && list.error ? (
        list.error instanceof ApiError ? (
          <p role="alert" className="text-sm text-message-error">
            Events could not be loaded. <button type="button" className="btn btn-secondary btn-sm" onClick={list.reload}>Retry</button>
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
        <p className="text-sm text-muted-foreground">Loading events…</p>
      ) : list.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{when === "upcoming" ? "No upcoming events" : "No past events"}{fromDate && " from this date"}.</p>
      ) : (
        <div className="mx-auto flex w-full max-w-xl flex-col gap-4 pb-8">
          {list.items.map((e) => (
            <EventPost key={e.id} e={e} viewerRole={user?.role} />
          ))}
          <LoadMore {...list} label="events" />
        </div>
      )}
    </>
  );
}
