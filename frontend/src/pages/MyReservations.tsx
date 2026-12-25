import { CalendarClock } from "lucide-react";
import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { reservations, type Reservation } from "../api";
import { PurchaseDialog } from "../components/booking/PurchaseDialog";
import { ReservationCard } from "../components/booking/ReservationCard";
import { LoadMore } from "../components/LoadMore";
import { LoadFailed } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { EmptyState } from "../components/ui/empty-state";
import { PageHeader } from "../components/ui/page-header";
import { Skeleton } from "../components/ui/skeleton";
import { usePages } from "../hooks/usePages";
import { useTitle } from "../hooks/useTitle";

export default function MyReservations() {
  useTitle("My reservations");
  const list = usePages(useCallback((cursor, signal) => reservations.my(cursor, signal), []));
  const [buying, setBuying] = useState<Reservation | null>(null);

  return (
    <>
      <PageHeader title="My reservations">Complete the purchase before a reservation expires. Purchases are simulated: no money is taken.</PageHeader>
      {buying && <PurchaseDialog reservation={buying} onSettled={() => void list.reload()} onClose={() => setBuying(null)} />}
      {!list.items && list.error ? <LoadFailed onRetry={list.reload}>Your reservations could not be loaded.</LoadFailed>
        : !list.items ? <Skeleton label="Loading your reservations…" />
        : list.items.length === 0 ? (
          <EmptyState icon={CalendarClock} title="No reservations yet" action={<Button asChild><Link to="/">Discover events</Link></Button>}>When you reserve tickets, they are held for you here while you complete the purchase.</EmptyState>
        ) : (
          <>
            <ul className="space-y-4">{list.items.map((r) => <li key={r.id}><ReservationCard reservation={r} onPurchase={() => setBuying(r)} /></li>)}</ul>
            <LoadMore {...list} label="reservations" />
          </>
        )}
    </>
  );
}
