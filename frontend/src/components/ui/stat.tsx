/** One number that covers everything it names, never only the loaded part of a list. */
export const Stats = ({ items }: { items: [name: string, value: number][] }) => (
  <dl className="card grid grid-cols-2 gap-px overflow-hidden bg-border lg:grid-cols-4">
    {items.map(([name, value]) => (
      <div key={name} className="flex flex-col-reverse justify-end gap-1 bg-card p-5"><dt className="text-sm text-muted-foreground">{name}</dt><dd className="text-3xl font-bold tabular-nums tracking-tight">{value.toLocaleString("en-GB")}</dd></div>
    ))}
  </dl>
);
