import { Timer } from "lucide-react";
import { clock } from "../../lib/dates";
import { cn } from "../../lib/utils";

/** How long tickets are still held. Only a help for the eye: the server decides when the time is up. */
export function Countdown({ expiresAt, now }: { expiresAt: string; now: number }) {
  const left = Math.max(0, Math.floor((Date.parse(expiresAt) - now) / 1000));
  return (
    <p className={cn("flex items-center gap-2 text-sm font-medium", left < 120 ? "text-danger" : "text-warning")}>
      <Timer aria-hidden="true" className="size-4 shrink-0" />
      <span>Held until {clock(expiresAt)} <span aria-hidden="true" className="tabular-nums">({Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} left)</span></span>
    </p>
  );
}
