import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { events } from "../api";
import { OwnEventCard } from "../components/events/OwnEventCard";
import { LoadMore } from "../components/LoadMore";
import { usePages } from "../lib/usePages";

export default function ArtistDashboard() {
  const list = usePages(useCallback((cursor, signal) => events.myEvents(cursor, signal), []));
  const { state } = useLocation();
  const navigate = useNavigate();
  const [published, setPublished] = useState<{ id: string; title: string | null } | undefined>(state?.published);
  const [message, setMessage] = useState(published ? "Event published." : "");
  // Otherwise the message would come back whenever the page is reloaded.
  useEffect(() => { if (state) navigate(".", { replace: true, state: null }); }, [state, navigate]);

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">My events</h1>
          <p className="text-sm text-muted-foreground">See how many tickets are booked, edit an event, or cancel it.</p>
        </div>
        <Link to="/artist/events/new" className="btn btn-strong h-11 hover:no-underline">Create an event</Link>
      </div>
      <p role="status" className="mb-3 text-sm text-message-success empty:hidden">
        {message}{published && message && <> <Link to={`/events/${published.id}`} className="underline">See {published.title || "it"} as visitors do</Link></>}
      </p>
      {!list.items && list.error ? (
        <p role="alert" className="text-sm text-message-error">Your events could not be loaded. Please try again. <button type="button" className="btn btn-secondary btn-sm" onClick={list.reload}>Retry</button></p>
      ) : !list.items ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : list.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No events yet. Create your first one with the button above.</p>
      ) : (
        <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
          {list.items.map((e) => <OwnEventCard key={e.id} event={e} onChanged={(text) => { if (text) { setPublished(undefined); setMessage(text); } void list.reload(); }} />)}
          <LoadMore {...list} label="events" />
        </div>
      )}
    </>
  );
}
