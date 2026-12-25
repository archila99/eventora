import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { Alert } from "./alert";
import { Button } from "./button";
import { control, Field } from "./field";

/** A modal window. The browser's own dialog keeps the keyboard inside it and closes it with Escape. */
export function Dialog({ title, onClose, wide, children }: { title: string; onClose: () => void; wide?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    ref.current?.showModal();
    // React removes the window without closing it first, so the browser doesn't return the focus by itself.
    return () => { if (opener?.isConnected) opener.focus(); };
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onClose={onClose}
      className={cn("m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] overflow-y-auto rounded-lg border bg-popover p-5 text-popover-foreground shadow-raised backdrop:bg-slate-950/60 animate-in fade-in zoom-in-95 duration-150 sm:p-6", wide ? "max-w-2xl" : "max-w-lg")}>
      <h2 id={titleId} className="written mb-4 pr-10 text-lg font-bold tracking-tight">{title}</h2>
      {children}
      {/* Last, so that the window opens with the focus on its first field or answer. */}
      <button type="button" aria-label="Close" onClick={() => ref.current?.close()} className="absolute right-3 top-3 grid size-10 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground coarse:size-11">
        <X aria-hidden="true" className="size-5" />
      </button>
    </dialog>
  );
}

export type ReasonRequest = {
  title: string;
  /** What will happen, in plain words. */
  explanation: string;
  confirmLabel: string;
  /** Leave out if no reason is needed. */
  reasonLabel?: string;
  danger?: boolean;
  /** Its error, if any, is shown and the window stays open. */
  onConfirm: (reason: string) => Promise<unknown>;
};

/** Asks before a change that affects other people or can't be undone, with a reason if one is needed. */
export function ReasonDialog({ title, explanation, confirmLabel, reasonLabel, danger, onConfirm, onClose }: ReasonRequest & { onClose: () => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useId();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onConfirm(reason.trim());
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      setBusy(false);
    }
  };

  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={submit} className="space-y-5">
        <p className="text-sm text-muted-foreground">{explanation}</p>
        {reasonLabel && (
          <Field id={id} label={reasonLabel} required>
            {(field) => <textarea {...field} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required minLength={5} maxLength={500} className={cn(control(), "h-auto py-2.5")} />}
          </Field>
        )}
        {error && <Alert kind="danger">{error}</Alert>}
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Go back</Button>
          <Button type="submit" variant={danger ? "danger" : "primary"} loading={busy}>{busy ? "Working…" : confirmLabel}</Button>
        </div>
      </form>
    </Dialog>
  );
}
