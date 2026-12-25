import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { control, type FieldProps } from "./field";

export type Choice = { id: string; name: string; detail?: string };

const MOST = 50;

type Props = {
  field: FieldProps;
  /** Null while loading. */
  choices: Choice[] | null;
  value: string;
  /** Called with "" as soon as the text no longer names the chosen one. */
  onChange: (id: string) => void;
  /** Tells the form whether something is typed that is not a choice. */
  onTyped: (unfinished: boolean) => void;
  placeholder: string;
  /** Such as "venue" and "venues", for messages. */
  noun: [one: string, many: string];
};

/** A text field that suggests choices. Only a chosen one counts; text alone never does. */
export function Combobox({ field, choices, value, onChange, onTyped, placeholder, noun: [one, many] }: Props) {
  const chosen = choices?.find((c) => c.id === value);
  const [text, setText] = useState(chosen?.name ?? "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const words = chosen && text === chosen.name ? [] : text.toLowerCase().split(/\s+/).filter(Boolean);
  const matching = (choices ?? []).filter((c) => words.every((word) => c.name.toLowerCase().includes(word)));
  const shown = matching.slice(0, MOST);
  const optionId = (index: number) => `${field.id}-option-${index}`;

  const update = (next: string) => { setText(next); setActive(-1); setOpen(true); if (value) onChange(""); onTyped(!!next.trim()); };
  const choose = (choice: Choice) => { setText(choice.name); setOpen(false); setActive(-1); onChange(choice.id); onTyped(false); input.current?.focus(); };
  const clear = () => { setText(""); setActive(-1); setOpen(false); onChange(""); onTyped(false); input.current?.focus(); };

  useEffect(() => { if (open && active >= 0) list.current?.children[active]?.scrollIntoView({ block: "nearest" }); }, [open, active]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return setOpen(true);
      if (shown.length) setActive((a) => (e.key === "ArrowDown" ? (a + 1) % shown.length : a <= 0 ? shown.length - 1 : a - 1));
    } else if (e.key === "Enter" && open) {
      // Chooses instead of sending the form.
      e.preventDefault();
      const choice = shown[active] ?? (words.length && shown.length === 1 ? shown[0] : undefined);
      if (choice) choose(choice);
    } else if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  };

  const status = !choices ? `Loading ${many}…` : !shown.length ? `No ${one} matches “${text.trim()}”. Check the spelling, or choose one of the ${many} that Eventora offers.`
    : matching.length > MOST ? `Showing ${MOST} of ${matching.length}. Type more to find yours.` : "";
  return (
    <div className="relative" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) { setOpen(false); setActive(-1); } }}>
      <input
        {...field} ref={input} type="text" role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={`${field.id}-list`}
        aria-activedescendant={open && active >= 0 ? optionId(active) : undefined} autoComplete="off" value={text} placeholder={placeholder}
        onChange={(e) => update(e.target.value)} onClick={() => setOpen(true)} onKeyDown={onKeyDown} className={cn(control(field["aria-invalid"]), "pr-11")}
      />
      {text && (
        <button type="button" aria-label={`Clear ${one}`} onClick={clear}
          className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
          <X aria-hidden="true" className="size-5" />
        </button>
      )}
      <div className={cn("absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-lg", !open && "hidden")}>
        <ul ref={list} id={`${field.id}-list`} role="listbox" aria-label={many} className="max-h-64 overflow-y-auto">
          {shown.map((choice, i) => (
            // The mouse button must not take the focus away from the field.
            <li key={choice.id} id={optionId(i)} role="option" aria-selected={choice.id === value} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(choice)} onMouseMove={() => setActive(i)}
              className={cn("flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm", i === active && "bg-blue-600 text-white", choice.id === value && "font-semibold")}>
              <span className="min-w-0 [overflow-wrap:anywhere]">{choice.name}</span>
              {choice.detail && <span className={cn("shrink-0 text-xs", i !== active && "text-muted-foreground")}>{choice.detail}</span>}
            </li>
          ))}
        </ul>
        <p aria-live="polite" className="px-3 py-2 text-sm text-muted-foreground empty:hidden">{open ? status : ""}</p>
      </div>
    </div>
  );
}
