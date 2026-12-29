/** Backend origin only (no path). Strips trailing slashes and accidental `/api` suffix. */
function normalizeBackendBase(raw: string): string {
  let s = raw.trim();
  if (!s) return "";
  s = s.replace(/\/+$/, "");
  if (s.endsWith("/api")) s = s.slice(0, -4).replace(/\/+$/, "");
  return s;
}

const BASE_URL = normalizeBackendBase(import.meta.env.VITE_API_URL || "");
if (import.meta.env.PROD && !BASE_URL) {
  throw new Error("VITE_API_URL is required in production (must point to the backend base URL).");
}
const API = BASE_URL + "/api";

if (import.meta.env.DEV) {
  console.info("[api] Backend base:", BASE_URL || "(Vite proxy → same-origin /api)");
}

/** Carries the status so that callers can tell "not signed in" from an outage. `data` is the rest of the reply. */
export class ApiError extends Error {
  constructor(public status: number, message: string, public data: Record<string, unknown> = {}) { super(message); }
}

/** The change may have been saved although its reply got lost. Look at the current state before saying that it failed. */
export const outcomeUnknown = (error: unknown) => !(error instanceof ApiError) || error.status >= 500;

export type Role = "ADMIN" | "ARTIST" | "USER";

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  emailVerifiedAt?: string | null;
  createdAt?: string;
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  // The session is an HttpOnly cookie: scripts can't read it, and the browser sends it by itself.
  const res = await fetch(API + path, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
    credentials: "include",
  });
  const data = await res.json().catch(() => ({}));

  if (res.status === 401 && !path.startsWith("/auth/")) window.dispatchEvent(new Event("auth-unauthorized"));
  if (res.status === 403 && data?.code === "VERIFICATION_REQUIRED") {
    window.dispatchEvent(new CustomEvent("verification-required"));
  }
  if (!res.ok) {
    const err = data.error ?? data.message ?? res.statusText;
    const message = typeof err === "string" ? err : Array.isArray(err) ? err[0] : JSON.stringify(err);
    if (path !== "/auth/me") console.error(`API ${res.status} ${path}`, message, data);
    throw new ApiError(res.status, message || "Request failed", data);
  }
  return data as T;
}

export interface UserSession {
  id: string;
  device: string;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}

/** Part of a list. `nextCursor` asks for the next part, and is null when there is none. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** "?a=1&b=2" from the values that are set. */
const query = (params: Record<string, string | null | undefined>) => {
  const q = new URLSearchParams(Object.entries(params).filter((entry): entry is [string, string] => !!entry[1])).toString();
  return q && "?" + q;
};

/** An administrator's search can be a name or an email address. In a header it stays out of the web server's log, unlike in the address. */
const privateSearch = (search?: string, signal?: AbortSignal): RequestInit => ({ signal, headers: search ? { "X-Search": encodeURIComponent(search) } : {} });

/** A sign-up waiting for its emailed code. */
export interface PendingSignup {
  email: string;
  expiresInSeconds: number;
  resendInSeconds: number;
  canResend: boolean;
}

/** Public settings of the server that is running. `turnstileSiteKey` is null where there is no bot check, as in development. */
export const siteConfig = (signal?: AbortSignal) => api<{ turnstileSiteKey: string | null; privacyContact: string | null }>("/config", { signal });

export const auth = {
  register: (body: { email: string; password: string; name: string; role: Role; isAdult: boolean; acceptsTerms: boolean; botToken?: string }) =>
    api<{ emailSent: boolean; pending: PendingSignup | null }>("/auth/register", { method: "POST", body: JSON.stringify(body) }),
  pendingSignup: () => api<{ pending: PendingSignup | null }>("/auth/register"),
  resendCode: () => api<{ emailSent: boolean; pending: PendingSignup | null }>("/auth/register/resend", { method: "POST" }),
  verifySignup: (code: string) => api<{ ok: boolean }>("/auth/register/verify", { method: "POST", body: JSON.stringify({ code }) }),
  login: (email: string, password: string) =>
    api<{ user: User }>("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  me: (signal?: AbortSignal) => api<User>("/auth/me", signal ? { signal } : {}),
  forgotPassword: (email: string, botToken?: string) => api<{ ok: boolean }>("/auth/password/forgot", { method: "POST", body: JSON.stringify({ email, botToken }) }),
  resetPassword: (token: string, password: string) =>
    api<{ ok: boolean }>("/auth/password/reset", { method: "POST", body: JSON.stringify({ token, password }) }),
  changePassword: (currentPassword: string, newPassword: string) =>
    api<{ ok: boolean }>("/auth/password/change", { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) }),
  sessions: (signal?: AbortSignal) => api<UserSession[]>("/auth/sessions", { signal }),
  endSession: (id: string) => api<{ ok: boolean }>("/auth/sessions/" + id, { method: "DELETE" }),
  logoutEverywhere: () => api<{ ok: boolean }>("/auth/logout-everywhere", { method: "POST" }),
  logout: () => api<{ ok: boolean }>("/auth/logout", { method: "POST" }),
};

export const locations = {
  list: (signal?: AbortSignal) =>
    api<Array<{ id: string; name: string; maxCapacity: number }>>("/locations", signal ? { signal } : {}),
  all: () => api<Array<{ id: string; name: string; maxCapacity: number; isActive: boolean }>>("/locations/all"),
  get: (id: string) => api<{ id: string; name: string; maxCapacity: number }>("/locations/" + id),
  create: (body: { name: string; maxCapacity: number }) =>
    api<{ id: string; name: string; maxCapacity: number }>("/locations", { method: "POST", body: JSON.stringify(body) }),
  update: (id: string, body: { name?: string; maxCapacity?: number; isActive?: boolean }) =>
    api("/locations/" + id, { method: "PATCH", body: JSON.stringify(body) }),
  deactivate: (id: string) => api("/locations/" + id, { method: "DELETE" }),
};

/** A time slot for a new event, and why it can't be used, if so. */
export interface OfferedSlot {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  available: boolean;
  reason: string | null;
}

export const timeSlots = {
  available: (locationId: string, date: string, signal?: AbortSignal) =>
    api<OfferedSlot[]>("/time-slots/available" + query({ locationId, date }), signal ? { signal } : {}),
  list: (signal?: AbortSignal) =>
    api<Array<{ id: string; name: string; startTime: string; endTime: string }>>("/time-slots", signal ? { signal } : {}),
  all: () =>
    api<Array<{ id: string; name: string; startTime: string; endTime: string; isActive: boolean }>>("/time-slots/all"),
  get: (id: string) => api<{ id: string; name: string; startTime: string; endTime: string }>("/time-slots/" + id),
  create: (body: { name: string; startTime: string; endTime: string }) =>
    api("/time-slots", { method: "POST", body: JSON.stringify(body) }),
  update: (id: string, body: { name?: string; startTime?: string; endTime?: string; isActive?: boolean }) =>
    api("/time-slots/" + id, { method: "PATCH", body: JSON.stringify(body) }),
  deactivate: (id: string) => api("/time-slots/" + id, { method: "DELETE" }),
};

export interface EventItem {
  id: string;
  date: string;
  capacity: number;
  taken?: number;
  available?: number;
  status: string;
  title?: string | null;
  description?: string | null;
  imageUrl?: string | null;
  /** The email is included only in administrator responses. */
  artist: { id: string; name: string; email?: string };
  location: { id: string; name: string; maxCapacity: number };
  timeSlot: { id: string; name: string; startTime: string; endTime: string };
  startsAt: string;
  endsAt: string;
  /** Whether tickets can be reserved and bought right now, apart from how many are left. */
  bookingOpen: boolean;
  /** False only for its artist and administrators; to everyone else a hidden event doesn't exist. */
  isPublic: boolean;
  hiddenReason?: string | null;
  cancelledAt: string | null;
}

/** An event as its artist sees it. */
export interface OwnEvent extends EventItem {
  available: number;
  tickets: { reserved: number; sold: number; refunded: number };
  cancellationReason: string | null;
  cancelledByAdmin: boolean;
  hiddenAt: string | null;
}

export interface AdminEvent extends EventItem {
  taken: number;
  tickets: { reserved: number; sold: number; refunded: number };
  cancellationReason: string | null;
  cancelledBy: { id: string; name: string } | null;
  hiddenAt: string | null;
  hiddenBy: { id: string; name: string } | null;
  /** Set while the artist's account is deactivated. Restoring the event does not change it. */
  accountRestrictedAt: string | null;
}

export interface AuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string | null;
  createdAt: string;
  user: { id: string; email: string } | null;
}

/** What a ticket or reservation shows about its event. */
export type BookedEvent = Pick<EventItem, "id" | "date" | "title" | "status" | "timeSlot" | "startsAt" | "endsAt" | "cancelledAt"> & {
  cancellationReason: string | null;
  location: { id: string; name: string };
  /** Hidden at the moment. Bought tickets stay valid. */
  unavailable: boolean;
};

export interface EventComment {
  id: string;
  eventId: string;
  parentId: string | null;
  createdAt: string;
  mine: boolean;
  /** Withdrawn by its author, or hidden by an administrator. */
  state: "VISIBLE" | "HIDDEN" | "WITHDRAWN";
  /** Null, like `user`, when this person may not read it. */
  content: string | null;
  user: { id: string; name: string; role: string } | null;
  hiddenReason?: string;
}

export const events = {
  list: (params: { when?: "upcoming" | "past"; search?: string; locationId?: string; date?: string; fromDate?: string; toDate?: string; cursor?: string }, signal?: AbortSignal) =>
    api<Page<EventItem>>("/events" + query(params), signal ? { signal } : {}),
  get: (id: string, signal?: AbortSignal) =>
    api<EventItem & { taken: number; available: number }>("/events/" + id, signal ? { signal } : {}),
  create: (body: {
    locationId: string;
    date: string;
    timeSlotId: string;
    capacity: number;
    title?: string;
    description?: string;
    imageUrl?: string;
  }) => api<EventItem>("/events", { method: "POST", body: JSON.stringify(body) }),
  /** Keeps the photo for a day. The address it returns can be used for one event. */
  uploadPhoto: (photo: Blob) => api<{ imageUrl: string }>("/events/photos", { method: "POST", body: photo, headers: { "Content-Type": photo.type } }),
  edit: (id: string, body: { title?: string; description?: string; imageUrl?: string }) =>
    api<EventItem>("/events/" + id, { method: "PATCH", body: JSON.stringify(body) }),
  cancel: (id: string, reason: string) => api<{ message: string }>("/events/" + id + "/cancel", { method: "POST", body: JSON.stringify({ reason }) }),
  myEvents: (cursor?: string, signal?: AbortSignal) => api<Page<OwnEvent>>("/events/my/requests" + query({ cursor }), signal ? { signal } : {}),
};

export const comments = {
  list: (eventId: string, cursor?: string, signal?: AbortSignal) =>
    api<Page<EventComment>>("/events/" + eventId + "/comments" + query({ cursor }), signal ? { signal } : {}),
  create: (eventId: string, content: string, parentId?: string) =>
    api<EventComment>("/events/" + eventId + "/comments", {
      method: "POST",
      body: JSON.stringify({ content, ...(parentId ? { parentId } : {}) }),
    }),
  withdraw: (eventId: string, commentId: string) =>
    api<{ message: string }>("/events/" + eventId + "/comments/" + commentId, { method: "DELETE" }),
};

export interface Reservation {
  id: string;
  quantity: number;
  status: string;
  expiresAt: string;
  cancellationReason: "EVENT_CANCELLED" | "ACCOUNT_DEACTIVATED" | null;
  event: BookedEvent;
}

export const reservations = {
  my: (cursor?: string, signal?: AbortSignal) => api<Page<Reservation>>("/reservations/my" + query({ cursor }), signal ? { signal } : {}),
  /** What this customer is holding for one event at the moment. It is their latest, so it is on the first page. */
  heldFor: async (eventId: string) =>
    (await reservations.my()).items.find((r) => r.event.id === eventId && r.status === "ACTIVE" && new Date(r.expiresAt) > new Date()),
  create: (body: { eventId: string; quantity: number }) =>
    api<Reservation>("/reservations", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  get: (id: string) =>
    api<{
      id: string;
      quantity: number;
      status: string;
      expiresAt: string;
      event: BookedEvent;
      tickets: Array<{ id: string; status: string }>;
    }>("/reservations/" + id),
};

export const tickets = {
  my: (cursor?: string, signal?: AbortSignal) =>
    api<
      Page<{
        id: string;
        status: string;
        purchasedAt: string | null;
        refundedAt: string | null;
        refundReason: "EVENT_CANCELLED" | "ADMIN_REFUND" | null;
        event: BookedEvent;
      }>
    >("/tickets/my" + query({ cursor }), signal ? { signal } : {}),
  purchase: (reservationId: string) =>
    api<{ message: string; tickets: Array<{ id: string }> }>("/tickets/purchase/" + reservationId, { method: "POST" }),
};

export interface AdminReservation {
  id: string;
  quantity: number;
  status: string;
  createdAt: string;
  expiresAt: string;
  event: { id: string; date: string; title: string | null; location: { name: string } };
  user: { name: string; email: string };
}

/** A sold or refunded ticket as administrators see it. */
export interface AdminPurchase {
  id: string;
  status: string;
  purchasedAt: string | null;
  event: { id: string; date: string; title: string | null };
  user: { name: string; email: string } | null;
}

export const admin = {
  events: ({ search, ...params }: { when: "upcoming" | "past" | "all"; search?: string; cursor?: string }, signal?: AbortSignal) =>
    api<Page<AdminEvent>>("/admin/events" + query(params), privateSearch(search, signal)),
  cancelEvent: (id: string, reason: string) =>
    api<{ message: string }>("/admin/events/" + id + "/cancel", { method: "POST", body: JSON.stringify({ reason }) }),
  hideEvent: (id: string, reason: string) => api<{ message: string }>("/admin/events/" + id + "/hide", { method: "POST", body: JSON.stringify({ reason }) }),
  restoreEvent: (id: string, reason: string) =>
    api<{ message: string }>("/admin/events/" + id + "/restore", { method: "POST", body: JSON.stringify({ reason }) }),
  hideComment: (id: string, reason: string) =>
    api<{ message: string }>("/admin/comments/" + id + "/hide", { method: "POST", body: JSON.stringify({ reason }) }),
  restoreComment: (id: string, reason: string) =>
    api<{ message: string }>("/admin/comments/" + id + "/restore", { method: "POST", body: JSON.stringify({ reason }) }),
  overrideCapacity: (id: string, capacity: number) =>
    api<{ message: string; capacity: number }>("/admin/events/" + id + "/capacity", {
      method: "PATCH",
      body: JSON.stringify({ capacity }),
    }),
  reservations: ({ search, ...params }: { eventId?: string; search?: string; cursor?: string }, signal?: AbortSignal) =>
    api<Page<AdminReservation>>("/admin/reservations" + query(params), privateSearch(search, signal)),
  purchases: ({ search, ...params }: { eventId?: string; search?: string; cursor?: string }, signal?: AbortSignal) =>
    api<Page<AdminPurchase>>("/admin/purchases" + query(params), privateSearch(search, signal)),
  refundTicket: (ticketId: string) =>
    api<{ message: string }>("/admin/tickets/" + ticketId + "/refund", { method: "POST" }),
  audit: (params: { entityType?: string; entityId?: string; cursor?: string }, signal?: AbortSignal) =>
    api<Page<AuditEntry>>("/admin/audit" + query(params), signal ? { signal } : {}),
  deactivateUser: (id: string, reason: string) =>
    api<{ message: string }>("/admin/users/" + id + "/deactivate", { method: "PATCH", body: JSON.stringify({ reason }) }),
  reactivateUser: (id: string, reason: string) =>
    api<{ message: string }>("/admin/users/" + id + "/reactivate", { method: "PATCH", body: JSON.stringify({ reason }) }),
};

/** An account as administrators see it. */
export interface Account {
  id: string;
  email: string;
  name: string;
  role: string;
  createdAt: string;
  emailVerifiedAt: string | null;
  deactivatedAt: string | null;
  /** The account is being closed for good, and its personal data goes on this day. */
  closureDueAt: string | null;
  anonymisedAt: string | null;
}

export const users = {
  list: ({ search, ...params }: { status: "active" | "deactivated" | "all"; search?: string; cursor?: string }, signal?: AbortSignal) => api<Page<Account>>("/users" + query(params), privateSearch(search, signal)),
};
