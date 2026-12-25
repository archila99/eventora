import { useCallback } from "react";
import { admin, type AuditEntry } from "../api";
import { usePages } from "../lib/usePages";
import { LoadMore } from "./LoadMore";
import { Dialog } from "./ui/dialog";

const text = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "nothing";
  if (typeof value === "object" && "from" in value && "to" in value) return `${text(value.from)} → ${text(value.to)}`;
  return typeof value === "object" ? JSON.stringify(value) : String(value);
};
/** "ticketsRefunded" becomes "Tickets refunded", "EVENT_HIDDEN" becomes "Event hidden". */
const words = (key: string) => {
  const spaced = (/^[A-Z_]+$/.test(key) ? key.replace(/_/g, " ") : key.replace(/([A-Z])/g, " $1")).toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};
function details(entry: AuditEntry): [string, unknown][] {
  if (!entry.details) return [];
  try { return Object.entries(JSON.parse(entry.details) as Record<string, unknown>); } catch { return [["details", entry.details]]; }
}

export function AuditList({ entries }: { entries: AuditEntry[] }) {
  if (!entries.length) return <p className="text-sm text-muted-foreground">Nothing recorded.</p>;
  return (
    <ul className="space-y-3">
      {entries.map((entry) => (
        <li key={entry.id} className="border-b pb-3 text-sm last:border-0 last:pb-0 [overflow-wrap:anywhere]">
          <p><strong>{words(entry.action)}</strong> · {new Date(entry.createdAt).toLocaleString()}</p>
          <p className="text-muted-foreground">{entry.user?.email ?? "System"} · {entry.entityType} {entry.entityId}</p>
          {details(entry).map(([key, value]) => <p key={key}>{words(key)}: {text(value)}</p>)}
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
      <div className="max-h-[60vh] overflow-y-auto">
        {list.items ? <AuditList entries={list.items} /> : list.error ? <p role="alert" className="text-sm text-message-error">{list.error.message}</p> : <p className="text-sm">Loading…</p>}
        <LoadMore {...list} label="records" />
      </div>
      <button type="button" className="btn btn-secondary btn-sm mt-4" onClick={onClose}>Close</button>
    </Dialog>
  );
}
