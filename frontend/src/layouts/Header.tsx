import { ChevronDown, LogOut, Menu, Moon, Sun, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../AuthContext";
import { Button } from "../components/ui/button";
import { Wordmark } from "../components/ui/brand";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "../components/ui/dropdown-menu";
import { useToast } from "../components/ui/toast";
import { useTheme } from "../hooks/useTheme";
import { cn } from "../lib/utils";
import { ARTIST, MAIN } from "./navigation";

const ROLES = { USER: "Customer", ARTIST: "Artist", ADMIN: "Administrator" };

export function Header() {
  const { user, loading, logout } = useAuth();
  const { dark, toggle } = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const navigate = useNavigate();
  const notify = useToast();

  const leave = async () => {
    setMenuOpen(false);
    try {
      await logout();
      navigate("/");
    } catch {
      notify("error", "Could not log out. Please check your connection and try again.");
    }
  };

  return (
    <header className="on-navy sticky top-0 z-40 border-b border-navy-line bg-navy text-navy-foreground">
      <a href="#main" className="sr-only z-50 rounded-md bg-primary px-4 py-2 font-semibold text-primary-foreground focus:not-sr-only focus:absolute focus:left-4 focus:top-3">Skip to content</a>
      <div className="page flex h-16 items-center gap-6">
        <Link to="/" aria-label="Eventora home" className="flex rounded-md"><Wordmark /></Link>
        <nav aria-label="Main" className="hidden h-full items-stretch gap-1 md:flex">
          {MAIN[user?.role ?? "VISITOR"].map(({ to, label, end }) => (
            <NavLink key={to} to={to} end={end} className={({ isActive }) => cn("flex items-center border-b-2 border-transparent px-3 pt-0.5 text-sm font-medium text-navy-muted transition-colors hover:text-navy-foreground", isActive && "border-sky-400 text-navy-foreground")}>{label}</NavLink>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1 sm:gap-2">
          <Button variant="navy" size="icon" aria-label={dark ? "Day mode" : "Night mode"} onClick={toggle}>{dark ? <Sun aria-hidden="true" className="size-5" /> : <Moon aria-hidden="true" className="size-5" />}</Button>
          {user ? (
            <div className="hidden md:block">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="navy" size="sm"><UserRound aria-hidden="true" className="size-5" /><span className="max-w-40 truncate">{user.name}</span><ChevronDown aria-hidden="true" className="size-4 text-navy-muted" /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <div className="px-2.5 py-2 text-sm"><p className="truncate font-semibold">{user.name}</p><p className="text-xs text-muted-foreground">{ROLES[user.role]}</p></div>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => navigate("/account")}><UserRound aria-hidden="true" className="size-4" />Account settings</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void leave()}><LogOut aria-hidden="true" className="size-4" />Log out</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          ) : !loading && (
            <div className="hidden items-center gap-2 md:flex">
              <Button asChild variant="navy" size="sm"><Link to="/login">Log in</Link></Button>
              <Button asChild size="sm"><Link to="/register">Sign up</Link></Button>
            </div>
          )}
          <Button variant="navy" size="icon" className="md:hidden" aria-label="Open menu" aria-haspopup="dialog" onClick={() => setMenuOpen(true)}><Menu aria-hidden="true" className="size-6" /></Button>
        </div>
      </div>
      {menuOpen && <MobileMenu onClose={() => setMenuOpen(false)} onLogOut={() => void leave()} />}
    </header>
  );
}

/** The whole navigation on a narrow screen. A dialog, so the keyboard stays inside and Escape closes it. */
function MobileMenu({ onClose, onLogOut }: { onClose: () => void; onLogOut: () => void }) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const opened = useRef(pathname);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => { if (pathname !== opened.current) onClose(); }, [pathname, onClose]);
  // The space for a dashboard has its own menu, but an artist's three pages fit here too.
  const places = [...MAIN[user?.role ?? "VISITOR"], ...(user?.role === "ARTIST" ? ARTIST.slice(1) : []), ...(user ? [{ to: "/account", label: "Account settings" }] : [])];

  return (
    <dialog ref={dialog} aria-label="Menu" onClose={onClose} onClick={(e) => { if (e.target === dialog.current) onClose(); }}
      className="on-navy m-0 ml-auto h-dvh max-h-none w-[min(20rem,88vw)] max-w-none overflow-y-auto border-l border-navy-line bg-navy p-0 text-navy-foreground backdrop:bg-slate-950/60 animate-in slide-in-from-right duration-200">
      <div className="flex min-h-full flex-col">
        <div className="flex h-16 items-center justify-between border-b border-navy-line pl-5 pr-3">
          <div className="min-w-0"><p className="truncate font-semibold">{user?.name ?? "Menu"}</p>{user && <p className="text-xs text-navy-muted">{ROLES[user.role]}</p>}</div>
          <Button variant="navy" size="icon" aria-label="Close menu" onClick={onClose}><X aria-hidden="true" className="size-6" /></Button>
        </div>
        <nav aria-label="Main" className="flex flex-col gap-1 p-3">
          {places.map(({ to, label, end }) => (
            <NavLink key={to} to={to} end={end || to.startsWith("/artist")} onClick={onClose} className={({ isActive }) => cn("flex min-h-12 items-center rounded-md px-3 font-medium text-navy-muted hover:bg-navy-raised hover:text-navy-foreground", isActive && "bg-navy-raised text-navy-foreground")}>{label}</NavLink>
          ))}
        </nav>
        <div className="mt-auto flex flex-col gap-3 border-t border-navy-line p-5">
          {user ? <Button variant="navyOutline" onClick={onLogOut}><LogOut aria-hidden="true" className="size-4" />Log out</Button> : (
            <>
              <Button asChild><Link to="/register">Sign up</Link></Button>
              <Button asChild variant="navyOutline"><Link to="/login">Log in</Link></Button>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
