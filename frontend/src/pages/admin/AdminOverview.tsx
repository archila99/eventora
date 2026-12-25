import { ArrowRight, CalendarDays, Clock, History, MapPin, ReceiptText, Ticket, Users, type LucideIcon } from "lucide-react";
import { Link } from "react-router-dom";
import { admin, locations, timeSlots } from "../../api";
import { AuditList } from "../../components/AuditList";
import { EventStatus } from "../../components/events/EventStatus";
import { LoadFailed } from "../../components/ui/alert";
import { PageHeader } from "../../components/ui/page-header";
import { Skeleton } from "../../components/ui/skeleton";
import { useLoaded } from "../../hooks/useLoaded";
import { useTitle } from "../../hooks/useTitle";
import { shortDay } from "../../lib/dates";
import { titleOf } from "../../lib/utils";

const nextEvents = async () => (await admin.events({ when: "upcoming" })).items.slice(0, 5);
const latest = async () => (await admin.audit({})).items.slice(0, 5);
/** These two lists come whole, so their numbers are complete. The others come in pages, so they have none here. */
const places = async () => {
  const [venues, slots] = await Promise.all([locations.all(), timeSlots.all()]);
  return { venues: venues.filter((v) => v.isActive).length, slots: slots.filter((s) => s.isActive).length };
};

export default function AdminOverview() {
  useTitle("Administration");
  const upcoming = useLoaded(nextEvents);
  const audit = useLoaded(latest);
  const { data: active } = useLoaded(places);
  const sections: [string, string, string, LucideIcon][] = [
    ["/admin/events", "Events", "Moderate, resize or cancel", CalendarDays], ["/admin/reservations", "Reservations", "Held and past reservations", Ticket],
    ["/admin/purchases", "Purchases", "Simulated sales and refunds", ReceiptText], ["/admin/users", "Users", "Accounts and their status", Users],
    ["/admin/venues", "Venues", active ? `${active.venues} active` : "Places and capacities", MapPin], ["/admin/time-slots", "Time slots", active ? `${active.slots} active` : "Times artists can choose", Clock],
  ];
  const heading = (id: string, text: string, to: string, link: string) => (
    <div className="mb-3 flex items-center justify-between gap-4"><h2 id={id} className="text-lg font-bold tracking-tight">{text}</h2><Link to={to} className="link inline-flex min-h-9 items-center gap-1.5 text-sm coarse:min-h-11">{link}<ArrowRight aria-hidden="true" className="size-4" /></Link></div>
  );

  return (
    <>
      <PageHeader title="Administration">Look after events, bookings, accounts and venues.</PageHeader>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {sections.map(([to, name, text, Icon]) => (
          <li key={to}>
            <Link to={to} className="card flex h-full items-center gap-4 p-4 transition-colors hover:border-input hover:bg-accent">
              <span className="grid size-10 shrink-0 place-items-center rounded-md bg-info-soft text-info"><Icon aria-hidden="true" className="size-5" /></span>
              <span className="min-w-0"><span className="block font-semibold">{name}</span><span className="block text-sm text-muted-foreground">{text}</span></span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="mt-9 grid gap-8 xl:grid-cols-2">
        <section aria-labelledby="next">
          {heading("next", "Next events", "/admin/events", "All events")}
          {upcoming.failed ? <LoadFailed onRetry={upcoming.reload}>Events could not be loaded.</LoadFailed> : !upcoming.data ? <Skeleton /> : (
            <ul className="card divide-y">
              {upcoming.data.length === 0 && <li className="p-5 text-sm text-muted-foreground">No upcoming events.</li>}
              {upcoming.data.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-4">
                  <div className="min-w-0"><Link to={"/events/" + e.id} className="written font-semibold hover:underline">{titleOf(e)}</Link><p className="written text-sm text-muted-foreground">{shortDay(e.date)} · {e.location.name} · {e.taken} of {e.capacity} taken</p></div>
                  <EventStatus event={e} />
                </li>
              ))}
            </ul>
          )}
        </section>
        <section aria-labelledby="latest">
          {heading("latest", "Latest activity", "/admin/audit", "Audit history")}
          {audit.failed ? <LoadFailed onRetry={audit.reload}>The latest activity could not be loaded.</LoadFailed> : !audit.data ? <Skeleton /> : <div className="card p-5"><AuditList entries={audit.data} /></div>}
        </section>
      </div>
      <p className="mt-8 flex gap-2 text-sm text-muted-foreground"><History aria-hidden="true" className="mt-0.5 size-4 shrink-0" />Every change you make here is recorded with your account.</p>
    </>
  );
}
