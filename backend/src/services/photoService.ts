import type { Prisma } from "@prisma/client";
import sharp from "sharp";
import { bookingTransaction } from "../lib/bookingTransaction.js";
import { lockActorExclusively } from "../lib/locks.js";
import { authorize, canPublishEvent } from "../lib/policy.js";
import { RequestError } from "../lib/requestError.js";
import { PHOTOS } from "../lib/storage.js";

/** The page makes photos smaller before it sends them, so this is generous. Nginx allows a little more. */
export const MAX_PHOTO_BYTES = 3_000_000;
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const FORMATS = ["jpeg", "png", "webp"];
/** Unpacked, a picture can need far more memory than its file. */
const MAX_PIXELS = 24_000_000;
const LONGEST_SIDE = 1600;
/** Photos that one artist may have waiting for an event. The oldest makes room for a new one. */
const MAX_UNUSED = 5;

sharp.cache(false);

/** Draws the picture again. Only its pixels survive: no location, camera data or anything else hidden in the file. */
export async function cleanPhoto(file: Buffer): Promise<Buffer> {
  try {
    const image = sharp(file, { limitInputPixels: MAX_PIXELS });
    if (!FORMATS.includes((await image.metadata()).format ?? "")) throw new Error("Another format");
    return await image.rotate().resize(LONGEST_SIDE, LONGEST_SIDE, { fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  } catch {
    throw new RequestError(400, "This photo can't be used. Choose a JPEG, PNG or WebP picture.");
  }
}

/** Keeps a photo until the artist saves an event with the returned address. */
export async function savePhoto(artistId: string, file: Buffer): Promise<{ imageUrl: string }> {
  const data = await cleanPhoto(file);
  return bookingTransaction(async (tx) => {
    authorize(canPublishEvent(await lockActorExclusively(tx, artistId)));
    const old = await tx.eventPhoto.findMany({ where: { artistId, eventId: null }, orderBy: { createdAt: "desc" }, skip: MAX_UNUSED - 1, select: { id: true } });
    await tx.eventPhoto.deleteMany({ where: { id: { in: old.map((p) => p.id) }, eventId: null } });
    const { id } = await tx.eventPhoto.create({ data: { artistId, data }, select: { id: true } });
    return { imageUrl: PHOTOS + id };
  });
}

/** Gives the event this image. A photo must be the artist's own and not yet used; the one it replaces is deleted. */
export async function attachImage(tx: Prisma.TransactionClient, eventId: string, artistId: string, imageUrl: string): Promise<boolean> {
  await tx.eventPhoto.deleteMany({ where: { eventId } });
  if (!imageUrl.startsWith(PHOTOS)) return true;
  const { count } = await tx.eventPhoto.updateMany({ where: { id: imageUrl.slice(PHOTOS.length), artistId, eventId: null }, data: { eventId } });
  return count === 1;
}

/** Removes uploaded photos for good. The events stay, without a picture. */
export async function deletePhotos(tx: Prisma.TransactionClient, of: { artistId: string } | { eventId: string }): Promise<void> {
  await tx.event.updateMany({ where: { ...("eventId" in of ? { id: of.eventId } : of), imageUrl: { startsWith: PHOTOS } }, data: { imageUrl: null } });
  await tx.eventPhoto.deleteMany({ where: of });
}
