// Level-of-detail choice for a TSStatic (T-097). A DTS shape holds several detail levels, each a size in pixels; the
// engine draws the one whose size the shape's projected radius just exceeds. Shell code: it reads a header and picks
// an index, it decides no game rule (INV-STRUCTURE-005).

/** Words before the radius in a version 24 shape's memory buffer: 17 counts, smallest visible size and level, a guard. */
const RADIUS_WORD = 20;
/** Words of the memory buffer that come before the counts' last two entries (`smallestVisibleSize`). */
const SMALLEST_VISIBLE_SIZE_WORD = 17;
/** Bytes before the memory buffer: the version word, its length in words and the two sub-buffer starts. */
const BUFFER_START = 16;
const WORD_BYTES = 4;
/** The only DTS version the scene shapes use (`tooling/dts-to-gltf` `shape.ts` reads 24 as the stock layout). */
const SUPPORTED_VERSION = 24;
/** Mask of the version in the first word (`TSShape::smVersion` is the low 16 bits, the exporter the high). */
const VERSION_MASK = 0xffff;
/** `TSShapeInstance::smDetailAdjust` default (`tsShapeInstance.cc:19`); no script of the game sets `$pref::TS::detailAdjust`. */
export const DETAIL_ADJUST = 1;
/** Captured offline game's logical video width (`script:base/main.cs:8-11`, `bin:0x939780`; T-100). */
export const DETAIL_VIEWPORT_WIDTH = 800;
/** The width the engine's pixel scale is relative to (`dglSetViewport`, `dglMatrix.cc:128`: `extent.x / 640`). */
const REFERENCE_WIDTH = 640;
/** Smallest distance the engine uses for a static (`TSStatic::prepRenderImage`, `tsStatic.cc:141`). */
const MIN_DISTANCE = 0.01;
/**
 * A static whose fog amount exceeds this is not drawn (`tsStatic.cc:175`): the double `0x3fefae1480000000` at
 * `bin:0x726798`, which is `(double)0.99f` = 0.9900000095367432, not the double 0.99 (`TSStatic::prepRenderImage`
 * `bin:0x4e0720`, `fcomp` at `bin:0x4e081d`, then `test ah,0x41` / `je`, so the cull is strictly greater).
 */
export const FOG_CULL = Math.fround(0.99);

/** The shape facts the detail choice needs. */
export type ShapeHeader = {
  /** The bounding radius (`TSShape::radius`, file header float). */
  readonly radius: number;
  /** The size at or below which the shape is detailed out (`TSShape::mSmallestVisibleSize`). */
  readonly smallestVisibleSize: number;
};

/** Indicates that a shape file's header cannot be read. */
export class ShapeHeaderError extends Error {
  readonly name = 'ShapeHeaderError';
}

/**
 * Reads the radius and smallest visible size from the memory buffer of a version 24 `.dts` (stock
 * `TSShape::assemble`, `tsShape.cc:643`; the radius follows the counts and one guard word).
 */
export const readShapeHeader = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const needed = BUFFER_START + (RADIUS_WORD + 1) * WORD_BYTES;

  if (bytes.byteLength < needed) {
    return new ShapeHeaderError('the shape file is shorter than its header');
  }

  const version = view.getUint32(0, true) & VERSION_MASK;

  if (version !== SUPPORTED_VERSION) {
    return new ShapeHeaderError(`DTS version ${String(version)} is not 24`);
  }

  const radius = view.getFloat32(BUFFER_START + RADIUS_WORD * WORD_BYTES, true);
  const smallestVisibleSize = view.getInt32(
    BUFFER_START + SMALLEST_VISIBLE_SIZE_WORD * WORD_BYTES,
    true
  );

  if (!Number.isFinite(radius) || radius <= 0) {
    return new ShapeHeaderError(
      `the shape radius ${String(radius)} is invalid`
    );
  }

  return { radius, smallestVisibleSize } satisfies ShapeHeader;
};

/**
 * Pixels per world unit at distance one for a viewport: `dglProjectRadius`'s `worldToScreenScale` times
 * `dglGetPixelScale` times `smDetailAdjust` (`dglMatrix.cc:123,130,142`; `tsShapeInstance.cc:1378`). The engine's
 * `near * width / (right - left)` is `height / 2 / tan(fov / 2)` for square pixels.
 */
export const detailScale = (
  deviceWidth: number,
  deviceHeight: number,
  verticalFovDegrees: number
) => {
  const worldToScreen =
    deviceHeight / 2 / Math.tan((verticalFovDegrees * Math.PI) / 360);

  return worldToScreen * (deviceWidth / REFERENCE_WIDTH) * DETAIL_ADJUST;
};

/**
 * The projected size of a static in pixels: `radius / distance` scaled, with the distance taken from the camera to
 * the object's origin and divided by the largest object scale (`tsStatic.cc:141-153`, `DetailManager::selectPotential`).
 */
export const staticPixelSize = (
  header: ShapeHeader,
  distance: number,
  largestScale: number,
  pixelsPerUnit: number
) => {
  const adjusted = Math.max(distance, MIN_DISTANCE) / largestScale;
  const size = (header.radius / adjusted) * pixelsPerUnit;

  // `selectCurrentDetail2` lifts a size at or below the smallest visible one so the last level still draws.
  return size <= header.smallestVisibleSize
    ? header.smallestVisibleSize + 0.01
    : size;
};

/**
 * The detail size the engine selects (`TSShapeInstance::selectCurrentDetail(F32)`, `tsShapeInstance.cc:1396`): the
 * first level, largest first, whose size the pixel size exceeds, and the last renderable level when none is smaller.
 * `sizes` are the detail sizes in the shape's order, the utility levels (size below zero) last.
 */
export const selectDetailSize = (
  sizes: readonly number[],
  pixelSize: number
) => {
  // An indexed loop: `entries()` allocates an iterator and a pair per call, and this runs per static per frame.
  for (let index = 0; index < sizes.length; index += 1) {
    const size = sizes[index];

    if (size === undefined) {
      return undefined;
    }

    if (pixelSize > size) {
      return size;
    }

    const next = sizes[index + 1];

    if (next === undefined || next < 0) {
      return size;
    }
  }

  return undefined;
};
