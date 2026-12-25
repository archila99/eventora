export type TicketCounts = { reserved: number; sold: number; refunded: number };
type Group = { eventId: string; status: string; _count: number };

const FIELDS = new Map<string, keyof TicketCounts>([["RESERVED", "reserved"], ["SOLD", "sold"], ["REFUNDED", "refunded"]]);

/** The ticket states that a list of events shows. Expired and cancelled holds are not worth counting. */
export const COUNTED = [...FIELDS.keys()];

/**
 * Ticket totals per event, from rows grouped by event and status. Each row is read once, and each lookup takes
 * the same time however many events there are. An event without tickets has no rows, so it counts zero.
 */
export function ticketCounts(groups: Group[]): (eventId: string) => TicketCounts {
  const byEvent = new Map<string, TicketCounts>();
  for (const { eventId, status, _count } of groups) {
    const field = FIELDS.get(status);
    if (!field) continue;
    let counts = byEvent.get(eventId);
    if (!counts) byEvent.set(eventId, (counts = { reserved: 0, sold: 0, refunded: 0 }));
    counts[field] += _count;
  }
  return (eventId) => byEvent.get(eventId) ?? { reserved: 0, sold: 0, refunded: 0 };
}
