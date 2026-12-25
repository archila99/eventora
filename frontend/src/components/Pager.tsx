/** Moves between the pages of a long list. Goes below it. */
export function Pager({ page, hasNext, busy, onPrevious, onNext }: { page: number; hasNext: boolean; busy: boolean; onPrevious: () => void; onNext: () => void }) {
  if (page === 1 && !hasNext) return null;
  const button = (label: string, enabled: boolean, onClick: () => void) => (
    <button type="button" className="btn btn-secondary btn-sm aria-disabled:cursor-default aria-disabled:opacity-50" aria-disabled={!enabled || busy} onClick={() => { if (enabled && !busy) onClick(); }}>{label}</button>
  );
  return (
    <nav aria-label="Pages" className="mt-6 flex flex-wrap items-center justify-center gap-3 text-sm">
      {button("Previous", page > 1, onPrevious)}
      <span>Page {page}</span>
      {button("Next", hasNext, onNext)}
    </nav>
  );
}
