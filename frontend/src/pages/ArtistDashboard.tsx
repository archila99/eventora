import { useCallback, useEffect, useState } from "react";
import { events, type OwnEvent } from "../api";
import { CreateEventForm } from "../components/events/CreateEventForm";
import { OwnEventCard } from "../components/events/OwnEventCard";
import { Button } from "../components/ui/button";

export default function ArtistDashboard() {
  const [list, setList] = useState<OwnEvent[] | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [showForm, setShowForm] = useState(false);

  const refresh = useCallback((signal?: AbortSignal) => {
    setError("");
    events.myEvents(signal).then(setList).catch((err: Error) => { if (err.name !== "AbortError") setError("Your events could not be loaded. Please try again."); });
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    refresh(ac.signal);
    return () => ac.abort();
  }, [refresh]);

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Artist</h1>
          <p className="text-sm text-muted-foreground">Create upcoming events like a post. If the slot is free, it goes live instantly.</p>
        </div>
        <Button onClick={() => setShowForm(!showForm)}>{showForm ? "Close" : "New post"}</Button>
      </div>
      {showForm && (
        <CreateEventForm onSuccess={() => { setShowForm(false); setMessage("Event posted"); refresh(); }} onCancel={() => setShowForm(false)} />
      )}
      <p role="status" className="mb-3 text-sm text-message-success empty:hidden">{message}</p>
      <h2 className="mb-3 text-sm font-semibold text-muted-foreground">My events</h2>
      {error ? (
        <p role="alert" className="text-sm text-message-error">{error} <button type="button" className="btn btn-secondary btn-sm" onClick={() => refresh()}>Retry</button></p>
      ) : !list ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : list.length === 0 ? (
        <p className="text-sm text-muted-foreground">No events yet. Create your first post above.</p>
      ) : (
        <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
          {list.map((e) => <OwnEventCard key={e.id} event={e} onChanged={(text) => { if (text) setMessage(text); refresh(); }} />)}
        </div>
      )}
    </>
  );
}
