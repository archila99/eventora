import { ImageIcon } from "lucide-react";
import { useState } from "react";
import { ImagePicker } from "./ImagePicker";

/** Shows the chosen image, and the images to choose from when asked. Artists can't upload their own. */
export function ImageField({ id, value, error, onChange }: { id: string; value: string; error?: string; onChange: (image: string) => void }) {
  const [choosing, setChoosing] = useState(false);
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">Event image <span aria-hidden="true" className="text-red-700 dark:text-red-400">*</span></p>
      {value ? (
        <img src={value} alt="Chosen event image" className="aspect-[2/1] w-full rounded-md border object-cover" />
      ) : (
        <div className="flex aspect-[2/1] w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed bg-muted/40 text-sm text-muted-foreground">
          <ImageIcon aria-hidden="true" className="size-8" />
          No image chosen yet
        </div>
      )}
      <button id={id} type="button" className="btn btn-secondary h-11" aria-expanded={choosing} aria-describedby={error ? `${id}-error` : undefined} onClick={() => setChoosing(!choosing)}>
        {choosing ? "Close images" : value ? "Change image" : "Choose an image"}
      </button>
      {error && <p id={`${id}-error`} className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      {choosing && <ImagePicker value={value} onChange={(image) => { onChange(image); setChoosing(false); document.getElementById(id)?.focus(); }} />}
    </div>
  );
}
