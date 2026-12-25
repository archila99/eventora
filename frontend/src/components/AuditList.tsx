import { useCallback } from "react";
import { admin, type AuditEntry } from "../api";
import { usePages } from "../hooks/usePages";
import { LoadMore } from "./LoadMore";
import { LoadFailed } from "./ui/alert";
import { Dialog } from "./ui/dialog";
import { Skeleton } from "./ui/skeleton";
import { moment } from "../lib/dates";

const text = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "nothing";
  if (typeof value === "object" && "from" in value && "to" in value) return `${text(value.from)} → ${text(value.to)}`;
  if (Array.isArray(value)) return value.map(text).join(", ");
  if (typeof value === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value)) return moment(value);
  return typeof value === "object" ? JSON.stringify(value) : String(value);
};
/** "ticketsRefunded" becomes "Tickets refunded", "EVENT_HIDDEN" becomes "Event hidden". */
const words = (key: string) => {
  const spaced = (/^[A-Z_]+$/.test(key) ? key.replace(/_/g, " ") : key.replace(/([A-Z])/g, " $1")).trim().toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};
function details(entry: AuditEntry): [string, unknown][] {
  if (!entry.details) return [];
  try { return Object.entries(JSON.parse(entry.details) as Record<string, unknown>); } catch { return [["details", entry.details]]; }
}

/** Records in the order in which things happened, the latest first. */
export function AuditList({ entries }: { entries: AuditEntry[] }) {
  if (!entries.length) return <p className="text-sm text-muted-foreground">Nothing recorded.</p>;
  return (
    <ul className="space-y-6 border-l-2 border-border pl-5">
      {entries.map((entry) => (
        <li key={entry.id} className="written relative text-sm">
          <span aria-hidden="true" className="absolute -left-[1.6875rem] top-1 size-3 rounded-full border-2 border-card bg-primary" />
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <strong>{words(entry.action)}</strong><time dateTime={entry.createdAt} className="text-xs text-muted-foreground">{moment(entry.createdAt)}</time>
          </div>
          <p className="text-muted-foreground">By {entry.user?.email ?? "System"}</p>
          <p className="text-xs text-muted-foreground">{words(entry.entityType)} <span className="font-mono">{entry.entityId}</span></p>
          {details(entry).length > 0 && (
            <dl className="mt-2 rounded-md bg-muted/60 px-3 py-2 text-xs">
              {details(entry).map(([key, value]) => <div key={key} className="flex flex-wrap gap-x-2 py-0.5"><dt className="text-muted-foreground">{words(key)}</dt><dd className="min-w-0 font-medium">{text(value)}</dd></div>)}
            </dl>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Everything recorded about one event, comment or account. */
export function HistoryDialog({ title, entityType, entityId, onClose }: { title: string; entityType: string; entityId: string; onClose: () => void }) {
  const list = usePages(useCallback((cursor, signal) => admin.audit({ entityType, entityId, cursor }, signal), [entityType, entityId]));
  return (
    <Dialog title={title} onClose={onClose}>
      {list.items ? <AuditList entries={list.items} /> : list.error ? <LoadFailed onRetry={list.reload}>{list.error.message}</LoadFailed> : <Skeleton />}
      <LoadMore {...list} label="records" />
    </Dialog>
  );
}
