import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils";

/** What the control inside a Field needs, so that its hint and error are read out with it. */
export type FieldProps = { id: string; "aria-required"?: boolean; "aria-invalid"?: boolean; "aria-describedby"?: string };

type Props = {
  id: string; label: string; required?: boolean; hint?: React.ReactNode; error?: string;
  /** Leaves out "*" and "(optional)", for short forms in which everything is needed. */
  plain?: boolean;
  /** Shows how many characters are used. */
  count?: { used: number; maximum: number };
  className?: string;
  children: (props: FieldProps) => React.ReactNode;
};

/** One entry of a form: its label, the control, and below it a hint or what is wrong. */
export function Field({ id, label, required, hint, error, plain, count, className, children }: Props) {
  const describedBy = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ");
  return (
    <div className={cn("min-w-0 space-y-1.5", className)}>
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}{!plain && (required ? <> <span aria-hidden="true" className="text-danger">*</span></> : <> <span className="font-normal text-muted-foreground">(optional)</span></>)}
      </label>
      {children({ id, "aria-required": required, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy || undefined })}
      {error && <p id={`${id}-error`} className="text-sm font-medium text-danger">{error}</p>}
      {(hint || count) && (
        <div className="flex justify-between gap-3 text-xs text-muted-foreground">
          {hint ? <div id={`${id}-hint`}>{hint}</div> : <span />}
          {count && <span aria-hidden="true" className="shrink-0 tabular-nums">{count.used}/{count.maximum}</span>}
        </div>
      )}
    </div>
  );
}

/** The look of every text field, list and date in the application. */
export const control = (invalid?: boolean) => cn(
  // The margin keeps the label visible below the fixed header when the field gets the focus.
  "h-11 w-full min-w-0 scroll-mt-28 rounded-md border bg-card px-3 text-sm text-foreground transition-colors placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground",
  invalid ? "border-danger" : "border-input hover:border-foreground/60",
);

type InputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "id" | "onChange"> & { id: string; label: string; hint?: React.ReactNode; error?: string; onChange: (value: string) => void };

/** A required one-line entry with its label. */
export const TextField = ({ id, label, hint, error, onChange, className, ...input }: InputProps) => (
  <Field id={id} label={label} required plain hint={hint} error={error} className={className}>
    {(field) => <input {...field} required {...input} onChange={(e) => onChange(e.target.value)} className={control(!!error)} />}
  </Field>
);

/** As above for a password, which can be shown while typing it. */
export function PasswordField({ id, label, hint, error, onChange, ...input }: InputProps) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <Field id={id} label={label} required plain hint={hint} error={error}>
      {(field) => (
        <div className="relative">
          <input {...field} required {...input} type={shown ? "text" : "password"} autoCapitalize="none" spellCheck={false} onChange={(e) => onChange(e.target.value)} className={cn(control(!!error), "pr-12")} />
          <button type="button" aria-label={shown ? "Hide characters" : "Show characters"} aria-controls={id} onClick={() => setShown(!shown)} className="absolute right-0 top-0 grid size-11 place-items-center rounded-md text-muted-foreground hover:text-foreground">
            <Icon aria-hidden="true" className="size-5" />
          </button>
        </div>
      )}
    </Field>
  );
}
