import { Link } from "react-router-dom";
import type { Reservation } from "../../api";
import { useNow } from "../../hooks/useNow";
import { count, titleOf } from "../../lib/utils";
import { Badge, type Tone } from "../ui/badge";
import { Button } from "../ui/button";
import { Countdown } from "./Countdown";
import { EventFacts } from "./EventFacts";

const STATES: Record<string, [label: string, tone: Tone]> = { ACTIVE: ["Active", "warning"], CONVERTED: ["Purchased", "success"], EXPIRED: ["Expired", "neutral"], CANCELLED: ["Cancelled", "danger"] };
/** The state of a reservation in words. One whose time is up counts as expired before the server has tidied it away. */
export const ReservationState = ({ status, expired }: { status: string; expired?: boolean }) => {
  const [label, tone] = STATES[expired ? "EXPIRED" : status] ?? [status, "neutral"];
  return <Badge tone={tone}>{label}</Badge>;
};

export function ReservationCard({ reservation: r, onPurchase }: { reservation: Reservation; onPurchase: () => void }) {
  const active = r.status === "ACTIVE";
  const now = useNow(active);
  const held = active && Date.parse(r.expiresAt) > now;
  const title = titleOf(r.event);
  return (
    <article aria-label={title} className="card flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-2.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <h2 className="written text-lg font-bold leading-snug tracking-tight">{r.event.unavailable ? title : <Link to={"/events/" + r.event.id} className="hover:underline">{title}</Link>}</h2>
          <ReservationState status={r.status} expired={active && !held} />
        </div>
        <EventFacts event={r.event} />
        <p className="text-sm font-medium">{count(r.quantity, "ticket")}</p>
        {held && <Countdown expiresAt={r.expiresAt} now={now} />}
        {active && !held && <p className="text-sm text-muted-foreground">The time ran out before the purchase, so these tickets were released.</p>}
        {held && r.event.unavailable && <p className="text-sm text-muted-foreground">This event is not available at the moment, so it can't be bought.</p>}
        {r.event.status === "CANCELLED" && (
          <p className="written text-sm text-muted-foreground">
            The event was cancelled: {r.event.cancellationReason}
            {r.status === "CONVERTED" && <span className="block">Your tickets show their refund under My tickets.</span>}
          </p>
        )}
      </div>
      {held && !r.event.unavailable && <Button className="w-full sm:w-auto" onClick={onPurchase}>Purchase now</Button>}
      {r.status === "CONVERTED" && <Button asChild variant="secondary" className="w-full sm:w-auto"><Link to="/tickets">View tickets</Link></Button>}
    </article>
  );
}
