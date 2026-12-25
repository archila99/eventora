import { RequestError } from "./requestError.js";
import { Role } from "../types.js";

/**
 * Who may do what. These functions only look at the facts they are given: no HTTP, no database.
 * A service must call them inside its transaction, with facts read under its locks, because an
 * account or an event can change between a request's first check and its write.
 */
export type Actor = { id: string; role: Role; active: boolean; verified: boolean };
export type EventFacts = { artistId: string; status: string; startsAt: Date };
export type CommentFacts = { userId: string };

/** Why something is refused, or null if it is allowed. */
export type Refusal = { status: 401 | 403 | 404 | 409; message: string } | null;

export function authorize(refusal: Refusal): void {
  if (refusal) throw new RequestError(refusal.status, refusal.message);
}

const wrongRole: Refusal = { status: 403, message: "Forbidden: insufficient role" };
const conflict = (message: string): Refusal => ({ status: 409, message });

/** Every other rule starts here: a deactivated account may do nothing. */
function needs(actor: Actor, ...roles: Role[]): Refusal {
  if (!actor.active) return { status: 401, message: "Please log in" };
  return roles.includes(actor.role) ? null : wrongRole;
}

export const canPublishEvent = (actor: Actor) => needs(actor, Role.ARTIST);
export const canManageVenues = (actor: Actor) => needs(actor, Role.ADMIN);
export const canRefundTicket = (actor: Actor) => needs(actor, Role.ADMIN);

/** Cancellation is final, and a show that has begun can't be changed any more. */
function isUpcoming(event: EventFacts, now: Date): Refusal {
  if (event.status !== "APPROVED") return conflict("Event already cancelled");
  return event.startsAt > now ? null : conflict("This event has already started");
}

const ownsEvent = (actor: Actor, event: EventFacts): Refusal =>
  event.artistId === actor.id ? null : { status: 403, message: "You can only change your own events" };

/** Artists may correct the text and image. Date, venue and time can't change once tickets may be sold. */
export function canEditEvent(actor: Actor, event: EventFacts, now: Date): Refusal {
  return needs(actor, Role.ARTIST) ?? ownsEvent(actor, event) ?? isUpcoming(event, now);
}

export function canChangeCapacity(actor: Actor, event: EventFacts): Refusal {
  return needs(actor, Role.ADMIN) ?? (event.status === "APPROVED" ? null : conflict("Event already cancelled"));
}

export function canCancelEvent(actor: Actor, event: EventFacts, now: Date): Refusal {
  return needs(actor, Role.ARTIST, Role.ADMIN) ?? (actor.role === Role.ADMIN ? null : ownsEvent(actor, event)) ?? isUpcoming(event, now);
}

function canBook(actor: Actor): Refusal {
  if (needs(actor, Role.USER)?.status === 403) {
    return { status: 403, message: "Only user accounts can reserve tickets. Artists and admins can view events only." };
  }
  return needs(actor, Role.USER) ?? (actor.verified ? null : { status: 403, message: "Email verification required" });
}

/** Booking ends at the start of the event, also for tickets that were reserved before it. */
function isOpen(event: EventFacts, now: Date): Refusal {
  if (event.status !== "APPROVED") return conflict("This event was cancelled");
  return event.startsAt > now ? null : conflict("Booking closed when this event started");
}

export function canReserveEvent(actor: Actor, event: EventFacts, now: Date): Refusal {
  return canBook(actor) ?? isOpen(event, now);
}

/** Someone else's reservation looks exactly like one that doesn't exist. */
export function canPurchaseReservation(actor: Actor, reservation: { userId: string } | undefined, event: EventFacts, now: Date): Refusal {
  const refused = canBook(actor);
  if (refused) return refused;
  if (reservation?.userId !== actor.id) return { status: 404, message: "Reservation not found or expired" };
  return isOpen(event, now);
}

export function canComment(actor: Actor, event: EventFacts): Refusal {
  return needs(actor, Role.USER, Role.ARTIST, Role.ADMIN) ??
    (event.status === "APPROVED" ? null : conflict("Comments are only allowed on approved events"));
}

export function canDeleteComment(actor: Actor, comment: CommentFacts): Refusal {
  const refused = needs(actor, Role.USER, Role.ARTIST, Role.ADMIN);
  if (refused) return refused;
  if (comment.userId === actor.id || actor.role === Role.ADMIN) return null;
  return { status: 403, message: "You can only delete your own comments" };
}

/** Administrator accounts can't be managed through the application, not even by themselves. */
export function canManageAccount(actor: Actor, target: { role: string }): Refusal {
  return needs(actor, Role.ADMIN) ??
    (target.role === Role.ADMIN ? { status: 403, message: "Administrator accounts can't be changed here" } : null);
}
