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

/** The values `Shadow::setGlobalShadowDetailLevel(d)` writes (`shadow.cc:50-59`). */
export const globalShadowSettings = (detail: number) =>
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
) => {
  for (let index = 0; index < table.length; index += 1) {
    const row = table[index];

    if (row !== undefined && dist <= row.dist) {
      const previous = table[index - 1];

      if (previous === undefined) {
        out.directionSkew = row.directionSkew;
        out.lengthSkew = row.lengthSkew;
      } else {
        const interp = (dist - row.dist) / (previous.dist - row.dist);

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
) => {
  let found: PixelSizeDetail | undefined;

  for (const row of table) {
    found = row;

    if (pixelSize >= row.size) {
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
  } = {}
) => {
  const settings = globalShadowSettings(input.detail);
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
  let pseudoFog = smallest / (pixelSize * settings.shapeDetailScale);

  pseudoFog = pseudoFog > 0.5 ? 2 * (pseudoFog - 0.5) : 0;
  out.fog = input.fogAmount;

  if (input.fogAmount < pseudoFog) {
    if (pseudoFog >= 0.99) {
      return false;
    }

    out.fog = pseudoFog;
  }

  findDistanceDetail(input.dist, scratchDetail, tables.distance);

  const row = findPixelSizeDetail(pixelSize, tables.pixelSize);

  if (row === undefined) {
    return false;
  }

  const dirMult =
    (1 - scratchDetail.directionSkew) * (1 - settings.lightDirSkew);
  const [lx, ly, lightZ] = input.lightDir;
  let lz = lightZ;

  if (dirMult < 0.99) {
    lz *= dirMult;
    lz -= 1 - dirMult;
  }

  const norm = Math.hypot(lx, ly, lz);

  out.light[0] = lx / norm;
  out.light[1] = ly / norm;
  out.light[2] = lz / norm;
  out.length =
    SHADOW_LENGTH_RADII *
    input.radius *
    (1 - scratchDetail.lengthSkew) *
    (1 - settings.lightLenSkew);
  out.generic = row.genericShadowBmp;
  out.radius = input.shadowRadius * (out.generic ? GENERIC_RADIUS_SKEW : 1);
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
  const [lx, ly, lz] = light;
  let x: [number, number, number];
  let z: [number, number, number];

  if (Math.abs(lz) > 0.001) {
    const length = Math.hypot(lz, ly);

    z = [0, lz / length, -ly / length];
    x = [ly * z[2] - lz * z[1], lz * z[0] - lx * z[2], lx * z[1] - ly * z[0]];
  } else {
    // `cross(L, (0, 0, 1))`
    const cross = [ly, -lx, 0] as const;
    const length = Math.hypot(cross[0], cross[1]);

    x = [cross[0] / length, cross[1] / length, 0];
    z = [x[1] * lz - x[2] * ly, x[2] * lx - x[0] * lz, x[0] * ly - x[1] * lx];
  }

  out.x[0] = x[0];
  out.x[1] = x[1];
  out.x[2] = x[2];
  out.y[0] = lx;
  out.y[1] = ly;
  out.y[2] = lz;
  out.z[0] = z[0];
  out.z[1] = z[1];
  out.z[2] = z[2];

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
  bot01: { center: [0, 0, 1], max: [1, 1, 2], min: [-1, -1, 0] }
} as const satisfies Record<string, ShapeBounds>;

/** The bounds of a converted bot shape's URL (`/__dev/bot01.ktx2.glb`), if known. */
export const shapeBoundsOf = (url: string): ShapeBounds | undefined => {
  const key = /\/__dev\/(?<bot>bot\d+)\.ktx2\.glb$/u.exec(url)?.groups?.bot;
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

/** `Shadow::setRadius(shapeInstance, scale)` (`shadow.cc:204-211`): half the bounds' diagonal, with each side scaled. */
export const shadowRadiusOf = (
  bounds: ShapeBounds,
  scale: readonly [number, number, number] = [1, 1, 1]
) =>
  Math.hypot(
    0.5 * (bounds.max[0] - bounds.min[0]) * scale[0],
    0.5 * (bounds.max[1] - bounds.min[1]) * scale[1],
    0.5 * (bounds.max[2] - bounds.min[2]) * scale[2]
  );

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
