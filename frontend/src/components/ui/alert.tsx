import { CircleAlert, CircleCheck, Info, TriangleAlert } from "lucide-react";
import { cn } from "../../lib/utils";
import { Button } from "./button";

const KINDS = {
  success: [CircleCheck, "border-success/30 bg-success-soft text-success", "status"],
  danger: [CircleAlert, "border-danger/30 bg-danger-soft text-danger", "alert"],
  warning: [TriangleAlert, "border-warning/30 bg-warning-soft text-warning", "note"],
  info: [Info, "border-info/25 bg-info-soft text-info", undefined],
} as const;

/** A message in the page. Success and errors are also read out when they appear. */
export function Alert({ kind, className, children }: { kind: keyof typeof KINDS; className?: string; children: React.ReactNode }) {
  const [Icon, look, role] = KINDS[kind];
  return (
    <div role={role} className={cn("written flex gap-2.5 rounded-md border px-3.5 py-3 text-sm", look, className)}>
      <Icon aria-hidden="true" className="mt-px size-[1.125rem] shrink-0" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Something could not be loaded. */
export const LoadFailed = ({ children, onRetry }: { children: React.ReactNode; onRetry: () => void }) => (
  <Alert kind="danger" className="items-center">
    <div className="flex flex-wrap items-center justify-between gap-3"><span>{children}</span><Button size="sm" variant="secondary" onClick={onRetry}>Retry</Button></div>
  </Alert>
);
