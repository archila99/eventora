import { useCallback, useState } from "react";
import { events } from "../api";
import { CreateEventForm } from "../components/events/CreateEventForm";
import { OwnEventCard } from "../components/events/OwnEventCard";
import { LoadMore } from "../components/LoadMore";
import { Button } from "../components/ui/button";
import { usePages } from "../lib/usePages";

export default function ArtistDashboard() {
  const list = usePages(useCallback((cursor, signal) => events.myEvents(cursor, signal), []));
  const [message, setMessage] = useState("");
  const [showForm, setShowForm] = useState(false);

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
        <CreateEventForm onSuccess={() => { setShowForm(false); setMessage("Event posted"); void list.reload(); }} onCancel={() => setShowForm(false)} />
      )}
      <p role="status" className="mb-3 text-sm text-message-success empty:hidden">{message}</p>
      <h2 className="mb-3 text-sm font-semibold text-muted-foreground">My events</h2>
      {!list.items && list.error ? (
        <p role="alert" className="text-sm text-message-error">Your events could not be loaded. Please try again. <button type="button" className="btn btn-secondary btn-sm" onClick={list.reload}>Retry</button></p>
      ) : !list.items ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : list.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">No events yet. Create your first post above.</p>
      ) : (
        <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
          {list.items.map((e) => <OwnEventCard key={e.id} event={e} onChanged={(text) => { if (text) setMessage(text); void list.reload(); }} />)}
          <LoadMore {...list} label="events" />
        </div>
      )}
    </>
  );
}
