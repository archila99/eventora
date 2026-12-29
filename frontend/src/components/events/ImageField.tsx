import { ImageIcon, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { events } from "../../api";
import { shrinkPhoto } from "../../lib/photo";
import { Button } from "../ui/button";
import { EventImage } from "./EventImage";
import { ImagePicker } from "./ImagePicker";

type Props = {
  id: string; value: string; error?: string; onChange: (image: string) => void;
  /** Tells the form to wait, so that it isn't sent without the photo. */
  onUploading: (uploading: boolean) => void;
};

/** Shows the chosen image. Artists upload a photo or choose one of the images that come with Eventora. */
export function ImageField({ id, value, error, onChange, onUploading }: Props) {
  const [choosing, setChoosing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState("");
  // Nobody can load an uploaded photo before its event is saved, so this browser shows its own copy.
  const [uploaded, setUploaded] = useState<{ imageUrl: string; preview: string }>();
  const file = useRef<HTMLInputElement>(null);
  const message = problem || error;

  const upload = async (chosen: File | undefined) => {
    if (!chosen || uploading) return;
    setProblem("");
    setUploading(true);
    onUploading(true);
    try {
      const { photo, preview } = await shrinkPhoto(chosen);
      const { imageUrl } = await events.uploadPhoto(photo);
      setUploaded({ imageUrl, preview });
      setChoosing(false);
      onChange(imageUrl);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Your photo could not be uploaded");
    } finally {
      setUploading(false);
      onUploading(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold">Event image <span aria-hidden="true" className="text-danger">*</span></p>
      {!choosing && (value ? (
        <EventImage src={uploaded?.imageUrl === value ? uploaded.preview : value} alt="Chosen event image" sizes="40rem" className="aspect-[2/1] w-full rounded-md border" />
      ) : (
        <div className="flex aspect-[3/1] w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed border-input bg-muted/40 text-sm text-muted-foreground">
          <ImageIcon aria-hidden="true" className="size-8" />
          No image chosen yet
        </div>
      ))}
      {choosing && <ImagePicker value={value} onChange={(image) => { onChange(image); setProblem(""); setChoosing(false); document.getElementById(id)?.focus(); }} />}
      <div className="flex flex-wrap gap-3">
        <Button id={id} variant="secondary" disabled={uploading} aria-expanded={choosing} aria-describedby={message ? `${id}-error` : undefined} onClick={() => setChoosing(!choosing)}>
          {choosing ? "Close images" : value ? "Change image" : "Choose an image"}
        </Button>
        <Button variant="secondary" loading={uploading} aria-describedby={`${id}-rights`} onClick={() => file.current?.click()}>
          {!uploading && <Upload aria-hidden="true" className="size-4" />}{uploading ? "Uploading…" : "Upload a photo"}
        </Button>
        {/* Emptied after each choice, so that the same file can be chosen again. */}
        <input ref={file} type="file" accept="image/*" hidden aria-label="Photo file" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
      </div>
      <p id={`${id}-rights`} className="text-sm text-muted-foreground">
        A photo of the event or the venue works well. It is public. By uploading it you confirm that you may use it and that the people in it agree.
      </p>
      {message && <p id={`${id}-error`} role={problem ? "alert" : undefined} className="text-sm font-medium text-danger">{message}</p>}
    </div>
  );
}
