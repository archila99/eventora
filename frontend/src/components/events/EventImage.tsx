import { CalendarDays } from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils";

const BUNDLED = /^(\/images\/city-\d)\.jpg$/;

type Props = { src?: string | null; alt?: string; className?: string; /** How wide it is shown, as in the `sizes` attribute. */ sizes?: string; eager?: boolean };

/** The picture of an event. Without one, or if it can't be loaded, a neutral picture takes its place. */
export function EventImage({ src, alt = "", className, sizes = "(min-width: 1024px) 24rem, 100vw", eager }: Props) {
  const [failed, setFailed] = useState<string>();
  if (!src || failed === src) {
    return <div role={alt ? "img" : undefined} aria-label={alt || undefined} className={cn("grid place-items-center bg-navy text-navy-muted", className)}><CalendarDays aria-hidden="true" className="size-1/4 max-h-14 min-h-6" /></div>;
  }
  // The bundled pictures also come smaller and in a newer format. Older events can have an uploaded one.
  const name = BUNDLED.exec(src)?.[1];
  return (
    <picture className="contents">
      {name && <source className="hidden" type="image/webp" srcSet={`${name}-640.webp 640w, ${name}.webp 1200w`} sizes={sizes} />}
      <img src={src} alt={alt} loading={eager ? "eager" : "lazy"} decoding="async" onError={() => setFailed(src)} className={cn("bg-muted object-cover", className)} />
    </picture>
  );
}
