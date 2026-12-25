import { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { admin, type AdminEvent } from "../../api";
import { AdminList, Choose, FilterBar, useAdminActions, useFilters } from "../../components/admin/AdminList";
import { CapacityDialog } from "../../components/admin/CapacityDialog";
import { EventStatus } from "../../components/events/EventStatus";
import { Button } from "../../components/ui/button";
import { DataTable, RecordId } from "../../components/ui/data-table";
import { PageHeader } from "../../components/ui/page-header";
import { usePager } from "../../hooks/usePager";
import { useTitle } from "../../hooks/useTitle";
import { hasStarted, moment, shortDay, timeRange } from "../../lib/dates";
import { titleOf } from "../../lib/utils";

const note = "text-xs text-muted-foreground";

export default function AdminEvents() {
  useTitle("Events · Administration");
  const { search, setSearch, filter: when, setFilter } = useFilters("when", ["upcoming", "past", "all"]);
  const list = usePager(useCallback((cursor, signal) => admin.events({ when, search, cursor }, signal), [when, search]));
  const { ask, done, showHistory, windows } = useAdminActions(list.reload);
  const [resizing, setResizing] = useState<AdminEvent | null>(null);

  const actions = (e: AdminEvent) => (
    <div className="flex flex-wrap gap-2 md:w-56">
      {e.hiddenAt ? (
        <Button size="sm" variant="secondary" onClick={() => ask({
          title: `Restore “${titleOf(e)}”?`, confirmLabel: "Restore this event", reasonLabel: "Reason, kept in the audit log",
          explanation: e.status === "CANCELLED" ? "The public will see its page again. It stays cancelled." : "The public will see it again. Booking continues if it has not started yet.",
        }, (reason) => admin.restoreEvent(e.id, reason), "Event restored")}>Restore</Button>
      ) : (
        <Button size="sm" variant="secondary" onClick={() => ask({
          title: `Hide “${titleOf(e)}”?`, danger: true, confirmLabel: "Hide this event", reasonLabel: "Reason, shown to the artist",
          explanation: "Only you and the artist will see it, and booking pauses. Sold tickets stay valid. You can restore it at any time.",
        }, (reason) => admin.hideEvent(e.id, reason), "Event hidden")}>Hide</Button>
      )}
      <Button size="sm" variant="secondary" onClick={() => showHistory({ title: `History of “${titleOf(e)}”`, entityType: "Event", entityId: e.id })}>History</Button>
      {e.status === "APPROVED" && <Button size="sm" variant="secondary" onClick={() => setResizing(e)}>Capacity</Button>}
      {e.status === "APPROVED" && !hasStarted(e) && (
        <Button size="sm" variant="dangerQuiet" onClick={() => ask({
          title: `Cancel “${titleOf(e)}”?`, danger: true, confirmLabel: "Cancel this event", reasonLabel: "Reason, shown to the artist and ticket holders",
          explanation: `This can't be undone. ${e.tickets.sold} sold and ${e.tickets.reserved} reserved tickets will stop being valid. Sold tickets are marked as refunded; this is a simulation and no money moves.`,
        }, (reason) => admin.cancelEvent(e.id, reason), "Event cancelled")}>Cancel event</Button>
      )}
    </div>
  );

  return (
    <>
      <PageHeader title="Events">Hide or restore an event, change its capacity, or cancel it. Open an event to moderate its comments.</PageHeader>
      {windows}
      {resizing && <CapacityDialog event={resizing} onDone={() => done("Capacity updated")} onClose={() => setResizing(null)} />}
      <FilterBar search={search} onSearch={setSearch} label="Search events" placeholder="Title, artist, venue or event ID">
        <Choose id="event-time" label="Show events" value={when} onChange={setFilter} options={[["upcoming", "Upcoming"], ["past", "Past"], ["all", "All"]]} />
      </FilterBar>
      <AdminList list={list} noun="events" search={search}>
        {(items, busy) => (
          <DataTable label="Events" rows={items} busy={busy} columns={[
            { header: "Event", cell: (e) => <><Link to={"/events/" + e.id} className="text-base font-semibold hover:underline md:text-sm">{titleOf(e)}</Link><p className="text-muted-foreground">{e.artist.name}</p><RecordId>{e.id}</RecordId></> },
            { header: "When and where", cell: (e) => <><p className="md:whitespace-nowrap">{shortDay(e.date)}</p><p className="text-muted-foreground">{timeRange(e.timeSlot)}, {e.location.name}</p></> },
            { header: "Tickets", cell: (e) => <><p className="whitespace-nowrap tabular-nums">{e.taken} of {e.capacity} taken</p><p className={note}>{e.tickets.sold} sold, {e.tickets.reserved} reserved</p></> },
            { header: "Status", className: "md:max-w-60", cell: (e) => (
              <div className="space-y-1.5">
                <EventStatus event={e} />
                {e.status === "CANCELLED" && <p className={note}>Cancelled by {e.cancelledBy?.name} on {moment(e.cancelledAt!)}: {e.cancellationReason} {e.tickets.refunded} tickets refunded (simulated).</p>}
                {e.hiddenAt && <p className={note}>Hidden by {e.hiddenBy?.name} on {moment(e.hiddenAt)}: {e.hiddenReason}</p>}
                {e.accountRestrictedAt && <p className={note}>Hidden while the artist's account is deactivated. Restoring the event does not change this.</p>}
              </div>
            ) },
            { header: "Actions", cell: actions },
          ]} />
        )}
      </AdminList>
    </>
  );
}
