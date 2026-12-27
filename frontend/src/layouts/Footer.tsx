import { Link } from "react-router-dom";
import { useAuth } from "../AuthContext";
import { Wordmark } from "../components/ui/brand";

const link = "inline-flex min-h-9 items-center rounded-sm text-sm text-navy-muted hover:text-navy-foreground hover:underline underline-offset-4 coarse:min-h-11";

export function Footer() {
  const { user } = useAuth();
  return (
    <footer className="on-navy mt-auto border-t border-navy-line bg-navy text-navy-foreground">
      <div className="page flex flex-col gap-8 py-10 md:flex-row md:justify-between">
        <div className="max-w-md">
          <Wordmark />
          <p className="mt-4 text-sm leading-relaxed text-navy-muted">
            An independent portfolio project, not connected to any other service with this name. Purchases and refunds are simulated: no payment is ever taken, and tickets don’t admit anyone to a real event.
          </p>
        </div>
        <nav aria-label="Footer" className="flex flex-col gap-1 sm:flex-row sm:gap-8 md:flex-col md:gap-1">
          <Link to="/" className={link}>Discover</Link>
          {user ? <Link to="/account" className={link}>Account settings</Link> : <Link to="/register" className={link}>Create an account</Link>}
          <Link to="/privacy" className={link}>Privacy notice</Link>
          <Link to="/terms" className={link}>Terms of use</Link>
          <a href="https://github.com/archila99/eventora" className={link}>Source code on GitHub</a>
        </nav>
      </div>
    </footer>
  );
}
