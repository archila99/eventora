import { useCallback } from "react";
import { admin } from "../../api";
import { AdminList, FilterBar, useFilters } from "../../components/admin/AdminList";
import { ReservationState } from "../../components/booking/ReservationCard";
import { DataTable, RecordId } from "../../components/ui/data-table";
import { PageHeader } from "../../components/ui/page-header";
import { usePager } from "../../hooks/usePager";
import { useTitle } from "../../hooks/useTitle";
import { moment, shortDay } from "../../lib/dates";
import { titleOf } from "../../lib/utils";

export default function AdminReservations() {
  useTitle("Reservations · Administration");
  const { search, setSearch } = useFilters("", [""]);
  const list = usePager(useCallback((cursor, signal) => admin.reservations({ search, cursor }, signal), [search]));
  return (
    <>
      <PageHeader title="Reservations">Every reservation, the latest first. Unpaid ones are released by themselves when their time is up.</PageHeader>
      <FilterBar search={search} onSearch={setSearch} label="Search reservations" placeholder="Customer, email, event or reservation ID" />
      <AdminList list={list} noun="reservations" search={search}>
        {(items, busy) => (
          <DataTable label="Reservations" rows={items} busy={busy} columns={[
            { header: "Event", cell: (r) => <><p className="font-semibold">{titleOf(r.event)}</p><p className="text-muted-foreground">{shortDay(r.event.date)}, {r.event.location.name}</p><RecordId>{r.id}</RecordId></> },
            { header: "Customer", cell: (r) => <><p>{r.user.name}</p><p className="text-muted-foreground">{r.user.email}</p></> },
            { header: "Tickets", cell: (r) => r.quantity },
            { header: "Reserved", cell: (r) => <><p>{moment(r.createdAt)}</p><p className="text-xs text-muted-foreground">{r.status === "ACTIVE" ? "Expires" : "Was held until"} {moment(r.expiresAt)}</p></> },
            { header: "Status", cell: (r) => <ReservationState status={r.status} /> },
          ]} />
        )}
      </AdminList>
    </>
  );
}
