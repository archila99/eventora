import type { Role } from "../api";

export type Destination = { to: string; label: string; /** Active only on this exact address. */ end?: boolean };

const DISCOVER: Destination = { to: "/", label: "Discover", end: true };

/** What the header offers. It only hides what a person can't use; the server decides what they may do. */
export const MAIN: Record<Role | "VISITOR", Destination[]> = {
  VISITOR: [DISCOVER],
  USER: [DISCOVER, { to: "/reservations", label: "Reservations" }, { to: "/tickets", label: "My tickets" }],
  ARTIST: [DISCOVER, { to: "/artist", label: "Artist dashboard" }],
  ADMIN: [DISCOVER, { to: "/admin", label: "Administration" }],
};

export const ARTIST: Destination[] = [
  { to: "/artist", label: "Overview", end: true },
  { to: "/artist/events", label: "My events", end: true },
  { to: "/artist/events/new", label: "Create event" },
];

export const ADMIN: Destination[] = [
  { to: "/admin", label: "Overview", end: true },
  { to: "/admin/events", label: "Events" },
  { to: "/admin/reservations", label: "Reservations" },
  { to: "/admin/purchases", label: "Purchases" },
  { to: "/admin/users", label: "Users" },
  { to: "/admin/venues", label: "Venues" },
  { to: "/admin/time-slots", label: "Time slots" },
  { to: "/admin/audit", label: "Audit history" },
];
