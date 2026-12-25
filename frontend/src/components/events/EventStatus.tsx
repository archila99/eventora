import type { EventItem } from "../../api";
import { hasStarted } from "../../lib/dates";

export function EventStatus({ event }: { event: Pick<EventItem, "status" | "startsAt" | "endsAt" | "isPublic"> }) {
  const [label, style] = event.status === "CANCELLED" ? ["Cancelled", "badge-reject"]
    : new Date(event.endsAt) <= new Date() ? ["Finished", "badge-expired"]
    : hasStarted(event) ? ["In progress", "badge-pending"]
    : ["Upcoming", "badge-approve"];
  return (
    <span className="flex flex-wrap gap-1">
      <span className={"badge " + style}>{label}</span>
      {!event.isPublic && <span className="badge badge-pending">Hidden</span>}
    </span>
  );
}
