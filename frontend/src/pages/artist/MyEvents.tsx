import { CalendarPlus, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { events } from "../../api";
import { OwnEventCard } from "../../components/events/OwnEventCard";
import { LoadMore } from "../../components/LoadMore";
import { Alert, LoadFailed } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { EmptyState } from "../../components/ui/empty-state";
import { PageHeader } from "../../components/ui/page-header";
import { Skeleton } from "../../components/ui/skeleton";
import { useToast } from "../../components/ui/toast";
import { usePages } from "../../hooks/usePages";
import { useTitle } from "../../hooks/useTitle";

export default function MyEvents() {
  useTitle("My events");
  const list = usePages(useCallback((cursor, signal) => events.myEvents(cursor, signal), []));
  const { state } = useLocation();
  const navigate = useNavigate();
  const notify = useToast();
  const [published, setPublished] = useState<{ id: string; title: string | null } | undefined>(state?.published);
  // Otherwise the message would come back whenever the page is reloaded.
  useEffect(() => { if (state) navigate(".", { replace: true, state: null }); }, [state, navigate]);
  const create = <Button asChild><Link to="/artist/events/new"><Plus aria-hidden="true" className="size-4" />Create an event</Link></Button>;
  const changed = (text?: string) => { if (text) { setPublished(undefined); notify("ok", text); } void list.reload(); };

  return (
    <>
      <PageHeader title="My events" action={create}>See how many tickets are booked, edit an event, or cancel it.</PageHeader>
      {published && <Alert kind="success" className="mb-6">Event published. <Link to={`/events/${published.id}`} className="link !text-inherit">See {published.title || "it"} as visitors do</Link></Alert>}
      {!list.items && list.error ? <LoadFailed onRetry={list.reload}>Your events could not be loaded. Please try again.</LoadFailed>
        : !list.items ? <Skeleton label="Loading your events…" />
        : list.items.length === 0 ? <EmptyState icon={CalendarPlus} title="No events yet">Create your first one with the button above. It appears on the home page straight away.</EmptyState>
        : (
          <>
            <ul className="space-y-4">{list.items.map((e) => <li key={e.id}><OwnEventCard event={e} onChanged={changed} /></li>)}</ul>
            <LoadMore {...list} label="events" />
          </>
        )}
    </>
  );
}
