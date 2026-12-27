import { RequestError } from "./requestError.js";
import { Role } from "../types.js";

/**
 * Who may do what. These functions only look at the facts they are given: no HTTP, no database.
 * A service must call them inside its transaction, with facts read under its locks, because an
 * account or an event can change between a request's first check and its write.
 */
export type Actor = { id: string; role: Role; active: boolean; verified: boolean };
export type EventFacts = {
  artistId: string; status: string; startsAt: Date;
  /** Two independent reasons why the public can't see it: moderation, and a deactivated artist. */
  hiddenAt: Date | null; accountRestrictedAt: Date | null;
};
export type CommentFacts = { userId: string; withdrawnAt: Date | null; hiddenAt: Date | null };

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

const notFound: Refusal = { status: 404, message: "Event not found" };

export const isPublic = (event: Pick<EventFacts, "hiddenAt" | "accountRestrictedAt">) => !event.hiddenAt && !event.accountRestrictedAt;

/** To everyone but its artist and administrators, a hidden event looks like one that doesn't exist. */
export function canViewEvent(viewer: Actor | null, event: EventFacts): Refusal {
  if (isPublic(event)) return null;
  return viewer?.active && (viewer.role === Role.ADMIN || viewer.id === event.artistId) ? null : notFound;
}

export function canHideEvent(actor: Actor, event: EventFacts): Refusal {
  return needs(actor, Role.ADMIN) ?? (event.hiddenAt ? conflict("This event is already hidden") : null);
}

export function canRestoreEvent(actor: Actor, event: EventFacts): Refusal {
  return needs(actor, Role.ADMIN) ?? (event.hiddenAt ? null : conflict("This event is not hidden by an administrator"));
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
  canViewEvent(actor, event) ?? (event.artistId === actor.id ? null : { status: 403, message: "You can only change your own events" });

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
  if (!isPublic(event)) return conflict("This event is not available at the moment, so its tickets can't be bought");
  return event.startsAt > now ? null : conflict("Booking closed when this event started");
}

export function canReserveEvent(actor: Actor, event: EventFacts, now: Date): Refusal {
  return canBook(actor) ?? canViewEvent(actor, event) ?? isOpen(event, now);
}

/** Someone else's reservation looks exactly like one that doesn't exist. */
export function ownsReservation(actor: Actor, reservation: { userId: string } | undefined): Refusal {
  return canBook(actor) ?? (reservation?.userId === actor.id ? null : { status: 404, message: "Reservation not found or expired" });
}

export function canPurchaseReservation(actor: Actor, reservation: { userId: string } | undefined, event: EventFacts, now: Date): Refusal {
  return ownsReservation(actor, reservation) ?? isOpen(event, now);
}

export function canComment(actor: Actor, event: EventFacts): Refusal {
  return needs(actor, Role.USER, Role.ARTIST, Role.ADMIN) ?? canViewEvent(actor, event) ??
    (event.status === "APPROVED" && isPublic(event) ? null : conflict("Comments are closed for this event"));
}

export function canReply(actor: Actor, parent: CommentFacts): Refusal {
  if (parent.withdrawnAt || parent.hiddenAt) return conflict("This comment is no longer available, so you can't reply to it");
  return parent.userId === actor.id ? { status: 403, message: "You cannot reply to your own comment" } : null;
}

/** Only the author, also while the comment is hidden: withdrawing it does not undo moderation. */
export function canWithdrawComment(actor: Actor, comment: CommentFacts): Refusal {
  return needs(actor, Role.USER, Role.ARTIST, Role.ADMIN) ??
    (comment.userId === actor.id ? null : { status: 403, message: "You can only withdraw your own comments" }) ??
    (comment.withdrawnAt ? conflict("This comment was already withdrawn") : null);
}

export function canHideComment(actor: Actor, comment: CommentFacts): Refusal {
  return needs(actor, Role.ADMIN) ?? isWithdrawn(comment) ?? (comment.hiddenAt ? conflict("This comment is already hidden") : null);
}

export function canRestoreComment(actor: Actor, comment: CommentFacts & { textDeleted: boolean }): Refusal {
  return needs(actor, Role.ADMIN) ?? isWithdrawn(comment) ?? (comment.hiddenAt ? null : conflict("This comment is not hidden")) ??
    (comment.textDeleted ? conflict("The text of this comment was deleted, so it can't be shown again") : null);
}

const isWithdrawn = (comment: CommentFacts): Refusal => (comment.withdrawnAt ? conflict("Its author has withdrawn this comment") : null);

/** Administrator accounts can't be managed through the application, not even by themselves. */
export function canDeactivateAccount(actor: Actor, target: { role: string }): Refusal {
  return needs(actor, Role.ADMIN) ??
    (target.role === Role.ADMIN ? { status: 403, message: "Administrator accounts can't be changed here" } : null);
}

/** Also while a closure is pending, which ends with it. Not once the person's data was erased. */
export function canReactivateAccount(actor: Actor, target: { role: string; deletedAt: Date | null; anonymisedAt: Date | null }): Refusal {
  return canDeactivateAccount(actor, target) ?? (target.anonymisedAt ? conflict("This account was permanently closed") : null) ?? (target.deletedAt ? null : conflict("This account is already active"));
}
