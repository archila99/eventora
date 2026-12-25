import { Check } from "lucide-react";
import { EVENT_IMAGES } from "../../constants/eventImages";
import { cn } from "../../lib/utils";
import { EventImage } from "./EventImage";

/** What the pictures show, in the order of EVENT_IMAGES. */
const NAMES = ["Stage lights", "Record", "City at dusk", "Open air", "Microphone", "Rhythm"];

export function ImagePicker({ value, onChange }: { value: string; onChange: (image: string) => void }) {
  return (
    <div role="group" aria-label="Event image" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {EVENT_IMAGES.map((src, i) => (
        <button key={src} type="button" onClick={() => onChange(src)} aria-pressed={value === src} aria-label={`Image ${i + 1}: ${NAMES[i]}`}
          className={cn("overflow-hidden rounded-md border bg-card text-left text-xs font-semibold hover:border-foreground/50", value === src && "border-primary ring-2 ring-primary")}>
          <EventImage src={src} sizes="12rem" className="aspect-[3/2] w-full" />
          <span className="flex items-center justify-between gap-1 px-2.5 py-2">{NAMES[i]}{value === src && <Check aria-hidden="true" className="size-4 text-link" />}</span>
        </button>
      ))}
    </div>
  );
}
