/** The heading of a page, with its main action beside it. */
export const PageHeader = ({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) => (
  <div className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4 sm:mb-8">
    <div className="min-w-0 max-w-2xl">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
      {children && <p className="written mt-1.5 text-sm text-muted-foreground sm:text-base">{children}</p>}
    </div>
    {action}
  </div>
);
