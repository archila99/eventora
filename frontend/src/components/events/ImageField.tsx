import { ImageIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { EventImage } from "./EventImage";
import { ImagePicker } from "./ImagePicker";

/** Shows the chosen image, and the images to choose from when asked. Artists can't upload their own. */
export function ImageField({ id, value, error, onChange }: { id: string; value: string; error?: string; onChange: (image: string) => void }) {
  const [choosing, setChoosing] = useState(false);
  return (
    <div className="space-y-3">
      <p className="text-sm font-semibold">Event image <span aria-hidden="true" className="text-danger">*</span></p>
      {!choosing && (value ? (
        <EventImage src={value} alt="Chosen event image" sizes="40rem" className="aspect-[2/1] w-full rounded-md border" />
      ) : (
        <div className="flex aspect-[3/1] w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed border-input bg-muted/40 text-sm text-muted-foreground">
          <ImageIcon aria-hidden="true" className="size-8" />
          No image chosen yet
        </div>
      ))}
      {choosing && <ImagePicker value={value} onChange={(image) => { onChange(image); setChoosing(false); document.getElementById(id)?.focus(); }} />}
      <Button id={id} variant="secondary" aria-expanded={choosing} aria-describedby={error ? `${id}-error` : undefined} onClick={() => setChoosing(!choosing)}>
        {choosing ? "Close images" : value ? "Change image" : "Choose an image"}
      </Button>
      {error && <p id={`${id}-error`} className="text-sm font-medium text-danger">{error}</p>}
    </div>
  );
}
