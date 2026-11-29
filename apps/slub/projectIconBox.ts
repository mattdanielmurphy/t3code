const SAMPLE = 64;
const fits = new Map<string, string | null>();

/** Tile behind glyph icons on sidebar cards, so they fill the same box as image and monogram icons. */
export const PROJECT_ICON_TILE_CLASS_NAME =
  "rounded-[25%] bg-[color-mix(in_srgb,currentColor_14%,transparent)]";
export const PROJECT_ICON_TILE_GLYPH_CLASS_NAME = "size-[62%]";

/**
 * The CSS transform that makes an image's visible part fill its box, or null when it already does.
 * `rgba` is a square bitmap of `size` pixels a side. App icons often carry an empty margin.
 */
export function opaqueFitTransform(rgba: ArrayLike<number>, size: number): string | null {
  let left = size;
  let right = -1;
  let top = size;
  let bottom = -1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (rgba[(y * size + x) * 4 + 3]! <= 24) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return null;
  const fill = Math.max(right - left + 1, bottom - top + 1) / size;
  // A sliver of margin is not worth a transform; a mostly empty image is not an icon with a margin.
  if (fill >= 0.97 || fill < 0.5) return null;
  const shift = (low: number, high: number) =>
    (((size - (low + high + 1)) / 2 / size) * 100).toFixed(2);
  return `scale(${(1 / fill).toFixed(3)}) translate(${shift(left, right)}%, ${shift(top, bottom)}%)`;
}

export const cachedProjectIconFit = (src: string): string | null => fits.get(src) ?? null;

/** Measures a loaded icon once per source. A bitmap the browser will not let us read stays as is. */
export function measureProjectIconFit(image: HTMLImageElement): string | null {
  const src = image.currentSrc || image.src;
  const known = fits.get(src);
  if (known !== undefined) return known;
  let fit: string | null = null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = SAMPLE;
    canvas.height = SAMPLE;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    if (context && longest > 0) {
      const width = (image.naturalWidth / longest) * SAMPLE;
      const height = (image.naturalHeight / longest) * SAMPLE;
      context.drawImage(image, (SAMPLE - width) / 2, (SAMPLE - height) / 2, width, height);
      fit = opaqueFitTransform(context.getImageData(0, 0, SAMPLE, SAMPLE).data, SAMPLE);
    }
  } catch {}
  fits.set(src, fit);
  return fit;
}
