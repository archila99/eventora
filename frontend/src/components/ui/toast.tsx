import { CircleAlert, CircleCheck, X } from "lucide-react";
import { createContext, useCallback, useContext, useRef, useState } from "react";

type Kind = "ok" | "error";
type Message = { id: number; kind: Kind; text: string };

const ToastContext = createContext<(kind: Kind, text: string) => void>(() => undefined);

/** Shows a short message in the corner, for example after a change to a list. */
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [messages, setMessages] = useState<Message[]>([]);
  const last = useRef(0);
  const close = useCallback((id: number) => setMessages((all) => all.filter((m) => m.id !== id)), []);
  const notify = useCallback((kind: Kind, text: string) => {
    const id = ++last.current;
    setMessages((all) => [...all.slice(-2), { id, kind, text }]);
    setTimeout(() => close(id), kind === "ok" ? 5000 : 10000);
  }, [close]);

  return (
    <ToastContext.Provider value={notify}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col items-end gap-2 sm:left-auto sm:w-96">
        {messages.map(({ id, kind, text }) => (
          <div key={id} role={kind === "error" ? "alert" : undefined} className="pointer-events-auto flex w-full items-center gap-3 rounded-lg border bg-popover py-2 pl-4 pr-2 text-sm font-medium text-popover-foreground shadow-raised animate-in fade-in slide-in-from-bottom-2">
            {kind === "ok" ? <CircleCheck aria-hidden="true" className="size-5 shrink-0 text-success" /> : <CircleAlert aria-hidden="true" className="size-5 shrink-0 text-danger" />}
            <span className="written min-w-0 flex-1">{text}</span>
            <button type="button" aria-label="Dismiss message" onClick={() => close(id)} className="grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground coarse:size-11"><X aria-hidden="true" className="size-4" /></button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
