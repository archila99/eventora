import { describe, log } from "./log.js";

const running = new Set<Promise<void>>();

/** For work that goes on after its request was answered. Shutting down waits for it. */
export function inBackground(name: string, work: () => Promise<unknown>): void {
  const task: Promise<void> = work().then(() => undefined, (error) => log("error", "background_failed", { task: name, ...describe(error) })).finally(() => running.delete(task));
  running.add(task);
}

export const backgroundDone = async () => { while (running.size) await Promise.all(running); };

/**
 * Repeats a job, starting now. A run that is still busy makes the next one wait its turn. The result stops the job: it
 * tells the current run to finish early, and waits until it has.
 */
export function repeat(name: string, intervalMs: number, work: (stopping: AbortSignal) => Promise<unknown>): () => Promise<void> {
  const stop = new AbortController();
  let current: Promise<void> | undefined;
  const run = () => {
    current ??= work(stop.signal)
      .then(() => undefined, (error) => log("error", "job_failed", { job: name, ...describe(error) }))
      .finally(() => { current = undefined; });
  };
  const timer = setInterval(run, intervalMs);
  run();
  return async () => { clearInterval(timer); stop.abort(); await current; };
}
