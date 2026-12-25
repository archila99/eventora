/**
 * New events use images that ship with the frontend. Some old ones may have an uploaded file, which is
 * served by GET /events/:id/image so that the image is as private as its event.
 */
export const UPLOADS = "/api/uploads/";

/** The address at which a browser can load the event's image. */
export function withDisplayImage<T extends { id: string; imageUrl: string | null }>(event: T): T {
  return event.imageUrl?.startsWith(UPLOADS) ? { ...event, imageUrl: `/api/events/${event.id}/image` } : event;
}
