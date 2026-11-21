// The drawn scene's numbers without the HUD (T-450 wave-B fix): the Modern harness judged "drawn" on its screenshot, and
// the canvas HUD (radar, wind arrow, nameplates: the render stack's overlay layers) kept a black or flat scene above its
// bounds (the validator's black world_1 frames passed whenever the HUD drew). A validation scene reads its own frame
// through the render stack with no overlay layer (`readFrame`, `layers` 0, at the canvas's size) and reports the same three numbers the
// harness's `frameStats` gives a screenshot; the harness judges them with the same bounds.
// spec: docs/specs/game/scenes/validation.md#the-harness

/** A pixel whose every channel is at or below this is dark (`e2e/modern-frames.ts` `DARK_LEVEL`). */
const DARK_LEVEL = 16;

/** Mean Rec. 709 luma, its standard deviation and the share of pixels that are not dark, of an RGBA frame. */
// spec: docs/specs/game/scenes/validation.md#the-harness
export const sceneStatsOf = (rgba: Uint8Array) => {
  const pixels = Math.floor(rgba.length / 4);
  let luma = 0;
  let lumaSquares = 0;
  let lit = 0;

  for (let at = 0; at < pixels * 4; at += 4) {
    const r = rgba[at] ?? 0;
    const g = rgba[at + 1] ?? 0;
    const b = rgba[at + 2] ?? 0;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;

    luma += y;
    lumaSquares += y * y;
    if (r > DARK_LEVEL || g > DARK_LEVEL || b > DARK_LEVEL) lit += 1;
  }

  const meanLuma = pixels === 0 ? 0 : luma / pixels;

  return {
    litFraction: pixels === 0 ? 0 : lit / pixels,
    lumaStdev:
      pixels === 0
        ? 0
        : Math.sqrt(Math.max(lumaSquares / pixels - meanLuma * meanLuma, 0)),
    meanLuma
  };
};

/**
 * Reads the scene's frame with no overlay layer and gives its numbers (a debug seam's `sceneStats`). It reads at the
 * canvas's own size, so no pass is resized for it, and twice, keeping the second: the first read-back after drawn frames
 * can hold a stale frame (the validation features read twice too, `reflect.ts`); at all-`ultra` a single 320x180 read
 * came back one flat colour on swamp and metalworld_2 while the canvas drew the scene.
 */
export const readSceneStats = async (
  stack: {
    readonly readFrame: (
      width: number,
      height: number,
      layers?: number
    ) => Promise<Uint8Array>;
  },
  canvas: { readonly height: number; readonly width: number }
) => {
  const { height, width } = canvas;

  await stack.readFrame(width, height, 0);

  return sceneStatsOf(await stack.readFrame(width, height, 0));
};
