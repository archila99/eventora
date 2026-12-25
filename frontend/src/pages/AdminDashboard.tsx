import { useEffect, useRef, useState } from "react";
import {
  admin,
  locations,
  timeSlots,
  users,
} from "../api";
import type { Account, AdminEvent, AdminPurchase, AdminReservation, AuditEntry, Page } from "../api";
import { AuditList, HistoryDialog } from "../components/AuditList";
import { Pager } from "../components/Pager";
import { SearchBox } from "../components/SearchBox";
import { EventStatus } from "../components/events/EventStatus";
import { ReasonDialog, type ReasonRequest } from "../components/ui/dialog";
import { hasStarted } from "../lib/dates";

type Tab = "events" | "locations" | "slots" | "reservations" | "purchases" | "audit" | "users";

/** The lists that can be searched, and by what. */
const SEARCHES: Partial<Record<Tab, { label: string; placeholder: string }>> = {
  events: { label: "Search events", placeholder: "Title, artist, venue or event ID" },
  reservations: { label: "Search reservations", placeholder: "Customer, email, event or reservation ID" },
  purchases: { label: "Search purchases", placeholder: "Customer, email, event, ticket or reservation ID" },
  users: { label: "Search accounts", placeholder: "Name, email or account ID" },
};
const Id = ({ children }: { children: string }) => <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">ID {children}</span>;

export default function AdminDashboard() {
  const [tab, setTab] = useState<Tab>("events");
  const [eventList, setEventList] = useState<AdminEvent[]>([]);
  const [locList, setLocList] = useState<Awaited<ReturnType<typeof locations.all>>>([]);
  const [slotList, setSlotList] = useState<Awaited<ReturnType<typeof timeSlots.all>>>([]);
  const [resList, setResList] = useState<AdminReservation[]>([]);
  const [purchaseList, setPurchaseList] = useState<AdminPurchase[]>([]);
  const [auditList, setAuditList] = useState<AuditEntry[]>([]);
  const [userList, setUserList] = useState<Account[]>([]);
  const [accountStatus, setAccountStatus] = useState<"active" | "deactivated" | "all">("active");
  const [when, setWhen] = useState<"upcoming" | "past" | "all">("upcoming");
  const [searches, setSearches] = useState<Partial<Record<Tab, string>>>({});
  const search = searches[tab] ?? "";
  const nothing = (records: string) => <p className="text-muted-foreground">{search ? `No ${records} match “${search}”.` : `No ${records}.`}</p>;
  /** Where each page after the first begins, so that Previous can go back. The last one is shown. */
  const [places, setPlaces] = useState<string[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [showLocForm, setShowLocForm] = useState(false);
  const [showSlotForm, setShowSlotForm] = useState(false);
  const [locForm, setLocForm] = useState({ name: "", maxCapacity: 100 });
  const [slotForm, setSlotForm] = useState({ name: "", startTime: "13:00", endTime: "17:00" });
  const [capacityOverride, setCapacityOverride] = useState<{ id: string; value: string } | null>(null);

  const request = useRef<AbortController>();
  const load = () => {
    request.current?.abort();
    const { signal } = (request.current = new AbortController());
    const cursor = places[places.length - 1] as string | undefined;
    const show = <T,>(setList: (items: T[]) => void) => ({ items, nextCursor }: Page<T>) => {
      if (signal.aborted) return;
      // A change can empty the last page. The one before it is then the last.
      if (!items.length && places.length) return setPlaces(places.slice(0, -1));
      setList(items);
      setNext(nextCursor);
    };
    const loaders: Record<Tab, () => Promise<unknown>> = {
      events: () => admin.events({ when, search, cursor }, signal).then(show(setEventList)),
      locations: () => locations.all().then(setLocList),
      slots: () => timeSlots.all().then(setSlotList),
      reservations: () => admin.reservations({ search, cursor }, signal).then(show(setResList)),
      purchases: () => admin.purchases({ search, cursor }, signal).then(show(setPurchaseList)),
      audit: () => admin.audit({ cursor }, signal).then(show(setAuditList)),
      users: () => users.list({ status: accountStatus, search, cursor }, signal).then(show(setUserList)),
    };
    setLoading(true);
    setLoadError("");
    loaders[tab]()
      .catch(() => { if (!signal.aborted) setLoadError("This list could not be loaded. Please try again."); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
  };

  // A change can finish after the person has moved on, so it reloads the page that is shown by then.
  const latestLoad = useRef(load);
  latestLoad.current = load;

  useEffect(() => {
    load();
    return () => request.current?.abort();
  }, [tab, accountStatus, when, search, places]);

  /** Shows another list, or the same one with another filter, from its first page. */
  const startList = (change: () => void) => { change(); setPlaces([]); setNext(null); };
  // After turning a page, reading and tabbing continue at the top of the list.
  const top = useRef<HTMLParagraphElement>(null);
  const turned = useRef(false);
  const turn = (to: string[]) => { turned.current = true; setPlaces(to); };
  useEffect(() => {
    if (loading || !turned.current) return;
    turned.current = false;
    top.current?.focus();
  }, [loading]);

  const messageTimer = useRef<ReturnType<typeof setTimeout>>();
  const notify = (type: "ok" | "error", text: string) => {
    setMessage({ type, text });
    clearTimeout(messageTimer.current);
    messageTimer.current = setTimeout(() => setMessage(null), type === "ok" ? 4000 : 10000);
  };

  /** Runs a change, then reloads the list and says how it went. */
  const run = async (work: () => Promise<unknown>, done: string) => {
    try {
      await work();
      notify("ok", done);
      latestLoad.current();
      return true;
    } catch (err) {
      notify("error", err instanceof Error ? err.message : "Something went wrong");
      return false;
    }
  };
  const [history, setHistory] = useState<{ title: string; entityType: string; entityId: string } | null>(null);
  const [asking, setAsking] = useState<ReasonRequest | null>(null);
  /** As above, after asking for a reason. Its errors appear in the window. */
  const ask = (request: Omit<ReasonRequest, "onConfirm">, work: (reason: string) => Promise<unknown>, done: string) =>
    setAsking({ ...request, onConfirm: async (reason) => { await work(reason); notify("ok", done); latestLoad.current(); } });

  const tabs: { id: Tab; label: string }[] = [
    { id: "events", label: "Events" },
    { id: "locations", label: "Locations" },
    { id: "slots", label: "Time slots" },
    { id: "reservations", label: "Reservations" },
    { id: "purchases", label: "Purchases" },
    { id: "audit", label: "Audit" },
    { id: "users", label: "Users" },
  ];

  return (
    <>
      <div className="page-header">
        <h1>Admin dashboard</h1>
        <p>Manage locations, time slots, events, and view all reservations and purchases</p>
      </div>
      {message && (
        <p role={message.type === "error" ? "alert" : "status"} className={"mb-4 " + (message.type === "error" ? "text-message-error" : "text-message-success")}>
          {message.text}
        </p>
      )}
      {history && <HistoryDialog {...history} onClose={() => setHistory(null)} />}
      {asking && <ReasonDialog {...asking} onClose={() => setAsking(null)} />}
      <div className="mb-6 flex flex-wrap gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            className={"btn " + (tab === t.id ? "btn-primary" : "btn-secondary") + " btn-sm"}
            aria-pressed={tab === t.id}
            onClick={() => startList(() => setTab(t.id))}
          >
            {t.label}
          </button>
        ))}
      </div>

      {SEARCHES[tab] && (
        <div className="mb-4 max-w-xl">
          <SearchBox key={tab} id="admin-search" {...SEARCHES[tab]} value={search} onSearch={(text) => startList(() => setSearches((all) => ({ ...all, [tab]: text })))} />
        </div>
      )}
      {loadError && (
        <p role="alert" className="mb-4 text-sm text-message-error">{loadError} <button type="button" className="btn btn-secondary btn-sm" onClick={() => load()}>Retry</button></p>
      )}
      <p ref={top} role="status" tabIndex={-1} className="mb-3 text-sm text-muted-foreground empty:hidden">{places.length > 0 && !loading && `Page ${places.length + 1}`}</p>
      {tab === "events" && (
        <>
          <div className="form-group mb-4 max-w-[220px]">
            <label htmlFor="event-time">Show events</label>
            <select id="event-time" value={when} onChange={(e) => startList(() => setWhen(e.target.value as typeof when))}>
              <option value="upcoming">Upcoming</option>
              <option value="past">Past</option>
              <option value="all">All</option>
            </select>
          </div>
          {loading ? (
            <p className="text-muted-foreground">Loading…</p>
          ) : eventList.length === 0 ? (
            nothing("events")
          ) : (
            <div className="grid">
              {eventList.map((e) => (
                <div key={e.id} className="card" style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                  <div>
                    <h4 style={{ margin: "0 0 0.5rem 0" }}>{e.title || "Concert"}</h4>
                    <p style={{ margin: 0, color: "var(--muted)", fontSize: "0.875rem" }}>
                      {e.artist.name}[artist] · {e.location.name} · {e.date} · {e.timeSlot.name}
                    </p>
                    <p style={{ margin: "0.35rem 0 0 0", fontSize: "0.875rem" }}>
                      Capacity: {e.taken ?? 0}/{e.capacity}
                    </p>
                    <Id>{e.id}</Id>
                    <EventStatus event={e} />
                    {e.status === "CANCELLED" && (
                      <p className="mt-1.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                        Cancelled by {e.cancelledBy?.name} on {new Date(e.cancelledAt!).toLocaleString()}: {e.cancellationReason}
                        <span className="block">{e.tickets.refunded} tickets refunded (simulated).</span>
                      </p>
                    )}
                    {e.hiddenAt && (
                      <p className="mt-1.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                        Hidden by {e.hiddenBy?.name} on {new Date(e.hiddenAt).toLocaleString()}: {e.hiddenReason}
                      </p>
                    )}
                    {e.accountRestrictedAt && (
                      <p className="mt-1.5 text-sm text-muted-foreground">Hidden while the artist's account is deactivated. Restoring the event does not change this.</p>
                    )}
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                    {e.hiddenAt ? (
                      <button className="btn btn-secondary btn-sm" onClick={() => ask({
                        title: `Restore “${e.title || "Concert"}”?`, confirmLabel: "Restore this event", reasonLabel: "Reason, kept in the audit log",
                        explanation: e.status === "CANCELLED" ? "The public will see its page again. It stays cancelled." : "The public will see it again. Booking continues if it has not started yet.",
                      }, (reason) => admin.restoreEvent(e.id, reason), "Event restored")}>Restore</button>
                    ) : (
                      <button className="btn btn-secondary btn-sm" onClick={() => ask({
                        title: `Hide “${e.title || "Concert"}”?`, danger: true, confirmLabel: "Hide this event", reasonLabel: "Reason, shown to the artist",
                        explanation: "Only you and the artist will see it, and booking pauses. Sold tickets stay valid. You can restore it at any time.",
                      }, (reason) => admin.hideEvent(e.id, reason), "Event hidden")}>Hide</button>
                    )}
                    <button className="btn btn-secondary btn-sm" onClick={() => setHistory({ title: `History of “${e.title || "Concert"}”`, entityType: "Event", entityId: e.id })}>History</button>
                    {e.status === "APPROVED" && !hasStarted(e) && (
                      <button className="btn btn-danger btn-sm" onClick={() => ask({
                        title: `Cancel “${e.title || "Concert"}”?`, danger: true, confirmLabel: "Cancel this event", reasonLabel: "Reason, shown to the artist and ticket holders",
                        explanation: `This can't be undone. ${e.tickets.sold} sold and ${e.tickets.reserved} reserved tickets will stop being valid. Sold tickets are marked as refunded; this is a simulation and no money moves.`,
                      }, (reason) => admin.cancelEvent(e.id, reason), "Event cancelled")}>
                        Cancel event
                      </button>
                    )}
                    {e.status === "APPROVED" && (
                      <>
                        {capacityOverride?.id === e.id ? (
                          <>
                            <input
                              type="number"
                              min={e.taken ?? 0}
                              max={e.location.maxCapacity}
                              value={capacityOverride.value}
                              aria-label="New capacity"
                              onChange={(ev) => setCapacityOverride((c) => (c ? { ...c, value: ev.target.value } : null))}
                              style={{ width: 80, padding: "0.4rem" }}
                            />
                            <button className="btn btn-primary btn-sm" onClick={async () => {
                              if (await run(() => admin.overrideCapacity(e.id, Number(capacityOverride.value)), "Capacity updated")) setCapacityOverride(null);
                            }}>
                              Set
                            </button>
                            <button className="btn btn-secondary btn-sm" onClick={() => setCapacityOverride(null)}>Cancel</button>
                          </>
                        ) : (
                          <button className="btn btn-secondary btn-sm" onClick={() => setCapacityOverride({ id: e.id, value: String(e.capacity) })}>
                            Override capacity
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {tab === "locations" && (
        <>
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-lg font-semibold">Locations</h2>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setShowLocForm(!showLocForm)}
            >
              {showLocForm ? "Cancel" : "Add location"}
            </button>
          </div>
          {showLocForm && (
            <form
              className="card mb-6 max-w-md"
              onSubmit={async (ev) => {
                ev.preventDefault();
                if (!(await run(() => locations.create(locForm), "Location created"))) return;
                setLocForm({ name: "", maxCapacity: 100 });
                setShowLocForm(false);
              }}
            >
              <div className="form-group mb-4">
                <label>Name</label>
                <input
                  value={locForm.name}
                  maxLength={100}
                  onChange={(e) => setLocForm((f) => ({ ...f, name: e.target.value }))}
                  required
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <div className="form-group mb-4">
                <label>Max capacity</label>
                <input
                  type="number"
                  min={1}
                  value={locForm.maxCapacity}
                  onChange={(e) => setLocForm((f) => ({ ...f, maxCapacity: Number(e.target.value) }))}
                  required
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <button type="submit" className="btn btn-primary">
                Create location
              </button>
            </form>
          )}
          {loading ? (
            <p className="text-muted-foreground">Loading…</p>
          ) : (
            <div className="grid">
              {locList.map((l) => (
                <div key={l.id} className="card flex items-center justify-between">
                  <span>{l.name} — max {l.maxCapacity} {!l.isActive && "(inactive)"}</span>
                  {l.isActive && (
                    <button className="btn btn-danger btn-sm" onClick={() => run(() => locations.deactivate(l.id), "Deactivated")}>Deactivate</button>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {tab === "slots" && (
        <>
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <h2 className="text-lg font-semibold">Time slots</h2>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setShowSlotForm(!showSlotForm)}
            >
              {showSlotForm ? "Cancel" : "Add time slot"}
            </button>
          </div>
          {showSlotForm && (
            <form
              className="card mb-6 max-w-md"
              onSubmit={async (ev) => {
                ev.preventDefault();
                if (!(await run(() => timeSlots.create(slotForm), "Time slot created"))) return;
                setSlotForm({ name: "", startTime: "13:00", endTime: "17:00" });
                setShowSlotForm(false);
              }}
            >
              <div className="form-group mb-4">
                <label>Name</label>
                <input
                  value={slotForm.name}
                  maxLength={100}
                  onChange={(e) => setSlotForm((f) => ({ ...f, name: e.target.value }))}
                  required
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <div className="form-group mb-4">
                <label>Start time (HH:MM)</label>
                <input
                  value={slotForm.startTime}
                  onChange={(e) => setSlotForm((f) => ({ ...f, startTime: e.target.value }))}
                  required
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <div className="form-group mb-4">
                <label>End time (HH:MM)</label>
                <input
                  value={slotForm.endTime}
                  onChange={(e) => setSlotForm((f) => ({ ...f, endTime: e.target.value }))}
                  required
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <button type="submit" className="btn btn-primary">
                Create time slot
              </button>
            </form>
          )}
          {loading ? (
            <p className="text-muted-foreground">Loading…</p>
          ) : (
            <div className="grid">
              {slotList.map((s) => (
                <div key={s.id} className="card flex items-center justify-between">
                  <span>{s.name} — {s.startTime}–{s.endTime} {!s.isActive && "(inactive)"}</span>
                  {s.isActive && (
                    <button className="btn btn-danger btn-sm" onClick={() => run(() => timeSlots.deactivate(s.id), "Deactivated")}>Deactivate</button>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {tab === "reservations" && (
        loading ? <p className="text-muted-foreground">Loading…</p> : (
          resList.length === 0 ? nothing("reservations") : (
            <div className="grid">
              {resList.map((r) => (
                <div key={r.id} className="card flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                    <p><strong>{r.event.title || "Concert"}</strong> · {r.event.location.name} · {r.event.date}</p>
                    <p className="text-sm">{r.user.name} ({r.user.email}) · {r.quantity} {r.quantity === 1 ? "ticket" : "tickets"}</p>
                    <p className="text-sm text-muted-foreground">Reserved {new Date(r.createdAt).toLocaleString()} · {r.status === "ACTIVE" ? "Expires" : "Was held until"} {new Date(r.expiresAt).toLocaleString()}</p>
                    <Id>{r.id}</Id>
                  </div>
                  <span className={"badge " + (r.status === "ACTIVE" ? "badge-active" : "badge-expired")}>{r.status}</span>
                </div>
              ))}
            </div>
          )
        )
      )}

      {tab === "purchases" && (
        loading ? <p className="text-muted-foreground">Loading…</p> : (
          purchaseList.length === 0 ? (
            nothing("purchases")
          ) : (
            <div className="grid">
              {purchaseList.map((t) => (
                <div key={t.id} className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <strong>{t.event.title || "Concert"}</strong> · {t.event.date} — {t.user?.name} ({t.user?.email})
                    <Id>{t.id}</Id>
                  </div>
                  {t.status === "SOLD" && (
                    <button className="btn btn-danger btn-sm" onClick={() => run(() => admin.refundTicket(t.id), "Ticket refunded")}>
                      Refund
                    </button>
                  )}
                  {t.status !== "SOLD" && <span className="badge badge-cancel">{t.status}</span>}
                </div>
              ))}
            </div>
          )
        )
      )}

      {tab === "audit" && (
        loading ? <p className="text-muted-foreground">Loading…</p> : (
          <div className="card">
            <AuditList entries={auditList} />
          </div>
        )
      )}

      {tab === "users" && (
        <>
          <div className="form-group mb-4 max-w-[220px]">
            <label htmlFor="account-status">Show accounts</label>
            <select id="account-status" value={accountStatus} onChange={(e) => startList(() => setAccountStatus(e.target.value as typeof accountStatus))}>
              <option value="active">Active</option>
              <option value="deactivated">Deactivated</option>
              <option value="all">All</option>
            </select>
          </div>
          {loading ? <p className="text-muted-foreground">Loading…</p> : userList.length === 0 ? nothing("accounts") : (
            <div className="grid">
              {userList.map((u) => (
                <div key={u.id} className="card flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                    <p>{u.name} [{u.role.toLowerCase()}] — {u.email}</p>
                    <p className="text-sm text-muted-foreground">Joined {new Date(u.createdAt).toLocaleDateString()}{!u.emailVerifiedAt && " · Email not verified"}</p>
                    <Id>{u.id}</Id>
                    {u.deactivatedAt && <p className="text-sm"><span className="badge badge-cancel">Deactivated</span> on {new Date(u.deactivatedAt).toLocaleString()}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button className="btn btn-secondary btn-sm" onClick={() => setHistory({ title: `History of ${u.name}'s account`, entityType: "User", entityId: u.id })}>History</button>
                    {u.role !== "ADMIN" && (u.deactivatedAt ? (
                      <button className="btn btn-secondary btn-sm" onClick={() => ask({
                        title: `Reactivate ${u.name}'s account?`, confirmLabel: "Reactivate this account", reasonLabel: "Reason, kept in the audit log",
                        explanation: "The person can log in again. " + (u.role === "ARTIST" ? "Events that were hidden with the account become public again, except those hidden by a moderator." : "Released reservations do not come back."),
                      }, (reason) => admin.reactivateUser(u.id, reason), "Account reactivated")}>Reactivate</button>
                    ) : (
                      <button className="btn btn-danger btn-sm" onClick={() => ask({
                        title: `Deactivate ${u.name}'s account?`, danger: true, confirmLabel: "Deactivate this account", reasonLabel: "Reason, kept in the audit log",
                        explanation: "The person is logged out everywhere and can't log in. " + (u.role === "ARTIST" ? "Their upcoming events are hidden and booking pauses, but nothing is cancelled and sold tickets stay valid." : "Their unpaid reservations are released. Bought tickets are kept and not refunded."),
                      }, (reason) => admin.deactivateUser(u.id, reason), "User deactivated")}>Deactivate</button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      <Pager page={places.length + 1} hasNext={next !== null} busy={loading} onPrevious={() => turn(places.slice(0, -1))} onNext={() => { if (next) turn([...places, next]); }} />
    </>
  );
}
