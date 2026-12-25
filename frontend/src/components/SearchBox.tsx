import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MAX_SEARCH } from "../lib/limits";
import { cn } from "../lib/utils";

const PAUSE_MS = 300;

type Props = { id: string; label: string; placeholder: string; value: string; onSearch: (text: string) => void; onDark?: boolean };

/** A search field. It searches after a short pause in typing, or at once with Enter or the button. `value` is the search in use. */
export function SearchBox({ id, label, placeholder, value, onSearch, onDark }: Props) {
  const [text, setText] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  const current = useRef(value);
  const latest = useRef(onSearch);
  latest.current = onSearch;

  const search = (typed: string) => {
    const next = typed.trim().replace(/\s+/g, " ");
    if (next === current.current) return;
    current.current = next;
    latest.current(next);
  };
  useEffect(() => {
    const timer = setTimeout(() => search(text), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  // Changed from outside, for example by "Clear filters" or the back button.
  useEffect(() => {
    if (value === current.current) return;
    current.current = value;
    setText(value);
  }, [value]);

  return (
    <form role="search" className="flex w-full min-w-0 flex-col gap-2 min-[420px]:flex-row" onSubmit={(e) => { e.preventDefault(); search(text); }}>
      <div className="relative min-w-0 flex-1">
        <label htmlFor={id} className="sr-only">{label}</label>
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-slate-500" />
        <input
          ref={input} id={id} type="text" enterKeyHint="search" autoComplete="off" maxLength={MAX_SEARCH} value={text} placeholder={placeholder}
          onChange={(e) => setText(e.target.value)}
          className={cn(
            "h-11 w-full rounded-md border border-slate-300 bg-white pl-10 pr-11 text-sm text-slate-900 placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2",
            onDark ? "focus-visible:ring-sky-300 focus-visible:ring-offset-[#0b1736]" : "focus-visible:ring-ring",
          )}
        />
        {text && (
          <button
            type="button" aria-label="Clear search" onClick={() => { setText(""); search(""); input.current?.focus(); }}
            className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-md text-slate-500 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        )}
      </div>
      <button type="submit" className={cn("btn btn-strong h-11", onDark && "focus-visible:ring-sky-300")}>Search</button>
    </form>
  );
}
