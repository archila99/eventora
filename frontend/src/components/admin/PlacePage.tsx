import { Plus, type LucideIcon } from "lucide-react";
import { useId, useState } from "react";
import { useLoaded } from "../../hooks/useLoaded";
import { useAdminActions } from "./AdminList";
import { Alert, LoadFailed } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { DataTable, type Column } from "../ui/data-table";
import { Dialog } from "../ui/dialog";
import { EmptyState } from "../ui/empty-state";
import { control, Field } from "../ui/field";
import { PageHeader } from "../ui/page-header";
import { Skeleton } from "../ui/skeleton";

type Entry = { name: string; label: string; hint?: string; input: React.InputHTMLAttributes<HTMLInputElement> };
type Values = Record<string, string>;
type PlaceRecord = { id: string; name: string; isActive: boolean };

type Props<T extends PlaceRecord> = {
  title: string; intro: string; icon: LucideIcon;
  /** Such as "venue" and "Venue". */
  noun: string; Noun: string;
  load: () => Promise<T[]>;
  columns: Column<T>[];
  entries: Entry[];
  blank: Values;
  valuesOf: (record: T) => Values;
  create: (values: Values) => Promise<unknown>;
  update: (id: string, values: Values) => Promise<unknown>;
  setActive: (id: string, active: boolean) => Promise<unknown>;
  /** What can't be changed once events use it. */
  editNote: string;
};

/** Manages venues or time slots: both are named records that events refer to, so they are deactivated but never deleted. */
export function PlacePage<T extends PlaceRecord>({ title, intro, icon, noun, Noun, load, columns, entries, blank, valuesOf, create, update, setActive, editNote }: Props<T>) {
  const { data, failed, reload } = useLoaded(load);
  const { ask, done, windows } = useAdminActions(reload);
  const [editing, setEditing] = useState<T | "new" | null>(null);

  const actions = (r: T) => (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="secondary" aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}>Edit</Button>
      {r.isActive ? (
        <Button size="sm" variant="dangerQuiet" aria-label={`Deactivate ${r.name}`} onClick={() => ask({ title: `Deactivate “${r.name}”?`, danger: true, confirmLabel: `Deactivate this ${noun}`, explanation: `Artists can no longer choose it for new events. Existing events keep it, and you can activate it again.` }, () => setActive(r.id, false), `${Noun} deactivated`)}>Deactivate</Button>
      ) : (
        <Button size="sm" variant="secondary" aria-label={`Activate ${r.name}`} onClick={() => ask({ title: `Activate “${r.name}”?`, confirmLabel: `Activate this ${noun}`, explanation: "Artists can choose it for new events again." }, () => setActive(r.id, true), `${Noun} activated`)}>Activate</Button>
      )}
    </div>
  );
  return (
    <>
      <PageHeader title={title} action={<Button onClick={() => setEditing("new")}><Plus aria-hidden="true" className="size-4" />Add {noun}</Button>}>{intro}</PageHeader>
      {windows}
      {editing && (
        <PlaceDialog title={editing === "new" ? `Add a ${noun}` : `Edit “${editing.name}”`} entries={entries} note={editing === "new" ? undefined : editNote} start={editing === "new" ? blank : valuesOf(editing)}
          submitLabel={editing === "new" ? `Create ${noun}` : "Save changes"} onSave={(values) => (editing === "new" ? create(values) : update(editing.id, values))}
          onDone={() => done(editing === "new" ? `${Noun} created` : `${Noun} updated`)} onClose={() => setEditing(null)} />
      )}
      {failed ? <LoadFailed onRetry={reload}>This list could not be loaded. Please try again.</LoadFailed> : !data ? <Skeleton /> : data.length === 0 ? (
        <EmptyState icon={icon} title={`No ${noun}s yet`}>Artists need at least one to publish an event. Add the first with the button above.</EmptyState>
      ) : (
        <DataTable label={title} rows={data} columns={[...columns, { header: "Status", cell: (r) => (r.isActive ? <Badge tone="success">Active</Badge> : <Badge>Inactive</Badge>) }, { header: "Actions", cell: actions }]} />
      )}
    </>
  );
}

function PlaceDialog({ title, entries, note, start, submitLabel, onSave, onDone, onClose }: { title: string; entries: Entry[]; note?: string; start: Values; submitLabel: string; onSave: (values: Values) => Promise<unknown>; onDone: () => void; onClose: () => void }) {
  const [values, setValues] = useState(start);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useId();
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onSave(values);
      onDone();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setBusy(false);
    }
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={save} className="space-y-5">
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
        {entries.map(({ name, label, hint, input }) => (
          <Field key={name} id={`${id}-${name}`} label={label} required hint={hint}>
            {(f) => <input {...f} {...input} required value={values[name]} onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))} className={control()} />}
          </Field>
        ))}
        {error && <Alert kind="danger">{error}</Alert>}
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Go back</Button>
          <Button type="submit" loading={busy}>{busy ? "Saving…" : submitLabel}</Button>
        </div>
      </form>
    </Dialog>
  );
}
