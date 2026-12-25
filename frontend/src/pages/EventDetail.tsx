import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { ApiError, events, outcomeUnknown, reservations, type Reservation } from "../api";
import { useAuth } from "../AuthContext";
import type { EventItem } from "../api";
import { Comments } from "../components/events/Comments";

export default function EventDetail() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const [event, setEvent] = useState<(EventItem & { taken: number; available: number }) | null>(null);
  const [loading, setLoading] = useState(true);
  const [reserving, setReserving] = useState(false);
  const [quantity, setQuantity] = useState(1);
  const [message, setMessage] = useState<{ type: "ok" | "error"; text: string; link?: boolean } | null>(null);

  useEffect(() => {
    if (!id) return;
    const ac = new AbortController();
    events
      .get(id, ac.signal)
      .then(setEvent)
      .catch((err) => {
        if ((err as { name?: string })?.name !== "AbortError") setEvent(null);
      })
      .finally(() => setLoading(false));
    return () => ac.abort();
  }, [id]);

  const handleReserve = async () => {
    if (!user) {
      setMessage({ type: "error", text: "Please log in to reserve tickets." });
      return;
    }
    if (!event || event.status !== "APPROVED") return;
    setReserving(true);
    setMessage(null);
    const until = (r: Reservation) => new Date(r.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    try {
      const created = await reservations.create({ eventId: event.id, quantity: Math.min(quantity, Math.max(1, event.available)) });
      setMessage({ type: "ok", text: `Reservation created. Complete the purchase before ${until(created)}.`, link: true });
    } catch (err: unknown) {
      // Perhaps this or an earlier request did reach the server. What is held there decides.
      const existing = err instanceof ApiError && err.data.code === "RESERVATION_EXISTS" ? (err.data.reservation as Reservation)
        : outcomeUnknown(err) ? await reservations.heldFor(event.id).catch(() => undefined) : undefined;
      if (existing) setMessage({ type: "ok", text: `You are holding ${existing.quantity} ${existing.quantity === 1 ? "ticket" : "tickets"} for this event until ${until(existing)}.`, link: true });
      else if (outcomeUnknown(err)) setMessage({ type: "error", text: "We could not confirm your reservation. You can try again: nothing is reserved twice." });
      else setMessage({ type: "error", text: err instanceof Error ? err.message : "Reservation failed" });
    } finally {
      setReserving(false);
      // Shows how many tickets are left now.
      events.get(event.id).then(setEvent).catch(() => undefined);
    }
  };

  if (loading || !event) {
    return <p className="text-muted-foreground">{loading ? "Loading…" : "Event not found."}</p>;
  }

  return (
    <>
      <p className="mb-4">
        <Link to="/">← Events</Link>
      </p>
      <div className="card mb-4">
        <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-start sm:gap-6">
          {event.imageUrl && (
            <img src={event.imageUrl} alt="" className="h-[200px] w-full rounded-lg object-cover sm:h-[200px] sm:w-[200px]" />
          )}
          <div className="min-w-0 flex-1">
            <h1 className="mb-2 text-xl font-semibold sm:text-2xl">{event.title || "Concert"}</h1>
            <p className="text-muted-foreground">
              {event.artist.name}[artist] · {event.location.name}
            </p>
            <p className="mt-1.5">
              {event.date} · {event.timeSlot.name} ({event.timeSlot.startTime}–{event.timeSlot.endTime})
            </p>
            <p className="mt-1.5">
              <strong>{event.available}</strong> of {event.capacity} tickets available
            </p>
            {event.description && <p className="mt-4">{event.description}</p>}
          </div>
        </div>
      </div>
      {!event.isPublic && (
        <p role="note" className="card mb-4 text-sm [overflow-wrap:anywhere]">
          <strong>This event is hidden from the public.</strong> {event.hiddenReason ? `Reason: ${event.hiddenReason}` : "Its artist's account is deactivated."}
        </p>
      )}
      {event.status === "CANCELLED" ? (
        <p className="card text-sm">This event was cancelled. Tickets for it are no longer valid.</p>
      ) : !event.bookingOpen ? (
        <p className="card text-sm text-muted-foreground">{event.isPublic ? "Booking closed when this event started." : "Booking is paused."}</p>
      ) : event.available <= 0 && !message ? (
        <p className="card text-sm text-muted-foreground">No tickets are available at the moment. Reserved tickets that nobody buys become available again.</p>
      ) : (
        <div className="card">
          {!user ? (
            <Link to="/login" className="btn btn-primary">Log in to reserve</Link>
          ) : user.role === "USER" ? (
            <>
              <h3 className="mb-4 text-lg font-semibold">Reserve tickets</h3>
              <p className="mb-4 text-sm text-muted-foreground">
                Max 2 tickets per user. A reservation holds for 10 minutes, or until the event starts. Purchases are simulated: no money is taken, and tickets are not valid for a real event.
              </p>
              <div className="form-group mb-4 max-w-[120px]">
                <label htmlFor="quantity">Quantity</label>
                <select id="quantity" value={Math.min(quantity, Math.max(1, event.available))} onChange={(e) => setQuantity(Number(e.target.value))}>
                  {[1, 2].filter((n) => n <= event.available).map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </div>
              {message && (
                <p role="status" className={"mb-4 text-sm " + (message.type === "error" ? "text-message-error" : "text-message-success")}>
                  {message.text}
                  {message.link && <> <Link to="/reservations" className="underline">Go to My reservations</Link></>}
                </p>
              )}
              <button type="button" className="btn btn-primary" onClick={handleReserve} disabled={reserving || event.available <= 0}>
                {reserving ? "Reserving…" : "Reserve tickets"}
              </button>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">View only. Only customer accounts can reserve and buy tickets.</p>
          )}
        </div>
      )}

      <Comments eventId={event.id} open={event.status === "APPROVED" && event.isPublic} />
    </>
  );
}
