import { useId, useState } from "react";
import { admin, type AdminEvent } from "../../api";
import { count, titleOf } from "../../lib/utils";
import { Alert } from "../ui/alert";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { control, Field } from "../ui/field";

export function CapacityDialog({ event, onDone, onClose }: { event: AdminEvent; onDone: () => void; onClose: () => void }) {
  const [value, setValue] = useState(String(event.capacity));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useId();
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await admin.overrideCapacity(event.id, Number(value));
      onDone();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Change the capacity of “${titleOf(event)}”`} onClose={onClose}>
      <form noValidate onSubmit={save} className="space-y-5">
        <p className="text-sm text-muted-foreground">{count(event.taken, "ticket")} sold or reserved. {event.location.name} holds at most {event.location.maxCapacity.toLocaleString("en-GB")}.</p>
        <Field id={id} label="New capacity" required>
          {(f) => <input {...f} type="number" inputMode="numeric" min={Math.max(1, event.taken)} max={event.location.maxCapacity} value={value} onChange={(e) => setValue(e.target.value)} className={control(!!error)} />}
        </Field>
        {error && <Alert kind="danger">{error}</Alert>}
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Go back</Button>
          <Button type="submit" loading={busy}>{busy ? "Saving…" : "Set capacity"}</Button>
        </div>
      </form>
    </Dialog>
  );
}
