import { SearchX } from "lucide-react";
import { useCallback, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import type { usePager } from "../../hooks/usePager";
import { cn } from "../../lib/utils";
import { HistoryDialog } from "../AuditList";
import { Pager } from "../Pager";
import { SearchBox } from "../SearchBox";
import { LoadFailed } from "../ui/alert";
import { ReasonDialog, type ReasonRequest } from "../ui/dialog";
import { EmptyState } from "../ui/empty-state";
import { control, Field } from "../ui/field";
import { Skeleton } from "../ui/skeleton";
import { useToast } from "../ui/toast";

/**
 * The search and one filter of a list. Back and the side menu find them again. The filter is in the address. The search can be a name or an
 * email address, so it is only in the browser's history entry, where neither the server nor its log sees it.
 */
export function useFilters<F extends string>(name: string, values: readonly F[]) {
  const [params, setParams] = useSearchParams();
  const search = (useLocation().state as { search?: string } | null)?.search ?? "";
  return {
    search, setSearch: (text: string) => setParams((now) => now, { replace: true, state: { search: text } }),
    filter: values.find((v) => v === params.get(name)) ?? values[0], setFilter: (value: string) => setParams(value === values[0] ? {} : { [name]: value }, { replace: true, state: { search } }),
  };
}

type BarProps = { search: string; onSearch: (text: string) => void; label: string; placeholder: string; children?: React.ReactNode };
export const FilterBar = ({ search, onSearch, label, placeholder, children }: BarProps) => (
  <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-end">
    <div className="min-w-0 flex-1"><SearchBox id="admin-search" label={label} placeholder={placeholder} value={search} onSearch={onSearch} /></div>
    {children}
  </div>
);
export const Choose = ({ id, label, value, onChange, options }: { id: string; label: string; value: string; onChange: (value: string) => void; options: [value: string, label: string][] }) => (
  <Field id={id} label={label} plain className="sm:w-44">
    {(f) => <select {...f} value={value} onChange={(e) => onChange(e.target.value)} className={control()}>{options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select>}
  </Field>
);

type ListProps<T> = { list: ReturnType<typeof usePager<T>>; /** Such as "events", for messages. */ noun: string; search?: string; children: (items: T[], busy: boolean) => React.ReactNode };

/** A list from usePager in each of its states, with its pages below. */
export function AdminList<T>({ list, noun, search, children }: ListProps<T>) {
  const { items, busy, failed, page } = list;
  return (
    <>
      {failed && <div className="mb-4"><LoadFailed onRetry={list.reload}>This list could not be loaded. Please try again.</LoadFailed></div>}
      <p ref={list.top} role="status" tabIndex={-1} className={cn("mb-3 text-sm text-muted-foreground", !(page > 1 && !busy) && "sr-only")}>{page > 1 && !busy && `Page ${page}`}</p>
      {!items ? !failed && <Skeleton /> : items.length === 0
        ? <EmptyState icon={SearchX} title={search ? `No ${noun} match “${search}”.` : `No ${noun}.`}>{search && "Check the spelling. An ID must be complete."}</EmptyState>
        : children(items, busy)}
      <Pager page={page} hasNext={list.hasNext} busy={busy} onPrevious={list.previous} onNext={list.next} />
    </>
  );
}

/** Asks before a change, then reloads the list and says how it went. Also opens the history of a record. */
export function useAdminActions(reload: () => void) {
  const notify = useToast();
  const [asking, setAsking] = useState<ReasonRequest | null>(null);
  const [history, setHistory] = useState<{ title: string; entityType: string; entityId: string } | null>(null);
  const done = useCallback((text: string) => { notify("ok", text); reload(); }, [notify, reload]);
  const ask = (request: Omit<ReasonRequest, "onConfirm">, work: (reason: string) => Promise<unknown>, text: string) =>
    setAsking({ ...request, onConfirm: async (reason) => { await work(reason); done(text); } });
  const windows = <>{history && <HistoryDialog {...history} onClose={() => setHistory(null)} />}{asking && <ReasonDialog {...asking} onClose={() => setAsking(null)} />}</>;
  return { ask, done, showHistory: setHistory, windows };
}
