import { useCallback } from "react";
import { admin } from "../../api";
import { AdminList, FilterBar, useAdminActions, useFilters } from "../../components/admin/AdminList";
import { Alert } from "../../components/ui/alert";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DataTable, RecordId } from "../../components/ui/data-table";
import { PageHeader } from "../../components/ui/page-header";
import { usePager } from "../../hooks/usePager";
import { useTitle } from "../../hooks/useTitle";
import { moment, shortDay } from "../../lib/dates";
import { titleOf } from "../../lib/utils";

export default function AdminPurchases() {
  useTitle("Purchases · Administration");
  const { search, setSearch } = useFilters("", [""]);
  const list = usePager(useCallback((cursor, signal) => admin.purchases({ search, cursor }, signal), [search]));
  const { ask, windows } = useAdminActions(list.reload);
  return (
    <>
      <PageHeader title="Purchases">Every ticket that was bought, the latest first.</PageHeader>
      {windows}
      <Alert kind="info" className="mb-5">All purchases and refunds are simulated. No money was taken, so none is returned.</Alert>
      <FilterBar search={search} onSearch={setSearch} label="Search purchases" placeholder="Customer, email, event, ticket or reservation ID" />
      <AdminList list={list} noun="purchases" search={search}>
        {(items, busy) => (
          <DataTable label="Purchases" rows={items} busy={busy} columns={[
            { header: "Event", cell: (t) => <><p className="font-semibold">{titleOf(t.event)}</p><p className="text-muted-foreground">{shortDay(t.event.date)}</p><RecordId>{t.id}</RecordId></> },
            { header: "Customer", cell: (t) => <><p>{t.user?.name}</p><p className="text-muted-foreground">{t.user?.email}</p></> },
            { header: "Purchased", cell: (t) => (t.purchasedAt ? moment(t.purchasedAt) : "Not recorded") },
            { header: "Status", cell: (t) => (t.status === "SOLD" ? <Badge tone="success">Sold</Badge> : <Badge>Refunded</Badge>) },
            { header: "Actions", cell: (t) => (t.status === "SOLD" ? (
              <Button size="sm" variant="dangerQuiet" onClick={() => ask({
                title: "Refund this ticket?", danger: true, confirmLabel: "Refund this ticket",
                explanation: `${t.user?.name ?? "The customer"} can no longer use the ticket for “${titleOf(t.event)}”, and it can be booked again. This can't be undone. The refund is simulated: no money moves.`,
              }, () => admin.refundTicket(t.id), "Ticket refunded")}>Refund</Button>
            ) : <span className="text-muted-foreground">None</span>) },
          ]} />
        )}
      </AdminList>
    </>
  );
}
