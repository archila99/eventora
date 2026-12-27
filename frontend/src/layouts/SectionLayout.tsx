import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { cn } from "../lib/utils";
import type { Destination } from "./navigation";

/** Several pages with a menu at the side, or above them on a narrow screen. Used by artists and administrators. */
export function SectionLayout({ label, places }: { label: string; places: Destination[] }) {
  const { pathname, search, state } = useLocation();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  // Coming back to a list finds its search and filters as they were left.
  const left = useRef<Record<string, { search: string; state: unknown }>>({});
  left.current[pathname] = { search, state };
  const current = places.find((p) => p.to === pathname);

  return (
    <div className="page py-6 sm:py-10 lg:grid lg:grid-cols-[12.5rem_minmax(0,1fr)] lg:gap-10">
      <div className="mb-6 lg:mb-0">
        <button type="button" aria-expanded={open} aria-controls="section-places" onClick={() => setOpen(!open)} className="card flex h-12 w-full items-center justify-between px-4 text-sm font-semibold lg:hidden">
          <span><span className="sr-only">{label} menu: </span>{current?.label ?? label}</span><ChevronDown aria-hidden="true" className={cn("size-5 text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
        <nav id="section-places" aria-label={label} className={cn("card mt-2 flex-col gap-1 p-2 lg:sticky lg:top-24 lg:mt-0 lg:flex lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none", open ? "flex" : "hidden")}>
          <p aria-hidden="true" className="hidden px-3 pb-2 text-xs font-semibold text-muted-foreground lg:block">{label}</p>
          {places.map(({ to, label: name, end }) => (
            <NavLink key={to} to={to + (left.current[to]?.search ?? "")} state={left.current[to]?.state} end={end} onClick={() => setOpen(false)} className={({ isActive }) => cn("flex min-h-10 items-center rounded-md px-3 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground coarse:min-h-11", isActive && "bg-info-soft font-semibold text-info hover:bg-info-soft hover:text-info")}>{name}</NavLink>
          ))}
        </nav>
      </div>
      <div className="min-w-0"><Outlet /></div>
    </div>
  );
}
