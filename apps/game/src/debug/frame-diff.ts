// Compares two rendered frames inside a window, for the browser test: render the scene with and without an object
// and count the pixels that changed around where the object should be. A count above zero proves the object is
// drawn there, with no assumption about its colours or its texture.

/** The per-channel sum above which a pixel counts as changed (antialiasing and rounding stay below it). */
const CHANGED_ABOVE = 48;

/** Counts the pixels of RGBA frames `a` and `b` (both `width` wide) that differ inside the square window. */
export const changedPixels = (
  a: Uint8Array,
  b: Uint8Array,
  width: number,
  window: {
    readonly centreX: number;
    readonly centreY: number;
    readonly half: number;
  }
) => {
  const height = Math.floor(a.length / 4 / width);
  const left = Math.max(0, Math.floor(window.centreX - window.half));
  const right = Math.min(width - 1, Math.ceil(window.centreX + window.half));
  const top = Math.max(0, Math.floor(window.centreY - window.half));
  const bottom = Math.min(height - 1, Math.ceil(window.centreY + window.half));
  let count = 0;

  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      const at = (y * width + x) * 4;
      const difference =
        Math.abs((a[at] ?? 0) - (b[at] ?? 0)) +
        Math.abs((a[at + 1] ?? 0) - (b[at + 1] ?? 0)) +
        Math.abs((a[at + 2] ?? 0) - (b[at + 2] ?? 0));

      if (difference > CHANGED_ABOVE) {
        count += 1;
      }
    }
  }

  return count;
};
