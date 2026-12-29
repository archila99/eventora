import { useId, useState } from "react";
import { events, type OwnEvent } from "../../api";
import { Alert } from "../ui/alert";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { EventTextFields, titleProblem } from "./EventTextFields";
import { ImageField } from "./ImageField";

export function EditEventDialog({ event, onSaved, onClose }: { event: OwnEvent; onSaved: () => void; onClose: () => void }) {
  const [title, setTitle] = useState(event.title ?? "");
  const [description, setDescription] = useState(event.description ?? "");
  const [imageUrl, setImageUrl] = useState(event.imageUrl ?? "");
  const [error, setError] = useState("");
  const [titleError, setTitleError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const id = useId();

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || uploading) return;
    const missing = titleProblem(title);
    setTitleError(missing);
    if (missing) return document.getElementById(`${id}-title`)?.focus();
    setBusy(true);
    setError("");
    try {
      // An older event can have no image, or one that is no longer offered. Only send a new choice.
      await events.edit(event.id, { title: title.trim(), description: description.trim(), ...(imageUrl && imageUrl !== event.imageUrl ? { imageUrl } : {}) });
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
      setBusy(false);
    }
  };

  return (
    <Dialog title="Edit event" onClose={onClose} wide>
      <form noValidate onSubmit={save} className="space-y-5">
        <p className="text-sm text-muted-foreground">
          The venue, date, time and capacity can't be changed, because people may already have tickets. For another venue, date or time, cancel this event and create a new one.
        </p>
        <EventTextFields id={id} title={title} description={description} titleError={titleError} onTitle={(t) => { setTitle(t); setTitleError(undefined); }} onDescription={setDescription} />
        <ImageField id={`${id}-image`} value={imageUrl} onChange={setImageUrl} onUploading={setUploading} />
        {error && <Alert kind="danger">{error}</Alert>}
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={onClose} disabled={busy}>Go back</Button>
          <Button type="submit" loading={busy} disabled={uploading}>{busy ? "Saving…" : "Save changes"}</Button>
        </div>
      </form>
    </Dialog>
  );
}
