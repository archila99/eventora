import { useCallback, useEffect, useRef, useState } from "react";
import type { Page } from "../api";

type State<T> = { items: T[] | null; next: string | null; busy: boolean; error: Error | null };

/**
 * A list that grows page by page. It starts again whenever `load` changes, so wrap that in useCallback with
 * the filters. Only one request runs at a time, and a record that comes twice is kept once.
 */
export function usePages<T extends { id: string }>(load: (cursor: string | undefined, signal: AbortSignal) => Promise<Page<T>>) {
  const empty: State<T> = { items: null, next: null, busy: true, error: null };
  const [state, setState] = useState(empty);
  const request = useRef<AbortController | null>(null);
  const loaded = useRef(0);

  const fetchPages = useCallback(async (before: T[], cursor: string | undefined, count: number) => {
    request.current?.abort();
    const { signal } = (request.current = new AbortController());
    setState((s) => ({ ...s, busy: true, error: null }));
    try {
      const items = new Map(before.map((item) => [item.id, item]));
      let next: string | null = cursor ?? null;
      for (let i = 0; i < count && (i === 0 || next); i++) {
        const page: Page<T> = await load(next ?? undefined, signal);
        for (const item of page.items) if (!items.has(item.id)) items.set(item.id, item);
        next = page.nextCursor;
      }
      if (signal.aborted) return;
      loaded.current = before.length ? loaded.current + count : count;
      setState({ items: [...items.values()], next, busy: false, error: null });
    } catch (e) {
      if (!signal.aborted) setState((s) => ({ ...s, busy: false, error: e as Error }));
    }
  }, [load]);

  useEffect(() => {
    loaded.current = 0;
    setState(empty);
    void fetchPages([], undefined, 1);
    return () => request.current?.abort();
  }, [fetchPages]);

  return {
    ...state,
    loadMore: () => { if (!state.busy && state.next) void fetchPages(state.items ?? [], state.next, 1); },
    /** Reads everything shown so far again, after a change. */
    reload: useCallback(() => fetchPages([], undefined, Math.max(1, loaded.current)), [fetchPages]),
  };
}
