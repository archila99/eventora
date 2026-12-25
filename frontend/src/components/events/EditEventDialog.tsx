import { useId, useState } from "react";
import { events, type OwnEvent } from "../../api";
import { MAX_EVENT_DESCRIPTION, MAX_EVENT_TITLE } from "../../lib/limits";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { ImagePicker } from "./ImagePicker";

export function EditEventDialog({ event, onSaved, onClose }: { event: OwnEvent; onSaved: () => void; onClose: () => void }) {
  const [title, setTitle] = useState(event.title ?? "");
  const [description, setDescription] = useState(event.description ?? "");
  const [imageUrl, setImageUrl] = useState(event.imageUrl ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const id = useId();

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      // An older event can have no image, or one that is no longer offered. Only send a new choice.
      await events.edit(event.id, { title, description, ...(imageUrl && imageUrl !== event.imageUrl ? { imageUrl } : {}) });
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
      setBusy(false);
    }
  };

  return (
    <Dialog title="Edit event" onClose={onClose}>
      <form onSubmit={save} className="space-y-4">
        <p className="text-sm text-muted-foreground">
          The date, venue and time can't be changed, because people may already have tickets. To change them, cancel this event and post a new one.
        </p>
        <div className="form-group">
          <label htmlFor={`${id}-title`}>Title</label>
          <Input id={`${id}-title`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={MAX_EVENT_TITLE} />
        </div>
        <div className="form-group">
          <label htmlFor={`${id}-description`}>Description</label>
          <Textarea id={`${id}-description`} value={description} onChange={(e) => setDescription(e.target.value)} rows={4} maxLength={MAX_EVENT_DESCRIPTION} />
        </div>
        <ImagePicker value={imageUrl} onChange={setImageUrl} />
        {error && <p role="alert" className="text-sm text-message-error">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save changes"}</Button>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>Go back</Button>
        </div>
      </form>
    </Dialog>
  );
}
