import { cn } from "../../lib/utils";

export type Column<T> = { header: string; cell: (row: T) => React.ReactNode; className?: string };

/**
 * A table that turns into a list of cards on narrow screens. The roles are written out because browsers
 * stop treating the elements as a table once CSS displays them as blocks.
 */
export function DataTable<T extends { id: string }>({ label, columns, rows, busy }: { label: string; columns: Column<T>[]; rows: T[]; busy?: boolean }) {
  return (
    <div className="md:overflow-x-auto md:rounded-lg md:border md:bg-card md:shadow-card">
      <table role="table" aria-label={label} aria-busy={busy} className={cn("block w-full text-left text-sm transition-opacity md:table", busy && "opacity-60")}>
        <thead role="rowgroup" className="hidden border-b bg-muted text-xs text-muted-foreground md:table-header-group">
          <tr role="row">{columns.map((c) => <th key={c.header} role="columnheader" scope="col" className="px-4 py-3 font-semibold">{c.header}</th>)}</tr>
        </thead>
        <tbody role="rowgroup" className="block space-y-3 md:table-row-group">
          {rows.map((row) => (
            <tr key={row.id} role="row" className="card block space-y-3 p-4 md:table-row md:rounded-none md:border-0 md:border-b md:bg-transparent md:shadow-none md:last:border-0 md:hover:bg-muted/40">
              {columns.map((c, i) => (
                <td key={c.header} role="cell" className={cn("written block md:table-cell md:px-4 md:py-3.5 md:align-top", c.className)}>
                  {i > 0 && <span aria-hidden="true" className="mb-0.5 block text-xs font-semibold text-muted-foreground md:hidden">{c.header}</span>}
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The full ID, which support questions and the search need. */
export const RecordId = ({ children }: { children: string }) => <span className="mt-0.5 block font-mono md:whitespace-nowrap text-[0.6875rem] text-muted-foreground">ID {children}</span>;
