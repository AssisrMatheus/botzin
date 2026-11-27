// spec: docs/specs/game/scenes/match.md#the-hud
/** One shaped string's bounds, in atlas pixels relative to its centred baseline. */
export type NameRow = {
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly slot: number;
  readonly top: number;
  readonly y: number;
};

/** Rasterises whole strings at their final pixel size, preserving browser shaping and Unicode fallback. */
export const drawNameSheet = (
  plates: readonly (undefined | { text: string })[],
  fontPixels: number
) => {
  const canvas = document.createElement('canvas');
  // Keep the coverage upload on a software canvas, as in world-labels.ts.
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) throw new Error('2D canvas is unavailable');

  const face = `400 ${String(fontPixels)}px Arial, sans-serif`;
  context.font = face;
  context.textAlign = 'center';
  let width = 1;
  let height = 0;
  const rows: NameRow[] = [];
  for (const [slot, plate] of plates.entries()) {
    if (!plate?.text) continue;
    const metrics = context.measureText(plate.text);
    const left = -Math.ceil(metrics.actualBoundingBoxLeft) - 1;
    const right = Math.ceil(metrics.actualBoundingBoxRight) + 1;
    const top = -Math.ceil(metrics.actualBoundingBoxAscent) - 1;
    const bottom = Math.ceil(metrics.actualBoundingBoxDescent) + 1;
    rows.push({ bottom, left, right, slot, top, y: height });
    width = Math.max(width, right - left);
    height += bottom - top;
  }
  canvas.width = width;
  canvas.height = Math.max(1, height);
  context.font = face;
  context.textAlign = 'center';
  context.fillStyle = '#fff';
  for (const row of rows) {
    context.fillText(plates[row.slot]?.text ?? '', -row.left, row.y - row.top);
  }
  return { canvas, rows };
};
