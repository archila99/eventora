import { Link, Outlet } from "react-router-dom";
import { EventImage } from "../components/events/EventImage";
import { Wordmark } from "../components/ui/brand";
import { useTheme } from "../hooks/useTheme";

/** Around the pages for signing up, logging in and resetting a password. */
export default function AuthLayout() {
  useTheme();
  return (
    <div className="flex flex-1 flex-col lg:grid lg:grid-cols-2">
      <aside className="on-navy flex flex-col bg-navy text-navy-foreground">
        <div className="px-4 py-4 sm:px-6 lg:p-10"><Link to="/" aria-label="Eventora home" className="inline-flex rounded-md"><Wordmark /></Link></div>
        <div className="hidden flex-1 flex-col justify-center gap-8 px-10 pb-16 lg:flex">
          <EventImage src="/images/city-1.jpg" eager className="aspect-[3/2] w-full max-w-xl rounded-lg border border-navy-line" />
          <div className="max-w-md">
            <p className="text-3xl font-bold tracking-tight [text-wrap:balance]">Discover your next experience.</p>
            <p className="mt-3 text-navy-muted">An independent portfolio project. Ticket purchases are simulated, and no payment is ever taken.</p>
          </div>
        </div>
      </aside>
      <main id="main" className="flex flex-1 flex-col items-center px-4 py-8 sm:justify-center sm:px-6 sm:py-12"><div className="w-full max-w-md"><Outlet /></div>
        <nav aria-label="Legal" className="mt-10 flex flex-wrap justify-center gap-x-6">
          {[["/privacy", "Privacy notice"], ["/terms", "Terms of use"]].map(([to, name]) => <span key={to} className="inline-flex min-h-9 items-center text-sm coarse:min-h-11"><Link to={to} className="link">{name}</Link></span>)}
        </nav>
      </main>
    </div>
  );
}

/** The heading and text at the top of one of these pages. */
export const AuthHeading = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div className="mb-6">
    <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
    <p className="written mt-2 text-sm text-muted-foreground sm:text-base">{children}</p>
  </div>
);
