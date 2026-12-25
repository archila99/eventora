import type { EventItem } from "../../api";
import { hasStarted } from "../../lib/dates";

export function EventStatus({ event }: { event: Pick<EventItem, "status" | "startsAt" | "endsAt"> }) {
  const [label, style] = event.status === "CANCELLED" ? ["Cancelled", "badge-reject"]
    : new Date(event.endsAt) <= new Date() ? ["Finished", "badge-expired"]
    : hasStarted(event) ? ["In progress", "badge-pending"]
    : ["Upcoming", "badge-approve"];
  return <span className={"badge " + style}>{label}</span>;
}
