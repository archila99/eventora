import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { MAX_SEARCH } from "../lib/limits";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";
import { control } from "./ui/field";

const PAUSE_MS = 300;

type Props = { id: string; label: string; placeholder: string; value: string; onSearch: (text: string) => void; large?: boolean };

/** A search field. It searches after a short pause in typing, or at once with Enter or the button. `value` is the search in use. */
export function SearchBox({ id, label, placeholder, value, onSearch, large }: Props) {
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
    <form role="search" className="flex w-full min-w-0 gap-2" onSubmit={(e) => { e.preventDefault(); search(text); }}>
      <div className="relative min-w-0 flex-1">
        <label htmlFor={id} className="sr-only">{label}</label>
        <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
        <input
          ref={input} id={id} type="text" enterKeyHint="search" autoComplete="off" maxLength={MAX_SEARCH} value={text} placeholder={placeholder}
          onChange={(e) => setText(e.target.value)} className={cn(control(), "text-ellipsis pl-11 pr-11", large && "h-12 sm:h-14 sm:text-base")}
        />
        {text && (
          <button type="button" aria-label="Clear search" onClick={() => { setText(""); search(""); input.current?.focus(); }}
            className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-md text-muted-foreground hover:text-foreground">
            <X aria-hidden="true" className="size-5" />
          </button>
        )}
      </div>
      <Button type="submit" className={cn("px-3.5 sm:px-6", large && "h-12 sm:h-14 sm:text-base")}><Search aria-hidden="true" className="size-5 sm:hidden" /><span className="sr-only sm:not-sr-only">Search</span></Button>
    </form>
  );
}
