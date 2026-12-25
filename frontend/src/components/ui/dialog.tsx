import { useEffect, useId, useRef, useState } from "react";

/** A modal window. The browser's own dialog keeps the keyboard inside it and closes it with Escape. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onClose={onClose}
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-lg border bg-card p-5 text-card-foreground shadow-lg backdrop:bg-black/50">
      <h2 id={titleId} className="mb-3 text-lg font-semibold">{title}</h2>
      {children}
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

/** Asks before a change that affects other people, with the reason they will be given. */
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
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted-foreground">{explanation}</p>
        {reasonLabel && (
          <div className="form-group">
            <label htmlFor={id}>{reasonLabel}</label>
            <textarea id={id} value={reason} onChange={(e) => setReason(e.target.value)} rows={3} required minLength={5} maxLength={500}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          </div>
        )}
        {error && <p role="alert" className="text-sm text-message-error">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className={"btn btn-sm " + (danger ? "btn-danger" : "btn-primary")} disabled={busy}>{busy ? "Working…" : confirmLabel}</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} disabled={busy}>Go back</button>
        </div>
      </form>
    </Dialog>
  );
}
