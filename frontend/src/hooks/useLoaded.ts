import { useCallback, useEffect, useRef, useState } from "react";

/** Something short that is loaded whole. `load` must not change between renders. */
export function useLoaded<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const last = useRef(0);
  const reload = useCallback(() => {
    const asked = ++last.current;
    setFailed(false);
    load().then((found) => { if (asked === last.current) setData(found); }, () => { if (asked === last.current) setFailed(true); });
  }, [load]);
  useEffect(() => { reload(); return () => { last.current++; }; }, [reload]);
  return { data, failed, reload };
}
