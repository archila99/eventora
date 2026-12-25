import { useState } from "react";
import { Link } from "react-router-dom";
import { events, type OwnEvent } from "../../api";
import { hasStarted } from "../../lib/dates";
import { ReasonDialog } from "../ui/dialog";
import { EditEventDialog } from "./EditEventDialog";
import { EventStatus } from "./EventStatus";

/** One of the artist's own events, in any state, with what they can still do to it. */
export function OwnEventCard({ event, onChanged }: { event: OwnEvent; onChanged: (message?: string) => void }) {
  const [open, setOpen] = useState<"edit" | "cancel" | null>(null);
  const { sold, reserved, refunded } = event.tickets;
  const canChange = event.status === "APPROVED" && !hasStarted(event);
  const title = event.title || "Concert";

  return (
    <article aria-label={title} className="card space-y-3">
      <div className="flex gap-4">
        {event.imageUrl && <img src={event.imageUrl} alt="" className="h-20 w-20 shrink-0 rounded-md object-cover" />}
        <div className="min-w-0 space-y-1">
          <h3 className="font-semibold [overflow-wrap:anywhere]">{title}</h3>
          <p className="text-sm text-muted-foreground">
            {event.location.name} · {event.date} · {event.timeSlot.name} ({event.timeSlot.startTime}–{event.timeSlot.endTime})
          </p>
          <EventStatus event={event} />
        </div>
      </div>
      <p className="text-sm">
        {sold} sold · {reserved} reserved · {event.available} of {event.capacity} available{refunded > 0 && ` · ${refunded} refunded (simulated)`}
      </p>
      {event.status === "CANCELLED" && (
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
          Cancelled {event.cancelledByAdmin ? "by an administrator" : "by you"} on {new Date(event.cancelledAt!).toLocaleString()}: {event.cancellationReason}
        </p>
      )}
      {event.hiddenAt && (
        <p className="text-sm [overflow-wrap:anywhere]">
          Hidden by a moderator: {event.hiddenReason}
          <span className="block text-muted-foreground">Only you can see this event. Booking is paused; tickets already sold stay valid.</span>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Link to={"/events/" + event.id} className="btn btn-secondary btn-sm">View</Link>
        {canChange && (
          <>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpen("edit")}>Edit</button>
            <button type="button" className="btn btn-danger btn-sm" onClick={() => setOpen("cancel")}>Cancel event</button>
          </>
        )}
      </div>
      {open === "edit" && <EditEventDialog event={event} onSaved={() => onChanged("Event updated")} onClose={() => setOpen(null)} />}
      {open === "cancel" && (
        <ReasonDialog title={`Cancel “${title}”?`} danger confirmLabel="Cancel this event" reasonLabel="Reason, shown to ticket holders"
          explanation={`This can't be undone. ${sold} sold and ${reserved} reserved tickets will stop being valid. Sold tickets are marked as refunded; this is a simulation and no money moves.`}
          onConfirm={async (reason) => { await events.cancel(event.id, reason); onChanged("Event cancelled"); }} onClose={() => setOpen(null)} />
      )}
    </article>
  );
}
