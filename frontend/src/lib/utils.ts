import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** "1 ticket", "2 tickets", "1,200 tickets" */
export const count = (n: number, one: string) => `${n.toLocaleString("en-GB")} ${one}${n === 1 ? "" : "s"}`;

/** Older events can have no title. */
export const titleOf = (event: { title?: string | null }) => event.title || "Concert";
