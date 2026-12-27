import { useCallback } from "react";
import { admin, users } from "../../api";
import { AdminList, Choose, FilterBar, useAdminActions, useFilters } from "../../components/admin/AdminList";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DataTable, RecordId } from "../../components/ui/data-table";
import { PageHeader } from "../../components/ui/page-header";
import { usePager } from "../../hooks/usePager";
import { useTitle } from "../../hooks/useTitle";
import { moment } from "../../lib/dates";

const ROLES: Record<string, string> = { USER: "Customer", ARTIST: "Artist", ADMIN: "Administrator" };

export default function AdminUsers() {
  useTitle("Users · Administration");
  const { search, setSearch, filter: status, setFilter } = useFilters("status", ["active", "deactivated", "all"]);
  const list = usePager(useCallback((cursor, signal) => users.list({ status, search, cursor }, signal), [status, search]));
  const { ask, showHistory, windows } = useAdminActions(list.reload);
  return (
    <>
      <PageHeader title="Users">Find an account, look at its history, or deactivate and reactivate it.</PageHeader>
      {windows}
      <FilterBar search={search} onSearch={setSearch} label="Search accounts" placeholder="Name, email or account ID">
        <Choose id="account-status" label="Show accounts" value={status} onChange={setFilter} options={[["active", "Active"], ["deactivated", "Deactivated"], ["all", "All"]]} />
      </FilterBar>
      <AdminList list={list} noun="accounts" search={search}>
        {(items, busy) => (
          <DataTable label="Users" rows={items} busy={busy} columns={[
            { header: "Account", cell: (u) => <><p className="font-semibold">{u.name} </p><p className="text-muted-foreground">{u.email}</p><RecordId>{u.id}</RecordId></> },
            { header: "Role", cell: (u) => <Badge tone={u.role === "USER" ? "neutral" : "info"}>{ROLES[u.role] ?? u.role}</Badge> },
            { header: "Joined", cell: (u) => moment(u.createdAt) },
            { header: "Status", cell: (u) => (
              <div className="space-y-1">
                {u.anonymisedAt ? <><Badge tone="neutral">Erased</Badge><p className="text-xs text-muted-foreground">on {moment(u.anonymisedAt)}</p></>
                  : u.closureDueAt ? <><Badge tone="danger">Closing</Badge><p className="text-xs text-muted-foreground">erased on {moment(u.closureDueAt)}</p></>
                  : u.deactivatedAt ? <><Badge tone="danger">Deactivated</Badge><p className="text-xs text-muted-foreground">on {moment(u.deactivatedAt)}</p></> : <Badge tone="success">Active</Badge>}
                {!u.emailVerifiedAt && !u.anonymisedAt && <p className="text-xs text-muted-foreground">Email not verified</p>}
              </div>
            ) },
            { header: "Actions", cell: (u) => (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => showHistory({ title: `History of ${u.name}'s account`, entityType: "User", entityId: u.id })}>History</Button>
                {u.role !== "ADMIN" && !u.anonymisedAt && (u.deactivatedAt ? (
                  <Button size="sm" variant="secondary" onClick={() => ask({
                    title: `Reactivate ${u.name}'s account?`, confirmLabel: "Reactivate this account", reasonLabel: "Reason, kept in the audit log",
                    explanation: (u.closureDueAt ? "This account is being closed for good, perhaps at its owner's request. Reactivating it calls that off. " : "") + "The person can log in again. " + (u.role === "ARTIST" ? "Events that were hidden with the account become public again, except those hidden by a moderator." : "Released reservations do not come back."),
                  }, (reason) => admin.reactivateUser(u.id, reason), "Account reactivated")}>Reactivate</Button>
                ) : (
                  <Button size="sm" variant="dangerQuiet" onClick={() => ask({
                    title: `Deactivate ${u.name}'s account?`, danger: true, confirmLabel: "Deactivate this account", reasonLabel: "Reason, kept in the audit log",
                    explanation: "The person is logged out everywhere and can't log in. " + (u.role === "ARTIST" ? "Their upcoming events are hidden and booking pauses, but nothing is cancelled and sold tickets stay valid." : "Their unpaid reservations are released. Bought tickets are kept and not refunded."),
                  }, (reason) => admin.deactivateUser(u.id, reason), "User deactivated")}>Deactivate</Button>
                ))}
              </div>
            ) },
          ]} />
        )}
      </AdminList>
    </>
  );
}
