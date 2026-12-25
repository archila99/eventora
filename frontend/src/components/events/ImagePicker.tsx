import { EVENT_IMAGES } from "../../constants/eventImages";

export function ImagePicker({ value, onChange }: { value: string; onChange: (image: string) => void }) {
  return (
    <div role="group" aria-label="Event image" className="grid grid-cols-3 gap-2">
      {EVENT_IMAGES.map((src, i) => (
        <button key={src} type="button" onClick={() => onChange(src)} aria-pressed={value === src} aria-label={`Image ${i + 1}`}
          className={"overflow-hidden rounded-md border " + (value === src ? "ring-2 ring-ring shadow-sm scale-[1.02]" : "opacity-90 hover:opacity-100")}>
          <img src={src} alt="" className="aspect-square w-full object-cover" />
        </button>
      ))}
    </div>
  );
}
