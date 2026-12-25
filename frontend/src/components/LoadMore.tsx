import { useEffect, useRef } from "react";
import { Alert } from "./ui/alert";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";

type Props = { items: unknown[] | null; next: string | null; pages: number; busy: boolean; error: Error | null; loadMore: () => void; label: string; always?: boolean };

/** Goes below a list from usePages, and shows nothing while one page is enough, unless `always` is set. `label` names the records, such as "events". */
export function LoadMore({ items, next, pages, busy, error, loadMore, label, always }: Props) {
  const count = useRef<HTMLParagraphElement>(null);
  const pressed = useRef(false);
  // The button goes away with the last page. Keyboard users continue from here instead of the top of the page.
  useEffect(() => {
    if (busy || !pressed.current) return;
    pressed.current = false;
    if (!next) count.current?.focus();
  }, [busy, next]);

  if (!items || (!next && !error && pages === 1 && !always)) return null;
  return (
    <div className="flex flex-col items-center gap-3 py-8">
      {error && <Alert kind="danger">Some {label} could not be loaded. Please try again.</Alert>}
      {next && (
        // Not `disabled` while loading, because that would drop the keyboard focus.
        <Button variant="secondary" aria-disabled={busy} onClick={() => { if (!busy) { pressed.current = true; loadMore(); } }}>
          {busy && <Spinner />}{busy ? "Loading…" : `Load more ${label}`}
        </Button>
      )}
      <p ref={count} role="status" tabIndex={-1} className="text-sm text-muted-foreground">
        {next ? `Showing ${items.length} ${label}` : items.length === 1 ? `Showing 1 ${label.replace(/s$/, "")}` : `Showing all ${items.length} ${label}`}
      </p>
    </div>
  );
}
