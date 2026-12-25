import { cn } from "../../lib/utils";

const Bone = ({ className }: { className: string }) => <div className={cn("animate-pulse rounded bg-muted-foreground/15", className)} />;

const SHAPES = {
  cards: { list: "grid gap-6 sm:grid-cols-2 lg:grid-cols-3", count: 6, item: <><Bone className="aspect-[3/2] rounded-none" /><div className="space-y-3 p-4"><Bone className="h-5 w-3/4" /><Bone className="h-4 w-1/2" /><Bone className="h-4 w-2/3" /></div></> },
  rows: { list: "space-y-3", count: 4, item: <div className="space-y-3 p-5"><Bone className="h-5 w-2/5" /><Bone className="h-4 w-3/5" /></div> },
  detail: { list: "", count: 1, item: <><Bone className="aspect-[2/1] rounded-none" /><div className="space-y-4 p-6"><Bone className="h-8 w-3/5" /><Bone className="h-4 w-2/5" /><Bone className="h-4 w-4/5" /></div></> },
};

/** Holds the place of content that is loading. `label` says so to people who can't see it. */
export function Skeleton({ shape = "rows", label = "Loading…" }: { shape?: keyof typeof SHAPES; label?: string }) {
  const { list, count, item } = SHAPES[shape];
  return (
    <div aria-live="polite">
      <p className="sr-only">{label}</p>
      <div aria-hidden="true" className={list}>{Array.from({ length: count }, (_, i) => <div key={i} className="overflow-hidden rounded-lg border bg-card">{item}</div>)}</div>
    </div>
  );
}
