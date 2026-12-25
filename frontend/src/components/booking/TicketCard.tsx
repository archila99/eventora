import type { tickets } from "../../api";
import { dayOfMonth, hasEnded, moment, monthName } from "../../lib/dates";
import { cn, titleOf } from "../../lib/utils";
import { Badge } from "../ui/badge";
import { EventFacts } from "./EventFacts";

type OwnTicket = Awaited<ReturnType<typeof tickets.my>>["items"][number];

/** A ticket with a stub to its right, or below it on a narrow screen. */
export function TicketCard({ ticket: t }: { ticket: OwnTicket }) {
  const valid = t.status === "SOLD";
  const title = titleOf(t.event);
  return (
    <article aria-label={title} className="card flex flex-col overflow-hidden sm:flex-row">
      <div aria-hidden="true" className={cn("flex shrink-0 items-center gap-2 px-5 py-2.5 font-bold sm:w-24 sm:flex-col sm:justify-center sm:gap-0 sm:px-0", valid ? "bg-navy text-navy-foreground" : "bg-muted text-muted-foreground")}>
        <span className="order-2 text-sm sm:order-none">{monthName(t.event.date)}</span><span className="text-xl leading-tight sm:text-4xl">{dayOfMonth(t.event.date)}</span>
      </div>
      <div className="min-w-0 flex-1 space-y-2.5 p-5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h2 className="written text-lg font-bold leading-snug tracking-tight">{title}</h2>
          {!valid ? <Badge tone="danger">Refunded</Badge> : hasEnded(t.event) ? <Badge>Event finished</Badge> : <Badge tone="success">Valid</Badge>}
        </div>
        <EventFacts event={t.event} />
        {valid && t.event.unavailable && <p className="text-sm text-muted-foreground">This event's page is not available at the moment. Your ticket is still valid.</p>}
        {!valid && (
          <p className="written text-sm text-muted-foreground">
            {t.refundReason === "EVENT_CANCELLED" ? `The event was cancelled: ${t.event.cancellationReason}` : "An administrator refunded this ticket."}
            <span className="block">This ticket is no longer valid. The refund is simulated; no money moved.</span>
          </p>
        )}
      </div>
      <dl className="space-y-2 border-t border-dashed border-input/70 bg-muted/50 p-5 text-xs sm:w-60 sm:shrink-0 sm:border-l sm:border-t-0">
        <div><dt className="text-muted-foreground">Purchased</dt><dd className="font-semibold">{t.purchasedAt ? moment(t.purchasedAt) : "Not recorded"}</dd></div>
        <div><dt className="text-muted-foreground">Ticket ID</dt><dd className="written font-mono">{t.id}</dd></div>
        <div><dt className="sr-only">Kind</dt><dd className="font-medium text-muted-foreground">Simulated ticket, no entry to a real event</dd></div>
      </dl>
    </article>
  );
}
