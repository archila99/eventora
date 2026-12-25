import type { LucideIcon } from "lucide-react";

/** Says why a list is empty and, if possible, what to do about it. */
export const EmptyState = ({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children?: React.ReactNode; action?: React.ReactNode }) => (
  <div className="flex flex-col items-center rounded-lg border border-dashed border-input/60 bg-card px-5 py-12 text-center">
    <span className="mb-4 grid size-12 place-items-center rounded-full bg-info-soft text-info"><Icon aria-hidden="true" className="size-6" /></span>
    <p className="written font-semibold">{title}</p>
    {children && <p className="mt-1.5 max-w-md text-sm text-muted-foreground">{children}</p>}
    {action && <div className="mt-5">{action}</div>}
  </div>
);
