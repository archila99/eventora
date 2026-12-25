import { useEffect, useState } from "react";

/** The current time, updated every second while `running`. Read from the clock, because phones pause timers. */
export function useNow(running: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return now;
}
