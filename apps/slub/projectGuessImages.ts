/** The longest side sent to the guess model; a screenshot stays readable well below its size. */
export const GUESS_IMAGE_MAX_SIDE = 1024;
const GUESS_IMAGE_QUALITY = 0.72;

/** The size an image is drawn at: its longest side at most `maxSide`, never enlarged. */
export function guessImageSize(
  width: number,
  height: number,
  maxSide = GUESS_IMAGE_MAX_SIDE,
): { readonly width: number; readonly height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxSide) return { width, height };
  const scale = maxSide / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

const cache = new WeakMap<File, Promise<string | null>>();

/**
 * A small JPEG data URL of the image for the project guess, or null when the browser cannot read
 * it (some HEIC files). Cached per file, so typing again does not redo the work.
 */
export function downscaleImageForGuess(file: File): Promise<string | null> {
  const cached = cache.get(file);
  if (cached !== undefined) return cached;
  const work = (async () => {
    try {
      const bitmap = await createImageBitmap(file);
      try {
        const size = guessImageSize(bitmap.width, bitmap.height);
        const canvas = document.createElement("canvas");
        canvas.width = size.width;
        canvas.height = size.height;
        const context = canvas.getContext("2d");
        if (context === null) return null;
        context.drawImage(bitmap, 0, 0, size.width, size.height);
        return canvas.toDataURL("image/jpeg", GUESS_IMAGE_QUALITY);
      } finally {
        bitmap.close();
      }
    } catch {
      return null;
    }
  })();
  cache.set(file, work);
  return work;
}
