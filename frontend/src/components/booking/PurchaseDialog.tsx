import { CircleCheck } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import type { Reservation } from "../../api";
import { buyReservation } from "../../lib/booking";
import { longDay, timeRange } from "../../lib/dates";
import { count, titleOf } from "../../lib/utils";
import { Alert } from "../ui/alert";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";

/** Shows what is about to be bought, then the tickets. `onSettled` runs after every answer, also after a refusal. */
export function PurchaseDialog({ reservation: { id, quantity, event }, onSettled, onClose }: { reservation: Reservation; onSettled: () => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [bought, setBought] = useState<string[] | null>(null);

  const confirm = async () => {
    setBusy(true);
    setError("");
    try {
      setBought(await buyReservation(id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Purchase failed");
    } finally {
      setBusy(false);
      onSettled(); // the reservation may also have run out
    }
  };

  const facts = [["Event", titleOf(event)], ["Date", longDay(event.date)], ["Time", timeRange(event.timeSlot)], ["Venue", event.location.name], ["Tickets", String(quantity)]];
  return (
    <Dialog title={bought ? "Purchase confirmed" : "Confirm your purchase"} onClose={onClose}>
      <div className="space-y-5">
        {bought && <p role="status" className="flex gap-2 text-sm font-medium text-success"><CircleCheck aria-hidden="true" className="size-5 shrink-0" />{count(quantity, "ticket")} {quantity === 1 ? "is" : "are"} yours.</p>}
        <dl className="divide-y rounded-md border text-sm">
          {facts.map(([name, value]) => <div key={name} className="flex justify-between gap-4 px-4 py-2.5"><dt className="text-muted-foreground">{name}</dt><dd className="written min-w-0 text-right font-semibold">{value}</dd></div>)}
          {bought?.map((ticket) => <div key={ticket} className="px-4 py-2.5"><dt className="text-muted-foreground">Ticket ID</dt><dd className="written font-mono text-xs">{ticket}</dd></div>)}
        </dl>
        {!bought && <Alert kind="info">This is a simulated purchase. No payment is taken, and the tickets are not valid for a real event.</Alert>}
        {error && <Alert kind="danger">{error}</Alert>}
        <div className="flex flex-wrap justify-end gap-3">
          {bought ? <><Button variant="secondary" onClick={onClose}>Done</Button><Button asChild><Link to="/tickets">View my tickets</Link></Button></>
            : <><Button variant="secondary" onClick={onClose} disabled={busy}>Go back</Button><Button onClick={() => void confirm()} loading={busy}>{busy ? "Confirming…" : "Confirm purchase"}</Button></>}
        </div>
      </div>
    </Dialog>
  );
}
