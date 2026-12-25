import { EyeOff } from "lucide-react";
import type { EventItem } from "../../api";
import { hasEnded, hasStarted } from "../../lib/dates";
import { Badge, type Tone } from "../ui/badge";

type Timed = Pick<EventItem, "status" | "startsAt" | "endsAt">;
export type EventState = "upcoming" | "running" | "finished" | "cancelled";

export const eventState = (event: Timed): EventState => (event.status === "CANCELLED" ? "cancelled" : hasEnded(event) ? "finished" : hasStarted(event) ? "running" : "upcoming");

const LOOK: Record<EventState, [string, Tone]> = { upcoming: ["Upcoming", "success"], running: ["In progress", "info"], finished: ["Finished", "neutral"], cancelled: ["Cancelled", "danger"] };

export function EventStatus({ event }: { event: Timed & { isPublic: boolean } }) {
  const [label, tone] = LOOK[eventState(event)];
  return <span className="flex flex-wrap gap-1.5"><Badge tone={tone}>{label}</Badge>{!event.isPublic && <Badge tone="warning" icon={EyeOff}>Hidden</Badge>}</span>;
}
