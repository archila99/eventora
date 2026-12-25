import { cn } from "../../lib/utils";

/** Three bars that read as an E and as a sound level, and a dot for the place on the map. The same drawing is public/favicon.svg. */
export const Mark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 32 32" aria-hidden="true" className={cn("size-8", className)}>
    <rect width="32" height="32" rx="8" fill="#2563eb" />
    <g fill="#fff"><rect x="8" y="7.5" width="16" height="4" rx="2" /><rect x="8" y="14" width="8.5" height="4" rx="2" /><rect x="8" y="20.5" width="16" height="4" rx="2" /></g>
    <circle cx="21.8" cy="16" r="2.4" fill="#fbbf24" />
  </svg>
);

export const Wordmark = ({ className }: { className?: string }) => (
  <span className={cn("inline-flex items-center gap-2.5 text-xl font-bold tracking-tight", className)}><Mark />Eventora</span>
);
