/**
 * An event has one of the images that ship with the frontend, or a photo its artist uploaded (table EventPhoto). Some old
 * events may have an uploaded file. Both kinds of upload are served by GET /events/:id/image, so that the image is as
 * private as its event.
 */
export const UPLOADS = "/api/uploads/";
/** Followed by the id of the photo. Only a name: nothing is served at this address. */
export const PHOTOS = "/api/photos/";

/** The address at which a browser can load the event's image. It changes with the photo, so no old one stays on the screen. */
export function withDisplayImage<T extends { id: string; imageUrl: string | null }>(event: T): T {
  if (event.imageUrl?.startsWith(PHOTOS)) return { ...event, imageUrl: `/api/events/${event.id}/image?v=${event.imageUrl.slice(PHOTOS.length)}` };
  return event.imageUrl?.startsWith(UPLOADS) ? { ...event, imageUrl: `/api/events/${event.id}/image` } : event;
}
