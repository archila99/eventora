import { useState } from "react";
import { Link } from "react-router-dom";
import { events, type OwnEvent } from "../../api";
import { moment } from "../../lib/dates";
import { titleOf } from "../../lib/utils";
import { EventFacts } from "../booking/EventFacts";
import { Alert } from "../ui/alert";
import { Button } from "../ui/button";
import { ReasonDialog } from "../ui/dialog";
import { EditEventDialog } from "./EditEventDialog";
import { EventImage } from "./EventImage";
import { EventStatus, eventState } from "./EventStatus";

/** One of the artist's own events, in any state, with what they can still do to it. */
export function OwnEventCard({ event, onChanged }: { event: OwnEvent; onChanged: (message?: string) => void }) {
  const [open, setOpen] = useState<"edit" | "cancel" | null>(null);
  const { sold, reserved, refunded } = event.tickets;
  const state = eventState(event);
  const title = titleOf(event);

  return (
    <article aria-label={title} className="card overflow-hidden sm:flex">
      <EventImage src={event.imageUrl} sizes="(min-width: 640px) 14rem, 100vw" className="aspect-[2/1] w-full sm:aspect-auto sm:w-52 sm:shrink-0" />
      <div className="min-w-0 flex-1 space-y-3 p-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5"><h2 className="written text-lg font-bold leading-snug tracking-tight">{title}</h2><EventStatus event={event} /></div>
        <EventFacts event={event} />
        <p className="text-sm font-medium">
          {sold} sold · {reserved} reserved · {event.available} of {event.capacity} available{refunded > 0 && ` · ${refunded} refunded (simulated)`}
        </p>
        {state === "cancelled" && <p className="written text-sm text-muted-foreground">Cancelled {event.cancelledByAdmin ? "by an administrator" : "by you"} on {moment(event.cancelledAt!)}: {event.cancellationReason}</p>}
        {event.hiddenAt && (
          <Alert kind="warning">Hidden by a moderator: {event.hiddenReason}<span className="mt-1 block">Only you can see this event. Booking is paused; tickets already sold stay valid.</span></Alert>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button asChild size="sm" variant="secondary"><Link to={"/events/" + event.id}>View</Link></Button>
          {state === "upcoming" && (
            <>
              <Button size="sm" variant="secondary" onClick={() => setOpen("edit")}>Edit</Button>
              <Button size="sm" variant="dangerQuiet" onClick={() => setOpen("cancel")}>Cancel event</Button>
            </>
          )}
          {(state === "running" || state === "finished") && <span className="text-sm text-muted-foreground">It has started, so it can’t be changed or cancelled any more.</span>}
        </div>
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
