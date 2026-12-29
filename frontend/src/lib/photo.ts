const LONGEST_SIDE = 1600;

/**
 * Makes a photo from a camera small enough to send quickly, and turns it the right way up. It becomes a JPEG, whatever it was.
 * The server draws it again, so nothing depends on this having been done honestly.
 */
export async function shrinkPhoto(file: File): Promise<{ photo: Blob; preview: string }> {
  const picture = await createImageBitmap(file).catch(() => { throw new Error("This file can't be read as a photo. Choose a JPEG, PNG or WebP picture."); });
  const scale = Math.min(1, LONGEST_SIDE / Math.max(picture.width, picture.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("Your browser could not prepare this photo.");
  // JPEG has no transparency, which would turn black.
  pen.fillStyle = "#fff";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  const photo = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
  if (!photo) throw new Error("Your browser could not prepare this photo.");
  // The security policy allows data: addresses for images, but not blob: ones.
  return { photo, preview: canvas.toDataURL("image/jpeg", 0.85) };
}
