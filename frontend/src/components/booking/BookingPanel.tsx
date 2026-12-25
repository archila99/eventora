import { Info, Ticket } from "lucide-react";
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import type { EventItem } from "../../api";
import { useAuth } from "../../AuthContext";
import { useNow } from "../../hooks/useNow";
import { reserveTickets, type ReserveResult } from "../../lib/booking";
import { cn } from "../../lib/utils";
import { Alert } from "../ui/alert";
import { Button } from "../ui/button";
import { control, Field } from "../ui/field";
import { Countdown } from "./Countdown";

type Props = { event: EventItem & { taken: number; available: number }; /** Reads the event again. */ onChanged: () => void };

/** Everything about getting tickets for one event, or why that is not possible. */
export function BookingPanel({ event, onChanged }: Props) {
  const { user } = useAuth();
  const here = useLocation();
  const [quantity, setQuantity] = useState(1);
  const [reserving, setReserving] = useState(false);
  const [result, setResult] = useState<ReserveResult | null>(null);
  const now = useNow(!!result?.ok);
  const { available, capacity } = event;
  const most = Math.max(1, available);

  const reserve = async () => {
    setReserving(true);
    setResult(null);
    setResult(await reserveTickets(event.id, Math.min(quantity, most)));
    setReserving(false);
    onChanged(); // shows how many tickets are left now
  };

  const closed = event.status === "CANCELLED" ? "This event was cancelled. Tickets for it are no longer valid."
    : !event.bookingOpen ? (event.isPublic ? "Booking closed when this event started." : "Booking is paused.")
    : available <= 0 && !result ? "No tickets are available at the moment. Reserved tickets that nobody buys become available again." : "";

  return (
    <section aria-labelledby="booking" className="card p-5 sm:p-6">
      <h2 id="booking" className="text-lg font-bold tracking-tight">{closed ? "Tickets" : "Get tickets"}</h2>
      {event.status !== "CANCELLED" && (
        <div className="mt-3">
          <p className="text-sm"><strong>{available}</strong> of {capacity} tickets available</p>
          <div aria-hidden="true" className="mt-2 h-2 overflow-hidden rounded-full bg-muted"><div className={cn("h-full rounded-full", available * 10 <= capacity ? "bg-warning" : "bg-primary")} style={{ width: `${(available / capacity) * 100}%` }} /></div>
        </div>
      )}
      <div className="mt-5 space-y-4">
        {closed ? <Alert kind={event.status === "CANCELLED" ? "warning" : "info"}>{closed}</Alert>
          : !user ? (
            <>
              <Button asChild className="w-full"><Link to="/login" state={{ from: here.pathname }}>Log in to reserve</Link></Button>
              <p className="text-center text-sm text-muted-foreground">New here? <Link to="/register" className="link">Create an account</Link></p>
            </>
          ) : user.role !== "USER" ? <p className="text-sm text-muted-foreground">View only. Only customer accounts can reserve and buy tickets.</p>
          : (
            <>
              {result && (
                <Alert kind={result.ok ? "success" : "danger"}>
                  <p>{result.text}</p>
                  {result.ok && <div className="mt-2 space-y-2"><Countdown expiresAt={result.expiresAt} now={now} /><Link to="/reservations" className="link inline-flex min-h-9 items-center coarse:min-h-11">Go to My reservations</Link></div>}
                </Alert>
              )}
              <Field id="quantity" label="Quantity" plain hint="Up to 2 tickets each">
                {(f) => (
                  <select {...f} value={Math.min(quantity, most)} onChange={(e) => setQuantity(Number(e.target.value))} className={control()}>
                    {[1, 2].filter((n) => n <= available).map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                )}
              </Field>
              <Button className="w-full" onClick={() => void reserve()} loading={reserving} disabled={available <= 0}>{!reserving && <Ticket aria-hidden="true" className="size-4" />}{reserving ? "Reserving…" : "Reserve tickets"}</Button>
              <p className="text-sm text-muted-foreground">A reservation holds for 10 minutes, or until the event starts.</p>
            </>
          )}
        <p className="flex gap-2 border-t pt-4 text-xs leading-relaxed text-muted-foreground"><Info aria-hidden="true" className="mt-px size-4 shrink-0" />Purchases are simulated: no money is taken, and tickets are not valid for a real event.</p>
      </div>
    </section>
  );
}
