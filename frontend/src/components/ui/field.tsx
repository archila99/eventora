import { cn } from "../../lib/utils";

/** What the control inside a Field needs, so that its hint and error are read out with it. */
export type FieldProps = { id: string; "aria-required"?: boolean; "aria-invalid"?: boolean; "aria-describedby"?: string };

type Props = {
  id: string; label: string; required?: boolean; hint?: React.ReactNode; error?: string;
  /** Shows how many characters are used. */
  count?: { used: number; maximum: number };
  className?: string;
  children: (props: FieldProps) => React.ReactNode;
};

/** One entry of a form: its label, the control, and below it a hint or what is wrong. */
export function Field({ id, label, required, hint, error, count, className, children }: Props) {
  const describedBy = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ");
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <label htmlFor={id} className="block text-sm font-medium">
        {label} {required ? <span aria-hidden="true" className="text-red-700 dark:text-red-400">*</span> : <span className="font-normal text-muted-foreground">(optional)</span>}
      </label>
      {children({ id, "aria-required": required, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy || undefined })}
      {error && <p id={`${id}-error`} className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      <div className="flex justify-between gap-3 text-xs text-muted-foreground">
        {hint ? <p id={`${id}-hint`}>{hint}</p> : <span />}
        {count && <span aria-hidden="true" className="shrink-0">{count.used}/{count.maximum}</span>}
      </div>
    </div>
  );
}

/** The look of every control in a Field. */
export const control = (invalid?: boolean) => cn(
  // The margin keeps the label visible below the fixed header when the field gets the focus.
  "h-11 w-full min-w-0 scroll-mt-28 rounded-md border bg-card px-3 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground",
  invalid ? "border-red-700 dark:border-red-400" : "border-input",
);
