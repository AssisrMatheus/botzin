// The rules of the original's projected shadow (T-216). Every shadow of the game is the stock `Shadow` class of Torque
// (`vendor/tge14/$HWNDPARENT/engine/game/shadow.cc`, same body as `vendor/Torque-Marble-Blast-Gold/engine/game/shadow.cc`,
// read, nothing copied), reached from `ShapeBase::renderShadow` (`bin:0x4cae90`, stock `shapeBase.cc:2525-2606`): the
// object's silhouette is rasterised into a 64 by 64 bit bitmap seen along the sun, blurred, and drawn as a texture
// projected onto the terrain and interior polygons inside the box `extent = (2r, shadowLen, 2r)` that starts at the shape's
// centre and runs along the light, blended `GL_ZERO, GL_ONE_MINUS_SRC_COLOR` (`work/t-211/original/snow-pink/calls.txt`,
// calls 17514740-17514783). This file holds the decisions and the geometry, free of three.js so a test can name the
// inputs: which detail tier a pixel size selects, the fade over distance, the skewed light and its matrices. Shell code:
// presentation only, it never feeds the simulation (INV-STRUCTURE-005). The drawing is `projected-shadow-view.ts`.

/** One row of the distance table (`Shadow::DistanceDetail`, `shadow.h:71`). */
export type DistanceDetail = {
  readonly directionSkew: number;
  readonly dist: number;
  readonly lengthSkew: number;
};

/** One row of the pixel-size table (`Shadow::PixelSizeDetail`, `shadow.h:78`). */
export type PixelSizeDetail = {
  readonly blur: number;
  readonly bmpDim: number;
  readonly frameExpiration: number;
  readonly genericShadowBmp: boolean;
  readonly size: number;
};

/** `Shadow::smDefaultDistanceDetails` (`shadow.cc:34-40`). */
export const DEFAULT_DISTANCE_DETAILS = [
  { directionSkew: 0, dist: 0, lengthSkew: 0 },
  { directionSkew: 0, dist: 100, lengthSkew: 0 },
  { directionSkew: 1, dist: 500, lengthSkew: 0.5 },
  { directionSkew: 1, dist: 1000, lengthSkew: 0.7 }
] as const satisfies readonly DistanceDetail[];

/** `Shadow::smDefaultPixelSizeDetails` (`shadow.cc:42-48`); the last row is the generic disk. */
export const DEFAULT_PIXEL_SIZE_DETAILS = [
  {
    blur: 1,
    bmpDim: 64,
    frameExpiration: 25,
    genericShadowBmp: false,
    size: 130
  },
  {
    blur: 1,
    bmpDim: 64,
    frameExpiration: 100,
    genericShadowBmp: false,
    size: 25
  },
  {
    blur: 0,
    bmpDim: 32,
    frameExpiration: 100,
    genericShadowBmp: false,
    size: 10
  },
  { blur: 0, bmpDim: 0, frameExpiration: 0, genericShadowBmp: true, size: 0 }
] as const satisfies readonly PixelSizeDetail[];

/**
 * `$pref::shadows` of the shipped game: `base/client/defaults.cs:18` and the user's `prefs.cs` are `"2"`, and
 * `base/main.cs:413` calls `setShadowDetailLevel($pref::shadows)`, which clamps to 1 (`shapeBase.cc:4062-4083`).
 * `Shadow::smShapeDetailScale` 1.0 and `smShapeDetailMin` 2 read from the running original (`[bin:0x8fc278]`,
 * `[bin:0x8fc27c]`, `research/bot-weapon-rendering.md` T-108) are the values `setGlobalShadowDetailLevel(1)` writes.
 */
export const GLOBAL_SHADOW_DETAIL = 1;

/** The generic bitmap is a 32 by 32 disk (`Shadow::smGenericShadowDim`, `shadow.cc:17`). */
export const GENERIC_SHADOW_DIM = 32;

/** Radius skew of a shadow that always uses the generic bitmap (`Shadow::smGenericRadiusSkew`, `shadow.cc:22`). */
export const GENERIC_RADIUS_SKEW = 0.4;

/** The shadow length in shape radii (`shapeBase.cc:2541`: `10.0f * radius`; `bin:0x4cae90` reads `[bin:0x722de8]`). */
export const SHADOW_LENGTH_RADII = 10;

/** A polygon whose plane faces the light by less than this is dropped (`MIN_Y_DOT`, `depthSortList.cc:23,106`). */
export const MIN_FACING = 0.05;

let settingsDetail = Number.NaN;
let settingsMemo: ReturnType<typeof computeShadowSettings> | undefined;

/** The values `Shadow::setGlobalShadowDetailLevel(d)` writes (`shadow.cc:50-59`), memoised on the last detail. */
export const globalShadowSettings = (detail: number) =>
  globalShadowSettingsOf({ detail });

/**
 * {@link globalShadowSettings} for a source object that holds the detail: the per-frame caller passes its input, because a
 * double argument is a new heap number for a call that is not inlined (T-340).
 */
export const globalShadowSettingsOf = (source: { readonly detail: number }) => {
  // One result per detail: the frame asks for the same detail every time, so the object is made on a change only (T-330).
  if (source.detail === settingsDetail && settingsMemo !== undefined) {
    return settingsMemo;
  }

  settingsDetail = source.detail;
  settingsMemo = computeShadowSettings(source.detail);

  return settingsMemo;
};

/** The values of `globalShadowSettings` for one detail, computed fresh. */
const computeShadowSettings = (detail: number) =>
  ({
    lightDirSkew: 0.85 * (1 - detail),
    lightLenSkew: (1 - detail) * 0.5,
    shapeDetailMin: detail > 0.49 ? 2 : 3,
    shapeDetailScale: 0.5 + detail * 0.5,
    smallestVisibleSize:
      detail > 0.7
        ? 6
        : detail > 0.4
          ? 7
          : detail > 0.3
            ? 8
            : detail > 0.2
              ? 9
              : 10
  }) as const;

/**
 * The skews at a distance (`Shadow::findDistanceDetail`, `shadow.cc:111-129`): the row's own values up to its distance,
 * the blend of it and the previous row between, the last row beyond the table. `out` is written, never allocated.
 */
export const findDistanceDetail = (
  dist: number,
  out: { directionSkew: number; lengthSkew: number },
  table: readonly DistanceDetail[] = DEFAULT_DISTANCE_DETAILS
) => findDistanceDetailOf({ dist }, out, table);

/** {@link findDistanceDetail} for a source object that holds the distance (no double argument, T-340). */
export const findDistanceDetailOf = (
  source: { readonly dist: number },
  out: { directionSkew: number; lengthSkew: number },
  table: readonly DistanceDetail[] = DEFAULT_DISTANCE_DETAILS
) => {
  for (let index = 0; index < table.length; index += 1) {
    const row = table[index];

    if (row !== undefined && source.dist <= row.dist) {
      const previous = table[index - 1];

      if (previous === undefined) {
        out.directionSkew = row.directionSkew;
        out.lengthSkew = row.lengthSkew;
      } else {
        const interp = (source.dist - row.dist) / (previous.dist - row.dist);

        out.directionSkew =
          interp * previous.directionSkew + (1 - interp) * row.directionSkew;
        out.lengthSkew =
          interp * previous.lengthSkew + (1 - interp) * row.lengthSkew;
      }

      return out;
    }
  }

  const last = table.at(-1);

  out.directionSkew = last?.directionSkew ?? 0;
  out.lengthSkew = last?.lengthSkew ?? 0;

  return out;
};

/** The first row whose size the pixel size reaches, else the last row (`Shadow::findPixelSizeDetail`, `shadow.cc:131-140`). */
export const findPixelSizeDetail = (
  pixelSize: number,
  table: readonly PixelSizeDetail[] = DEFAULT_PIXEL_SIZE_DETAILS
) => findPixelSizeDetailOf({ pixelSize }, table);

/** {@link findPixelSizeDetail} for a source object that holds the pixel size (no double argument, T-340). */
export const findPixelSizeDetailOf = (
  source: { readonly pixelSize: number },
  table: readonly PixelSizeDetail[] = DEFAULT_PIXEL_SIZE_DETAILS
) => {
  let found: PixelSizeDetail | undefined;

  // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
  for (let index = 0; index < table.length; index += 1) {
    const row = table[index];

    if (row === undefined) {
      continue;
    }

    found = row;

    if (source.pixelSize >= row.size) {
      return row;
    }
  }

  return found;
};

/** The outcome of `Shadow::prepare` for one frame: a shadow to draw, with every value it is drawn by. */
export type Prepared = {
  /** 1 when the bitmap is blurred (`bitTo8Bit_3`), else 0. */
  blur: number;
  /** The bitmap's texels per side (64, 32, or 0 for the generic disk). */
  bmpDim: number;
  /** Fog amount the shadow fades by (`mPartitionColors` scale `1 - fog`). */
  fog: number;
  /** Milliseconds a bitmap lives before it is drawn again. */
  frameExpiration: number;
  /** Whether the shared generic disk replaces the shape's own bitmap. */
  generic: boolean;
  /** Length of the shadow volume along the light, after the skew. */
  length: number;
  /** The light after the distance skew (a unit vector). */
  readonly light: [number, number, number];
  /** The pixel size the choices were made at. */
  pixelSize: number;
  /** Half the width of the shadow box; the generic disk shrinks it. */
  radius: number;
};

/** What one frame of one shadow needs from the shape and the camera. */
export type PrepareInput = {
  /** The global shadow detail, 0 to 1. */
  readonly detail: number;
  /** The camera's distance to the shape's origin (`dist` of `renderShadow`). */
  readonly dist: number;
  /** The fog amount the shape is drawn with, 0 to 1 (`fogAmount` of `renderShadow`). */
  readonly fogAmount: number;
  /** The unit light direction (`LightManager::getShadowLightDirection`: the sun's `mDirection`). */
  readonly lightDir: readonly [number, number, number];
  /** Pixels per world unit at distance one: `dglProjectRadius` times the pixel scale times `smDetailAdjust`. */
  readonly pixelsPerUnit: number;
  /** `TSShape::radius`. */
  readonly radius: number;
  /** The largest component of the object scale. */
  readonly scale: number;
  /** The radius of the shadow box (`Shadow::setRadius(shapeInstance, scale)`: half the bounds' diagonal, scaled). */
  readonly shadowRadius: number;
  /** `TSShape::mSmallestVisibleSize`. */
  readonly shapeSmallestVisible: number;
};

/** A scratch set for {@link prepareShadow}; one per shadow, reused every frame. */
export const createPrepared = (): Prepared => ({
  blur: 0,
  bmpDim: 0,
  fog: 0,
  frameExpiration: 0,
  generic: false,
  length: 0,
  light: [0, 0, -1],
  pixelSize: 0,
  radius: 0
});

/** The default `tables` of {@link prepareShadow}: one object, so a call without tables makes none. */
const NO_TABLES = {};

const scratchDetail = { directionSkew: 0, lengthSkew: 0 };

/**
 * `Shadow::prepare` (`shadow.cc:256-352`) without the polygons: whether the shadow is drawn at all, and with which
 * detail. Returns `false` when the shape is too small on screen (below `smSmallestVisibleSize` and the shape's own) or
 * faded out (`pseudoFog >= 0.99`). The player's own `noMove` is off, so the distance is always the real one.
 */
export const prepareShadow = (
  input: PrepareInput,
  out: Prepared,
  tables: {
    readonly distance?: readonly DistanceDetail[];
    readonly pixelSize?: readonly PixelSizeDetail[];
  } = NO_TABLES
) => {
  const settings = globalShadowSettingsOf(input);
  const pixelSize =
    (input.radius / (input.dist / input.scale)) * input.pixelsPerUnit;
  const smallest = Math.max(
    settings.smallestVisibleSize,
    input.shapeSmallestVisible
  );

  out.pixelSize = pixelSize;

  if (pixelSize * settings.shapeDetailScale < smallest) {
    return false;
  }

  // Fade over the distance from the viewer.
  // WHY: no `let` reassigned across a branch: a double that merges there is a tagged phi in Maglev code, a HeapNumber per frame (T-330).
  const rawFog = smallest / (pixelSize * settings.shapeDetailScale);

  out.fog = input.fogAmount;

  if (rawFog > 0.5) {
    const pseudoFog = 2 * (rawFog - 0.5);

    if (input.fogAmount < pseudoFog) {
      if (pseudoFog >= 0.99) {
        return false;
      }

      out.fog = pseudoFog;
    }
  } else if (input.fogAmount < 0) {
    // `pseudoFog` is 0 here: a negative amount is raised to it.
    out.fog = 0;
  }

  findDistanceDetailOf(input, scratchDetail, tables.distance);

  const row = findPixelSizeDetailOf(out, tables.pixelSize);

  if (row === undefined) {
    return false;
  }

  const dirMult =
    (1 - scratchDetail.directionSkew) * (1 - settings.lightDirSkew);
  const lx = input.lightDir[0];
  const ly = input.lightDir[1];

  // `lz` lives in cell 2 so no branch merges a double (see above).
  HYPOT_CELLS[2] = input.lightDir[2];
  if (dirMult < 0.99) {
    HYPOT_CELLS[2] = HYPOT_CELLS[2] * dirMult - (1 - dirMult);
  }

  const lz = HYPOT_CELLS[2];

  HYPOT_CELLS[0] = lx;
  HYPOT_CELLS[1] = ly;
  hypot3Cells();

  const norm = HYPOT_CELLS[0];

  out.light[0] = lx / norm;
  out.light[1] = ly / norm;
  out.light[2] = lz / norm;
  out.length =
    SHADOW_LENGTH_RADII *
    input.radius *
    (1 - scratchDetail.lengthSkew) *
    (1 - settings.lightLenSkew);
  out.generic = row.genericShadowBmp;
  out.radius = input.shadowRadius;
  if (out.generic) {
    out.radius *= GENERIC_RADIUS_SKEW;
  }
  out.bmpDim = row.bmpDim;
  out.blur = row.blur;
  out.frameExpiration = row.frameExpiration;
  return true;
};

/** The light-space axes of a shadow (`Shadow::setLightMatrices`, `shadow.cc:166-195`): `x`, the light `y`, `z`, each a unit vector. */
export type LightBasis = {
  readonly x: [number, number, number];
  readonly y: [number, number, number];
  readonly z: [number, number, number];
};

/** A basis to write into. */
export const createLightBasis = (): LightBasis => ({
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1]
});

/**
 * Writes the basis of a light direction: `z = normalize(0, L.z, -L.y)` and `x = L x z` when the light is not horizontal,
 * else `x = normalize(L x (0, 0, 1))` and `z = x x L`. The matrix columns are `x`, `L`, `z`, then the shadow's centre.
 */
export const lightBasisInto = (
  light: readonly [number, number, number],
  out: LightBasis
) => {
  const lx = light[0];
  const ly = light[1];
  const lz = light[2];
  const { x, y, z } = out;

  // WHY: each branch writes `out` directly and later lines read it back (the same doubles): a scalar assigned in both branches is a
  // tagged phi in Maglev code, a HeapNumber per merge (T-330).
  if (Math.abs(lz) > 0.001) {
    HYPOT_CELLS[0] = lz;
    HYPOT_CELLS[1] = ly;
    hypot2Cells();

    const length = HYPOT_CELLS[0];

    z[0] = 0;
    z[1] = lz / length;
    z[2] = -ly / length;
    x[0] = ly * z[2] - lz * z[1];
    x[1] = lz * z[0] - lx * z[2];
    x[2] = lx * z[1] - ly * z[0];
  } else {
    // `cross(L, (0, 0, 1))`
    HYPOT_CELLS[0] = ly;
    HYPOT_CELLS[1] = lx;
    hypot2Cells();

    const length = HYPOT_CELLS[0];

    x[0] = ly / length;
    x[1] = -lx / length;
    x[2] = 0;
    z[0] = x[1] * lz - x[2] * ly;
    z[1] = x[2] * lx - x[0] * lz;
    z[2] = x[0] * ly - x[1] * lx;
  }

  y[0] = lx;
  y[1] = ly;
  y[2] = lz;

  return out;
};

/** The header facts of a shape the shadow reads (`TSShape::center`, `TSShape::bounds`, little-endian words after the radius). */
export type ShapeBounds = {
  readonly center: readonly [number, number, number];
  readonly max: readonly [number, number, number];
  readonly min: readonly [number, number, number];
};

/** `TSShape::center` and `bounds` of the MVP's shapes, read from the `.dts` memory buffer (a test re-reads the file). */
export const SHAPE_BOUNDS = {
  bot01: { center: [0, 0, 1], max: [1, 1, 2], min: [-1, -1, 0] },
  bot02: {
    center: [0.0, 0.0, 1.0],
    max: [1.0, 1.0, 2.0],
    min: [-1.0, -1.0, 0.0]
  },
  bot04: {
    center: [0.0, 0.0, 1.25],
    max: [1.0, 1.0, 2.5],
    min: [-1.0, -1.0, 0.0]
  },
  bot05: {
    center: [0.0, 0.0, 1.0],
    max: [1.0, 1.0, 2.0],
    min: [-1.0, -1.0, 0.0]
  },
  bot06: {
    center: [0.0, 0.0, 1.25],
    max: [1.25, 1.25, 2.5],
    min: [-1.25, -1.25, 0.0]
  },
  bot10: {
    center: [0.0, 0.0, 1.0],
    max: [1.0, 1.0, 2.0],
    min: [-1.0, -1.0, 0.0]
  },
  bot11: {
    center: [0.0, 0.0, 1.0],
    max: [1.0, 1.0, 2.0],
    min: [-1.0, -1.0, 0.0]
  },
  bot12: {
    center: [0.0, 0.0, 1.0],
    max: [1.0, 1.0, 2.0],
    min: [-1.0, -1.0, 0.0]
  },
  botg2_01: {
    center: [0, 0, 1.0933529138565063],
    max: [1.3101582527160645, 0.3357907235622406, 2.1867058277130127],
    min: [-1.3101582527160645, -0.3357907235622406, 0]
  },
  botg2_02: {
    center: [0.0, 0.0, 1.2549999952316284],
    max: [2.0, 0.6641215682029724, 2.509999990463257],
    min: [-2.0, -0.6641215682029724, 0.0]
  }
} as const satisfies Record<string, ShapeBounds>;

/** The bounds of a converted bot shape's URL (`/__dev/bot01.ktx2.glb`), if known. */
export const shapeBoundsOf = (url: string): ShapeBounds | undefined => {
  const key =
    /\/(?:__dev|game\/files)\/(?<bot>bot\d+)\.ktx2\.glb$/u.exec(url)?.groups
      ?.bot ??
    /\/player\/(?<bot>bot(?:g2_)?\d+)\/player\.ktx2\.glb$/u.exec(url)?.groups
      ?.bot;
  const known: Readonly<Record<string, ShapeBounds>> = SHAPE_BOUNDS;

  return key !== undefined && Object.hasOwn(known, key)
    ? known[key]
    : undefined;
};

/** Reads `center` and `bounds` from a version 24 `.dts` (the words after `radius` and `tubeRadius`, `tsShape.cc:657-660`). */
export const readShapeBounds = (bytes: Uint8Array): ShapeBounds => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  /** Word `index` of the memory buffer: 16 bytes in, `radius` is word 20, `tubeRadius` 21, `center` 22-24, `bounds` 25-30. */
  const word = (index: number) => view.getFloat32(16 + index * 4, true);

  return {
    center: [word(22), word(23), word(24)],
    max: [word(28), word(29), word(30)],
    min: [word(25), word(26), word(27)]
  };
};

/** The default object scale of {@link shadowRadiusOf}, one array so a call without a scale makes none. */
const UNIT_SCALE = [1, 1, 1] as const;

/** The operands and the result of {@link hypot2Cells} and {@link hypot3Cells}: cells `0..2` in, cell `0` out. */
export const HYPOT_CELLS = new Float64Array(3);

/**
 * `Math.hypot(x, y)` of cells `0` and `1`, written to cell `0`, as V8 computes it (`src/builtins/math.tq` `MathHypot`: the largest
 * absolute value, each term divided by it, a Kahan sum of the squares, `sqrt(sum) * max`). Operands and result travel in
 * {@link HYPOT_CELLS}: a double passed to or returned from a call that is not inlined is boxed on the frame path, and the varargs
 * `Math.hypot` allocates too (T-330). Two terms, so no third compensation step: it is not {@link hypot3Cells} with a zero.
 * `projected-shadow.test.ts` pins both against V8's results.
 */
export const hypot2Cells = () => {
  const x = HYPOT_CELLS[0] ?? 0;
  const y = HYPOT_CELLS[1] ?? 0;
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  // WHY: `Math.abs`/`Math.max`, not `?:` or a reassigned `let`: a double that merges at a branch is a tagged phi in Maglev code
  // (a HeapNumber per merge), and these run inlined into Maglev callers (T-330). NaN is handled after the infinity test, so
  // `max` over a NaN term must still be the infinity, as in V8's loop that skips NaN comparisons.
  if (ax === Infinity || ay === Infinity) {
    HYPOT_CELLS[0] = Infinity;

    return;
  }

  const max = Math.max(ax, ay);

  if (max === Infinity) {
    HYPOT_CELLS[0] = Infinity;

    return;
  }
  // `x !== x` is `Number.isNaN(x)`: HYPOTHESIS: Maglev calls the builtin and boxes its argument (T-330).
  if (x !== x || y !== y) {
    HYPOT_CELLS[0] = Number.NaN;

    return;
  }
  if (max === 0) {
    HYPOT_CELLS[0] = 0;

    return;
  }

  let n = ax / max;
  const first = n * n;

  n = ay / max;
  HYPOT_CELLS[0] = Math.sqrt(first + n * n) * max;
};

/** `Math.hypot(x, y, z)` of cells `0..2`, written to cell `0`: the algorithm of `render-kit/effects/hypot.ts` `hypot3`, in cells (see {@link hypot2Cells}). */
export const hypot3Cells = () => {
  const x = HYPOT_CELLS[0] ?? 0;
  const y = HYPOT_CELLS[1] ?? 0;
  const z = HYPOT_CELLS[2] ?? 0;
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);

  // WHY: see {@link hypot2Cells}: no phi, and an infinite term wins over a NaN one.
  if (ax === Infinity || ay === Infinity || az === Infinity) {
    HYPOT_CELLS[0] = Infinity;

    return;
  }

  const max = Math.max(Math.max(ax, ay), az);

  if (max === Infinity) {
    HYPOT_CELLS[0] = Infinity;

    return;
  }
  if (x !== x || y !== y || z !== z) {
    HYPOT_CELLS[0] = Number.NaN;

    return;
  }
  if (max === 0) {
    HYPOT_CELLS[0] = 0;

    return;
  }

  let n = ax / max;
  let summand = n * n;
  let preliminary = summand;
  let compensation = preliminary - summand;
  let sum = preliminary;

  n = ay / max;
  summand = n * n - compensation;
  preliminary = sum + summand;
  compensation = preliminary - sum - summand;
  sum = preliminary;
  n = az / max;
  summand = n * n - compensation;
  sum += summand;
  HYPOT_CELLS[0] = Math.sqrt(sum) * max;
};

/** `Shadow::setRadius(shapeInstance, scale)` (`shadow.cc:204-211`): half the bounds' diagonal, with each side scaled. */
export const shadowRadiusOf = (
  bounds: ShapeBounds,
  scale: readonly [number, number, number] = UNIT_SCALE
) => {
  shadowRadiusCell(bounds, scale);

  return HYPOT_CELLS[0] ?? 0;
};

/** {@link shadowRadiusOf} written to cell `0` of {@link HYPOT_CELLS}, so the per-frame caller takes no boxed return (T-330). */
export const shadowRadiusCell = (
  bounds: ShapeBounds,
  scale: readonly [number, number, number] = UNIT_SCALE
) => {
  HYPOT_CELLS[0] = 0.5 * (bounds.max[0] - bounds.min[0]) * scale[0];
  HYPOT_CELLS[1] = 0.5 * (bounds.max[1] - bounds.min[1]) * scale[1];
  HYPOT_CELLS[2] = 0.5 * (bounds.max[2] - bounds.min[2]) * scale[2];
  // `hypot3Cells` is `Math.hypot` bit for bit: the varargs builtin allocates, and `sqrt` of the sum differs in the last bit.
  hypot3Cells();
};

/**
 * The shadow's centre in shape space: the shape's centre, moved by the `shadowNode`'s travel in the ground plane
 * (`shapeBase.cc:2551-2562`; the player's `shadowNode` is `Bip01 Pelvis`, `player.cc:327`, `spineNode[0]`).
 */
export const shadowCentreInto = (
  center: readonly [number, number, number],
  offset: readonly [number, number],
  out: [number, number, number]
) => {
  out[0] = center[0] + offset[0];
  out[1] = center[1] + offset[1];
  out[2] = center[2];

  return out;
};

/**
 * The constant of the vertex value: the original draws `1.3 - y / length`, not stock's `1 - y / length` (`Shadow::updatePartition`,
 * `shadow.cc:402-413`). Read from the colour array of `snow-pink`'s shadow draw (call 17514759): all 17 vertices fit
 * `1.3 - y / 17.3205` to 1e-3 (y 6.740 gives 0.9109, 14.997 gives 0.4342), then GL clamps each colour to 1.
 */
export const SHADOW_VALUE_BASE = 1.3;

/** The vertex value of the shadow at depth `y` along the light, 0 to 1 (the GL clamp of `1.3 - y / length`). */
export const shadowDepthValue = (depth: number, length: number) =>
  Math.min(1, Math.max(0, SHADOW_VALUE_BASE - depth / Math.max(length, 1)));

/**
 * The texture coordinates of a point at light-space `(x, z)` for a shadow of radius `r`: `(0.5 + 0.5 x / r, 0.5 + 0.5 z / r)`
 * (`Shadow::buildPartition`, `shadow.cc:393-396`). Read from `snow-pink`'s draw: the 17 vertices of call 17514760 give exactly
 * the coordinates of call 17514758. The receiver in `projected-shadow-view.ts` computes the same per fragment.
 */
export const shadowTexCoord = (x: number, z: number, radius: number) =>
  [0.5 + (0.5 * x) / radius, 0.5 + (0.5 * z) / radius] as const;

/** The grey of the generic disk at a texel (`generateGenericShadowBitmap`, `shadow.cc:75-90`), 0 to 255. */
export const genericShadowTexel = (
  column: number,
  row: number,
  dim: number = GENERIC_SHADOW_DIM
) => {
  const center = dim >> 1;
  const distance =
    ((row - center) ** 2 + (column - center) ** 2) / (center * center);

  return distance > 0.99 ? 0 : Math.trunc(180 - 180 * distance);
};

/**
 * The luminance of a set bit in the bitmap: `bitTable` at `bin:0x78c1e0` holds `0x3f` where stock `bitRender.cc` holds 255, so
 * a texel never exceeds 63 (the uploaded bitmap of `snow-pink`, call 17514741, has maximum 63: a fully covered shadow
 * darkens a quarter, not all the way).
 */
export const SHADOW_BIT_LEVEL = 63;

/** The 3 by 3 kernel of `bitTo8Bit_3`'s Windows path (`bitRender.cc`, tables A, B, C, E): corners 17, sides 34, centre 51 of 255. */
export const BLUR_KERNEL = {
  centre: 51,
  corner: 17,
  side: 34,
  total: 255
} as const;

/**
 * One blurred texel from the counts of set bits among the corners, the sides and the centre of the 3 by 3 neighbourhood,
 * 0 to {@link SHADOW_BIT_LEVEL}: a straight edge gives 16, 46 and 63 as the captured bitmap's edges do.
 */
export const blurredTexel = (corners: number, sides: number, centre: number) =>
  Math.floor(
    ((corners * BLUR_KERNEL.corner +
      sides * BLUR_KERNEL.side +
      centre * BLUR_KERNEL.centre) *
      SHADOW_BIT_LEVEL) /
      BLUR_KERNEL.total
  );
