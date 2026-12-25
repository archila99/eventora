import { Ticket } from "lucide-react";
import { useCallback } from "react";
import { Link } from "react-router-dom";
import { tickets } from "../api";
import { TicketCard } from "../components/booking/TicketCard";
import { LoadMore } from "../components/LoadMore";
import { LoadFailed } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { EmptyState } from "../components/ui/empty-state";
import { PageHeader } from "../components/ui/page-header";
import { Skeleton } from "../components/ui/skeleton";
import { usePages } from "../hooks/usePages";
import { useTitle } from "../hooks/useTitle";

export default function MyTickets() {
  useTitle("My tickets");
  const list = usePages(useCallback((cursor, signal) => tickets.my(cursor, signal), []));

  return (
    <>
      <PageHeader title="My tickets">Every ticket you bought, including refunded ones. Purchases and refunds are simulated: no money moves.</PageHeader>
      {!list.items && list.error ? <LoadFailed onRetry={list.reload}>Your tickets could not be loaded.</LoadFailed>
        : !list.items ? <Skeleton label="Loading your tickets…" />
        : list.items.length === 0 ? (
          <EmptyState icon={Ticket} title="No tickets yet" action={<Button asChild><Link to="/">Discover events</Link></Button>}>Tickets appear here once you complete the purchase of a reservation.</EmptyState>
        ) : (
          <>
            <ul className="space-y-4">{list.items.map((t) => <li key={t.id}><TicketCard ticket={t} /></li>)}</ul>
            <LoadMore {...list} label="tickets" />
          </>
        )}
    </>
  );
}
