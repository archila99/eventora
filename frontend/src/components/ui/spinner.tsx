import { LoaderCircle } from "lucide-react";
import { cn } from "../../lib/utils";

/** Decorative. Whatever shows it also says in words what is happening. */
export const Spinner = ({ className }: { className?: string }) => <LoaderCircle aria-hidden="true" className={cn("size-4 animate-spin", className)} />;
