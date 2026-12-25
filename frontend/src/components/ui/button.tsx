import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";
import { Spinner } from "./spinner";

const styles = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 aria-disabled:cursor-not-allowed aria-disabled:opacity-60",
  {
    variants: {
      variant: {
        primary: "bg-primary text-primary-foreground hover:bg-primary-hover",
        secondary: "border border-input/60 bg-secondary text-secondary-foreground hover:border-input hover:bg-accent",
        ghost: "text-foreground hover:bg-accent",
        danger: "bg-danger-solid text-white hover:bg-danger-hover",
        /** Opens the question before a drastic change. The answer uses `danger`. */
        dangerQuiet: "border border-danger/40 bg-secondary text-danger hover:bg-danger-soft",
        navy: "text-navy-foreground hover:bg-navy-raised",
        navyOutline: "border border-navy-muted/50 text-navy-foreground hover:bg-navy-raised",
      },
      size: {
        sm: "h-9 px-3 coarse:h-11",
        md: "h-11 px-5",
        icon: "size-10 coarse:size-11",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  }
);

type Props = React.ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof styles> & {
  /** Puts the look on the child instead, usually a Link. */
  asChild?: boolean;
  /** Shows that the work has begun and refuses another press. Change the label too, such as "Saving…". */
  loading?: boolean;
};

export const Button = React.forwardRef<HTMLButtonElement, Props>(({ className, variant, size, asChild, loading, disabled, children, type = "button", ...props }, ref) => {
  const look = cn(styles({ variant, size }), className);
  if (asChild) return <Slot className={look} ref={ref} {...props}>{children}</Slot>;
  return <button ref={ref} type={type} className={look} disabled={disabled || loading} {...props}>{loading && <Spinner />}{children}</button>;
});
Button.displayName = "Button";
