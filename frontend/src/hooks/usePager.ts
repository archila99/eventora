import { useCallback, useEffect, useRef, useState } from "react";
import type { Page } from "../api";

type Load<T> = (cursor: string | undefined, signal: AbortSignal) => Promise<Page<T>>;
const FIRST: string[] = [];

/**
 * A list shown one page at a time, for administrators. It starts again from the first page whenever `load`
 * changes, so wrap that in useCallback with the filters. An answer to an older question is never shown.
 */
export function usePager<T>(load: Load<T>) {
  // Where each page after the first begins, so that Previous can go back. The last one is shown.
  const [at, setAt] = useState({ load, places: FIRST });
  const places = at.load === load ? at.places : FIRST;
  const [shown, setShown] = useState<{ load: Load<T>; items: T[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController>();
  /** Gets the focus after turning a page, so that reading and tabbing continue at the top of the list. */
  const top = useRef<HTMLParagraphElement>(null);
  const turned = useRef(false);

  const read = useCallback(async () => {
    request.current?.abort();
    const { signal } = (request.current = new AbortController());
    setBusy(true);
    setFailed(false);
    try {
      const { items, nextCursor } = await load(places[places.length - 1], signal);
      if (signal.aborted) return;
      // A change can empty the last page. The one before it is then the last.
      if (!items.length && places.length) return setAt({ load, places: places.slice(0, -1) });
      setShown({ load, items, next: nextCursor });
    } catch {
      if (!signal.aborted) setFailed(true);
    }
    if (!signal.aborted) setBusy(false);
  }, [load, places]);
  useEffect(() => { void read(); return () => request.current?.abort(); }, [read]);

  useEffect(() => {
    if (busy || !turned.current) return;
    turned.current = false;
    top.current?.focus();
  }, [busy]);
  const turn = (to: string[]) => { turned.current = true; setAt({ load, places: to }); };

  // A change can finish after another page or filter was chosen, so it reloads what is shown by then.
  const latest = useRef(read);
  latest.current = read;
  const current = shown?.load === load ? shown : null;
  return {
    items: current?.items ?? null, busy, failed, top, page: places.length + 1, hasNext: !!current?.next,
    reload: useCallback(() => void latest.current(), []),
    previous: () => turn(places.slice(0, -1)),
    next: () => { if (current?.next) turn([...places, current.next]); },
  };
}
