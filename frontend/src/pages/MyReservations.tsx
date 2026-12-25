import { useEffect, useState } from "react";
import { reservations, tickets } from "../api";

type ReservationItem = Awaited<ReturnType<typeof reservations.my>>[number];

export default function MyReservations() {
  const [list, setList] = useState<ReservationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [purchasingId, setPurchasingId] = useState<string | null>(null);
  const [purchaseError, setPurchaseError] = useState("");
  const [confirming, setConfirming] = useState(false);

  const refresh = (signal?: AbortSignal) => {
    reservations
      .my(signal)
      .then(setList)
      .catch((err) => {
        if ((err as { name?: string })?.name !== "AbortError") setList([]);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    const ac = new AbortController();
    refresh(ac.signal);
    return () => ac.abort();
  }, []);

  const startPurchase = (reservationId: string) => {
    setPurchasingId(reservationId);
    setPurchaseError("");
  };

  const cancelPurchase = () => {
    setPurchasingId(null);
    setPurchaseError("");
  };

  const handleConfirmPurchase = async () => {
    if (!purchasingId) return;
    setConfirming(true);
    setPurchaseError("");
    try {
      await tickets.purchase(purchasingId);
      cancelPurchase();
      refresh();
    } catch (err: unknown) {
      setPurchaseError(err instanceof Error ? err.message : "Purchase failed");
    } finally {
      setConfirming(false);
    }
  };

  return (
    <>
      <div className="page-header">
        <h1>My reservations</h1>
        <p>
          Complete purchase before the reservation expires.
        </p>
      </div>
      {loading ? (
        <p className="text-muted-foreground">Loading…</p>
      ) : list.length === 0 ? (
        <p className="text-muted-foreground">No reservations.</p>
      ) : (
        <div className="grid">
          {list.map((r) => {
            const isActive = r.status === "ACTIVE";
            const expired = isActive && new Date(r.expiresAt) < new Date();
            const isPurchasing = purchasingId === r.id;
            return (
              <div key={r.id} className="card" style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "1rem" }}>
                  <div>
                    <h3 style={{ margin: "0 0 0.5rem 0" }}>{r.event.title || "Concert"}</h3>
                    <p style={{ margin: 0, color: "var(--muted)", fontSize: "0.875rem" }}>
                      {r.event.location.name} · {r.event.date} · {r.event.timeSlot.name}
                    </p>
                    <p style={{ margin: "0.35rem 0 0 0", fontSize: "0.875rem" }}>
                      {r.quantity} ticket(s){isActive && <> · Expires {new Date(r.expiresAt).toLocaleString()}</>}
                    </p>
                    <span className={"badge " + (isActive && !expired ? "badge-active" : "badge-expired")}>
                      {r.status}
                    </span>
                    {r.event.status === "CANCELLED" && (
                      <p className="mt-1.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                        The event was cancelled: {r.event.cancellationReason}
                        {r.status === "CONVERTED" && <span className="block">Your tickets show their refund under My tickets.</span>}
                      </p>
                    )}
                  </div>
                  {isActive && !expired && r.event.unavailable && (
                    <p className="text-sm text-muted-foreground">This event is not available at the moment, so it can't be bought.</p>
                  )}
                  {isActive && !expired && !r.event.unavailable && !isPurchasing && (
                    <button
                      className="btn btn-primary btn-sm"
                      onClick={() => startPurchase(r.id)}
                    >
                      Purchase now
                    </button>
                  )}
                  {isActive && expired && <span className="text-sm text-muted-foreground">Expired</span>}
                </div>
                {isPurchasing && (
                  <div className="card border-primary/30 bg-muted/30">
                    <h4 className="mb-3 text-base font-semibold">Confirm purchase</h4>
                    <div className="flex flex-wrap gap-2">
                      <button className="btn btn-primary btn-sm" onClick={handleConfirmPurchase} disabled={confirming}>
                        {confirming ? "Confirming…" : "Confirm purchase"}
                      </button>
                      <button type="button" className="btn btn-secondary btn-sm" onClick={cancelPurchase}>
                        Cancel
                      </button>
                    </div>
                    {purchaseError && <p className="mt-3 text-sm text-message-error">{purchaseError}</p>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
