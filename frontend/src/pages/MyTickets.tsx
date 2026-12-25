import { useCallback } from "react";
import { tickets } from "../api";
import { LoadMore } from "../components/LoadMore";
import { usePages } from "../lib/usePages";

export default function MyTickets() {
  const list = usePages(useCallback((cursor, signal) => tickets.my(cursor, signal), []));

  return (
    <>
      <div className="page-header">
        <h1>My tickets</h1>
        <p>Every ticket you bought, including refunded ones. Purchases and refunds are simulated: no money moves.</p>
      </div>
      {!list.items && list.error ? (
        <p role="alert" className="text-sm text-message-error">Your tickets could not be loaded. <button type="button" className="btn btn-secondary btn-sm" onClick={list.reload}>Retry</button></p>
      ) : !list.items ? (
        <p className="text-muted-foreground">Loading…</p>
      ) : list.items.length === 0 ? (
        <p className="text-muted-foreground">No purchased tickets yet.</p>
      ) : (
        <div className="grid">
          {list.items.map((t) => (
            <div key={t.id} className="card">
              <h3 className="mb-2 font-semibold">{t.event.title || "Concert"}</h3>
              <p className="text-sm text-muted-foreground">
                {t.event.location.name} · {t.event.date} · {t.event.timeSlot.name} ({t.event.timeSlot.startTime}–{t.event.timeSlot.endTime})
              </p>
              <p className="mt-1.5 text-sm">
                Purchased {t.purchasedAt ? new Date(t.purchasedAt).toLocaleString() : "—"}
              </p>
              {t.status === "SOLD" ? (
                <>
                  <span className="badge badge-sold">SOLD</span>
                  {t.event.unavailable && <p className="mt-1.5 text-sm text-muted-foreground">This event's page is not available at the moment. Your ticket is still valid.</p>}
                </>
              ) : (
                <>
                  <span className="badge badge-cancel">REFUNDED</span>
                  <p className="mt-1.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    {t.refundReason === "EVENT_CANCELLED" ? `The event was cancelled: ${t.event.cancellationReason}` : "An administrator refunded this ticket."}
                    <span className="block">This ticket is no longer valid. The refund is simulated; no money moved.</span>
                  </p>
                </>
              )}
            </div>
          ))}
          <LoadMore {...list} label="tickets" />
        </div>
      )}
    </>
  );
}
