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

/**
 * The scene's live multiplier for projected geometry detail, and the scene's own camera: only that camera's choice starts a
 * detail fade (`detail-fade.ts`); a reflection camera draws its own level at once, as before.
 */
export type GeometryDetail = {
  readonly camera?: object;
  readonly scale: number;
};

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
 * The inputs and result of one static's size, in a typed array (T-329): a function that takes freshly computed doubles as
 * arguments and returns one boxes each of them when it is not inlined, per static per frame. Slots of {@link staticPixelSizeInto}.
 */
export const PIXEL_SLOTS = 4;

/** Where `staticPixelSizeInto` reads the distance, the largest scale and the pixels per unit, and writes the size. */
export const PIXEL_DISTANCE = 0;
export const PIXEL_LARGEST_SCALE = 1;
export const PIXEL_PER_UNIT = 2;
export const PIXEL_SIZE = 3;

/**
 * Pixels per world unit at distance one for a viewport: `dglProjectRadius`'s `worldToScreenScale` times
 * `dglGetPixelScale` times `smDetailAdjust` (`dglMatrix.cc:123,130,142`; `tsShapeInstance.cc:1378`). The engine's
 * `near * width / (right - left)` is `height / 2 / tan(fov / 2)` for square pixels. Written to `out[at]`.
 */
export const detailScaleInto = (
  out: Float64Array,
  at: number,
  deviceWidth: number,
  deviceHeight: number,
  verticalFovDegrees: number
) => {
  const worldToScreen =
    deviceHeight / 2 / Math.tan((verticalFovDegrees * Math.PI) / 360);

  out[at] = worldToScreen * (deviceWidth / REFERENCE_WIDTH) * DETAIL_ADJUST;
};

/**
 * The inputs and result of {@link detailScaleOf}, in plain-object fields so no double crosses a call (T-400; a double
 * argument or return of a function Maglev does not inline is a heap number). Create it with {@link createDetailScale}.
 */
export type DetailScaleRecord = {
  /** Vertical field of view in degrees (input). */
  fov: number;
  /** Viewport height in pixels (input). */
  height: number;
  /** {@link detailScaleInto}'s number (result). */
  scale: number;
  /** Viewport width in pixels (input). */
  width: number;
};

/** A record whose fields start as doubles, so they stay unboxed double fields. */
export const createDetailScale = (): DetailScaleRecord => ({
  fov: 0.5,
  height: 0.5,
  scale: 0.5,
  width: 0.5
});

/**
 * {@link detailScaleInto} on a record: reads `width`, `height` and `fov`, writes `scale`, with the same expression so
 * the result is bit-identical.
 */
export const detailScaleOf = (record: DetailScaleRecord) => {
  const worldToScreen =
    record.height / 2 / Math.tan((record.fov * Math.PI) / 360);

  record.scale =
    worldToScreen * (record.width / REFERENCE_WIDTH) * DETAIL_ADJUST;
};

/** The cell of {@link detailScale}. */
const scaleCell = new Float64Array(1);

/** {@link detailScaleInto}'s number, for a caller that wants it returned. */
export const detailScale = (
  deviceWidth: number,
  deviceHeight: number,
  verticalFovDegrees: number
) => {
  detailScaleInto(scaleCell, 0, deviceWidth, deviceHeight, verticalFovDegrees);

  return scaleCell[0] ?? 0;
};

/**
 * The projected size of a static in pixels: `radius / distance` scaled, with the distance taken from the camera to
 * the object's origin and divided by the largest object scale (`tsStatic.cc:141-153`, `DetailManager::selectPotential`).
 * Reads `cells[PIXEL_DISTANCE]`, `cells[PIXEL_LARGEST_SCALE]` and `cells[PIXEL_PER_UNIT]`, writes `cells[PIXEL_SIZE]`.
 */
export const staticPixelSizeInto = (
  header: ShapeHeader,
  cells: Float64Array
) => {
  const adjusted =
    Math.max(cells[PIXEL_DISTANCE] ?? 0, MIN_DISTANCE) /
    (cells[PIXEL_LARGEST_SCALE] ?? 1);
  const size = (header.radius / adjusted) * (cells[PIXEL_PER_UNIT] ?? 0);

  // `selectCurrentDetail2` lifts a size at or below the smallest visible one so the last level still draws.
  cells[PIXEL_SIZE] =
    size <= header.smallestVisibleSize
      ? header.smallestVisibleSize + 0.01
      : size;
};

/** The cells of {@link staticPixelSize}, which allocates nothing per call but is not for a per-frame loop (its arguments are boxed). */
const pixelCells = new Float64Array(PIXEL_SLOTS);

/** {@link staticPixelSizeInto} with numbers in and the number out. */
export const staticPixelSize = (
  header: ShapeHeader,
  distance: number,
  largestScale: number,
  pixelsPerUnit: number
) => {
  pixelCells[PIXEL_DISTANCE] = distance;
  pixelCells[PIXEL_LARGEST_SCALE] = largestScale;
  pixelCells[PIXEL_PER_UNIT] = pixelsPerUnit;
  staticPixelSizeInto(header, pixelCells);

  return pixelCells[PIXEL_SIZE] ?? 0;
};

/**
 * The detail size the engine selects (`TSShapeInstance::selectCurrentDetail(F32)`, `tsShapeInstance.cc:1396`): the
 * first level, largest first, whose size the pixel size exceeds, and the last renderable level when none is smaller.
 * `sizes` are the detail sizes in the shape's order, the utility levels (size below zero) last. Reads the pixel size from
 * `cells[at]`.
 */
export const selectDetailSizeFrom = (
  sizes: readonly number[],
  cells: Float64Array,
  at: number
) => {
  const pixelSize = cells[at] ?? 0;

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

/** {@link selectDetailSizeFrom} with the pixel size passed in. */
export const selectDetailSize = (
  sizes: readonly number[],
  pixelSize: number
) => {
  pixelCells[PIXEL_SIZE] = pixelSize;

  return selectDetailSizeFrom(sizes, pixelCells, PIXEL_SIZE);
};
