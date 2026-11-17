// The sky's geometry and fog-band state as pure functions (T-087), after the stock `Sky` of TGE 1.4
// (`vendor/tge14/$HWNDPARENT/engine/terrain/sky.cc`): `calcPoints` (1162), `render` (682), `calcAlphas_Heights` (777),
// `calcBans` (942), `renderBans` (981). No three.js here, so the rules run under Bun's test runner. Coordinates are
// Torque's (x right, y forward, z up) and relative to the camera; `sky.ts` converts them to three.js.

/** `HORIZON` (`sky.cc:21`): the lower ban's height with no fog volume around the camera. */
const HORIZON = 0;
/** `OFFSET_HEIGHT` (`sky.cc:22`): the upper ban sits this far above the lower one. */
const OFFSET_HEIGHT = 60;
/** `FOG_BAN_DETAIL` (`sky.cc:23`): a ban ring has `2 * detail` segments. */
const FOG_BAN_DETAIL = 8;
/** The sky box is 0.95 of the visible distance in radius (`sky.cc:1170`). */
const RADIUS_FRACTION = 0.95;
/** `calcAlphas_Heights` divides the visible distance by this much (`sky.cc:818`: `visDis * 0.2f`). */
const UPPER_FOG_SCALE = 0.2;

/** One fog volume as the sky reads it (`FogVolume`, `sceneGraph.h:42`). */
export type SkyFogVolume = {
  readonly maxHeight: number;
  readonly minHeight: number;
  readonly percentage: number;
  readonly visibleDistance: number;
};

/** What the sky needs from its object. */
export type SkyParams = {
  readonly fogVolumes: readonly SkyFogVolume[];
  readonly visibleDistance: number;
};

/** The sky box's size values (`Sky::calcPoints`, `sky.cc:1162`), memoised on the last visible distance. */
export const skyBox = (visibleDistance: number) => {
  // The sky asks for the one visible distance every frame: the result is made on a change only (T-330).
  if (visibleDistance === boxDistance && boxMemo !== undefined) {
    return boxMemo;
  }

  boxDistance = visibleDistance;
  boxMemo = computeSkyBox(visibleDistance);

  return boxMemo;
};

let boxDistance = Number.NaN;
let boxMemo: ReturnType<typeof computeSkyBox> | undefined;

/** {@link skyBox} computed fresh. */
const computeSkyBox = (visibleDistance: number) => {
  const radius = visibleDistance * RADIUS_FRACTION;
  // `tpt(1,1,1).normalize(radius)`: every corner coordinate is radius / sqrt(3).
  const half = radius / Math.sqrt(3);

  return {
    half,
    radius,
    // `mSpherePt`: the skybox point with y cleared, rescaled to length `half`; only its z is used.
    sphereHeight: half / Math.SQRT2
  };
};

/** One vertex of the sky: Torque position relative to the camera. */
export type Vec3 = readonly [x: number, y: number, z: number];

/** The four top corners of the box ring, `mPoints[0..3]` (`sky.cc:1176-1192`), at height `z`. */
const ring = (half: number, z: number): Vec3[] => [
  [-half, -half, z],
  [half, -half, z],
  [half, half, z],
  [-half, half, z]
];

/**
 * The five textured faces, or six with `renderBottom` (`renderBottomTexture`): four sides (`Sky::renderSkyBox`, `sky.cc:887-931`: corners
 * `P[i]`, `P[i+1]`, bottom `P[i+1]`, bottom `P[i]`) and the top (`P[3]`, `P[2]`, `P[1]`, `P[0]`). `u` runs 0.5/d to
 * 1 - 0.5/d (`sky.cc:1203`); a side's `v` runs from 0.5/d at the top to `2 half / floor(2 half)` at the bottom
 * (`calcTexCoords`, `sky.cc:865`; the original recomputes the bottom `v` after clipping at the lower ban, which moves it
 * by less than 0.002), the top uses the table's `v`. The shader clips the sides at the lower ban. Each quad is two
 * triangles.
 */
export const skyFaces = (
  half: number,
  textureSize: number,
  renderBottom = false
) => {
  const top = ring(half, half);
  const bottom = ring(half, -half);
  const lo = 0.5 / textureSize;
  const hi = (textureSize - 1) / textureSize + lo;
  const length = Math.floor(half + half);
  const positions: number[] = [];
  const uvs: number[] = [];
  const faces: number[] = [];

  /** Pushes one quad: corners in the draw order of `renderSkyBox` with their texture coordinates. */
  const quad = (
    face: number,
    corners: readonly [Vec3, Vec3, Vec3, Vec3],
    coords: readonly [
      readonly [number, number],
      readonly [number, number],
      readonly [number, number],
      readonly [number, number]
    ]
  ) => {
    for (const index of [0, 1, 2, 0, 2, 3]) {
      positions.push(...(corners[index] ?? [0, 0, 0]));
      uvs.push(...(coords[index] ?? [0, 0]));
      faces.push(face);
    }
  };

  for (let side = 0; side < 4; side += 1) {
    const next = (side + 1) % 4;
    // glVertex order: P[i] (tc0), P[i+1] (tc1), P[i+6] (tc3), P[i+5] (tc2).
    const vTop = lo;
    const vBottom = (half + half) / length;

    quad(
      side,
      [
        top[side] ?? [0, 0, 0],
        top[next] ?? [0, 0, 0],
        bottom[next] ?? [0, 0, 0],
        bottom[side] ?? [0, 0, 0]
      ],
      [
        [lo, vTop],
        [hi, vTop],
        [hi, vBottom],
        [lo, vBottom]
      ]
    );
  }

  // side 4, `index = 3, val = -1`: P[3] (tc0), P[2] (tc1), P[1] (tc3), P[0] (tc2).
  quad(
    4,
    [
      top[3] ?? [0, 0, 0],
      top[2] ?? [0, 0, 0],
      top[1] ?? [0, 0, 0],
      top[0] ?? [0, 0, 0]
    ],
    [
      [lo, lo],
      [hi, lo],
      [hi, hi],
      [lo, hi]
    ]
  );

  // side 5 (`renderBottomTexture`, `Sky::renderSkyBox` `bin:0x60c6a0`: `index = 5, val = 1`): P[5] (tc0), P[6] (tc1), P[7] (tc3),
  // P[8] (tc2), the bottom ring in the top's order.
  if (renderBottom) {
    quad(
      5,
      [
        bottom[0] ?? [0, 0, 0],
        bottom[1] ?? [0, 0, 0],
        bottom[2] ?? [0, 0, 0],
        bottom[3] ?? [0, 0, 0]
      ],
      [
        [lo, lo],
        [hi, lo],
        [hi, hi],
        [lo, hi]
      ]
    );
  }

  return {
    faces: Float32Array.from(faces),
    positions: Float32Array.from(positions),
    uvs: Float32Array.from(uvs)
  };
};

/** {@link SkyBans} with writable fields, the shape {@link skyBansInto} fills in place. */
export type MutableSkyBans = {
  /** `alphaBan[0]` and `alphaBan[1]`: the outer and the inner ban alpha, 0 to 1. */
  alphaLower: number;
  alphaUpper: number;
  /** Camera depth inside the fog volumes, positive when the camera is below the fog line. */
  depthInFog: number;
  /** Whether the bans (and clouds) are drawn (`alphaBan[1] < 1 || depthInFog < 0`). */
  drawBans: boolean;
  /** Whether the textured box is drawn (`alphaBan[1] < 1 || no fog volumes`). */
  drawBox: boolean;
  /** `banHeights[0]` and `banHeights[1]`: the lower and the upper ban's height above the camera. */
  lower: number;
  upper: number;
};

/** The ban heights and alphas for one camera height (`Sky::render`, `sky.cc:682-740`). */
export type SkyBans = Readonly<MutableSkyBans>;

/**
 * Ban heights and alphas for a camera at world height `cameraZ`. The fog line is the highest volume top
 * (`calcPoints`, `sky.cc:1196`). A camera under it is in fog and `calcAlphas_Heights` (`sky.cc:777`) decides the
 * bans; the final heights are scaled by the first volume's percentage, which is 0 in world_1.
 */
export const skyBans = (params: SkyParams, cameraZ: number): SkyBans =>
  skyBansInto(
    params,
    { y: cameraZ },
    {
      alphaLower: 0,
      alphaUpper: 0,
      depthInFog: 0,
      drawBans: false,
      drawBox: false,
      lower: 0,
      upper: 0
    }
  );

/**
 * {@link skyBans} written into `out` and returned, so the per-frame call allocates nothing (T-330). The camera's world
 * height is read from `camera.y` (the scene's up axis, Torque `z`), an object rather than a number, so no double is
 * boxed for the call (T-360 allocation investigation, P5).
 */
export const skyBansInto = (
  params: SkyParams,
  camera: { readonly y: number },
  out: MutableSkyBans
): SkyBans => {
  const cameraZ = camera.y;
  const { half, sphereHeight } = skyBox(params.visibleDistance);
  const volumes = params.fogVolumes;
  let fogLine = 0;

  // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per call on the frame path (T-330)
  for (let index = 0; index < volumes.length; index += 1) {
    fogLine = Math.max(fogLine, volumes[index]?.maxHeight ?? 0);
  }

  const depthInFog = volumes.length > 0 ? -(cameraZ - fogLine) : 0;
  let lower = HORIZON;
  let upper = HORIZON + OFFSET_HEIGHT;
  let alphaLower = 0;
  let alphaUpper = 0;

  if (depthInFog > 0) {
    const last = volumes[volumes.length - 1];
    const first = volumes[0];
    const setVis =
      params.visibleDistance +
      ((last?.visibleDistance ?? params.visibleDistance) -
        params.visibleDistance) *
        (last?.percentage ?? 1);
    let visDis = setVis;

    for (let index = 0; index < volumes.length - 1; index += 1) {
      const volume = volumes[index];

      if (volume === undefined) {
        continue;
      }

      const distance =
        params.visibleDistance +
        (volume.visibleDistance - params.visibleDistance) * volume.percentage;

      if (distance < setVis) {
        const visValue =
          cameraZ < volume.minHeight
            ? volume.maxHeight - volume.minHeight
            : volume.maxHeight - cameraZ;

        if (visValue > 0) {
          const ratio = setVis / distance;
          const visRatio = visValue / distance;

          visDis -= distance * visRatio * ratio;
        }
      }
    }

    const upperRaw =
      visDis > 0 ? (half * depthInFog) / (visDis * UPPER_FOG_SCALE) : 0;

    upper = sphereHeight;

    if (upperRaw < sphereHeight) {
      upper = upperRaw;

      if (upper < OFFSET_HEIGHT) {
        upper = OFFSET_HEIGHT + HORIZON;
      }
    }

    if (visDis > depthInFog) {
      const sideA = Math.sqrt(visDis * visDis - depthInFog * depthInFog);
      const lowerRaw = (half * depthInFog) / sideA;

      lower = Math.min(sphereHeight, lowerRaw);

      if (lower === sphereHeight && upper === sphereHeight) {
        const temp = (lowerRaw - sphereHeight) * (sideA / depthInFog);

        alphaUpper = temp <= half ? temp / half : 1;
        alphaLower = 1;
      } else {
        alphaLower = lower / sphereHeight;
        alphaUpper = 0;
      }
    } else {
      alphaUpper = 1;
      alphaLower = 1;
      lower = sphereHeight;
      upper = sphereHeight;
    }

    lower *= first?.percentage ?? 1;
    upper *= first?.percentage ?? 1;

    if (upper < OFFSET_HEIGHT) {
      upper = OFFSET_HEIGHT + HORIZON;
    }
  }

  // "if lower ban is at top of box then no clipping plane is needed"
  if (lower >= sphereHeight) {
    lower = sphereHeight;
    upper = sphereHeight;
  }

  out.alphaLower = alphaLower;
  out.alphaUpper = alphaUpper;
  out.depthInFog = depthInFog;
  out.drawBans = alphaUpper < 1 || depthInFog < 0;
  out.drawBox = alphaUpper < 1 || volumes.length === 0;
  out.lower = lower;
  out.upper = upper;

  return out;
};

/** The ban triangles: Torque positions and the alpha of each vertex (the fog colour is a constant). */
export type BanMesh = {
  readonly alphas: number[];
  readonly positions: number[];
};

/** Points of one ban ring at `height`: `(-R cos a, R sin a)` with `R = sqrt(1 - (height / half)^2) * half` (`calcBans`). */
const banRing = (half: number, height: number) => {
  const value = height / half;
  const radius = Math.sqrt(Math.max(0, 1 - value * value)) * half;
  const step = (2 * Math.PI) / (FOG_BAN_DETAIL * 2);
  const points: Vec3[] = [];

  for (let index = 0; index < FOG_BAN_DETAIL * 2 + 1; index += 1) {
    const angle = index * step;

    // Torque's z-rotation matrix is [cos sin; -sin cos], so (-R, 0) turns to (-R cos a, R sin a).
    points.push([-radius * Math.cos(angle), radius * Math.sin(angle), height]);
  }

  return points;
};

/**
 * Builds the ban mesh (`Sky::calcBans`, `renderBans`): the side strip from the lower ring (alpha 1) to the upper
 * ring (alpha `alphaLower`), the top fan from the box top (alpha `alphaUpper`) to the upper ring, and four corner
 * fillers (alpha 1) below the lower ring, rotated 0, 90, 270 and 180 degrees by `renderBans`' cumulative `glRotatef`.
 */
export const skyBanMesh = (params: SkyParams, bans: SkyBans): BanMesh => {
  const { half, sphereHeight } = skyBox(params.visibleDistance);
  const lowerRing = banRing(half, bans.lower);
  const upperRing = banRing(half, bans.upper);
  const positions: number[] = [];
  const alphas: number[] = [];

  /** Appends one triangle. */
  const triangle = (
    a: readonly [Vec3, number],
    b: readonly [Vec3, number],
    c: readonly [Vec3, number]
  ) => {
    for (const [point, alpha] of [a, b, c]) {
      positions.push(...point);
      alphas.push(alpha);
    }
  };

  if (bans.lower < sphereHeight) {
    for (let index = 0; index < lowerRing.length - 1; index += 1) {
      const a = lowerRing[index] ?? [0, 0, 0];
      const b = upperRing[index] ?? [0, 0, 0];
      const c = lowerRing[index + 1] ?? [0, 0, 0];
      const d = upperRing[index + 1] ?? [0, 0, 0];

      triangle([a, 1], [b, bans.alphaLower], [c, 1]);
      triangle([c, 1], [b, bans.alphaLower], [d, bans.alphaLower]);
    }
  }

  const centre: Vec3 = [0, 0, half];

  for (let index = 0; index < upperRing.length - 1; index += 1) {
    triangle(
      [centre, bans.alphaUpper],
      [upperRing[index] ?? [0, 0, 0], bans.alphaLower],
      [upperRing[index + 1] ?? [0, 0, 0], bans.alphaLower]
    );
  }

  // The filler fan: (-half, half), (-half, 0), the lower ring's first quarter, (0, half); all at `lower - 1`
  // except the ring points (`sky.cc:966-972`).
  const quarter = lowerRing.slice(0, FOG_BAN_DETAIL / 2 + 1);
  const fan: Vec3[] = [
    [-half, half, bans.lower - 1],
    [-half, 0, bans.lower - 1],
    ...quarter,
    [0, half, bans.lower - 1]
  ];

  for (const degrees of [0, 90, 270, 180]) {
    const angle = (degrees * Math.PI) / 180;
    const turned = fan.map(([x, y, z]): Vec3 => [
      x * Math.cos(angle) - y * Math.sin(angle),
      x * Math.sin(angle) + y * Math.cos(angle),
      z
    ]);

    for (let index = 1; index < turned.length - 1; index += 1) {
      triangle(
        [turned[0] ?? [0, 0, 0], 1],
        [turned[index] ?? [0, 0, 0], 1],
        [turned[index + 1] ?? [0, 0, 0], 1]
      );
    }
  }

  return { alphas, positions };
};

const RING_POINTS = FOG_BAN_DETAIL * 2 + 1;
const lowerRingScratch = new Float64Array(RING_POINTS * 3);
const upperRingScratch = new Float64Array(RING_POINTS * 3);
const FAN_POINTS = FOG_BAN_DETAIL / 2 + 1 + 3;
const fanScratch = new Float64Array(FAN_POINTS * 3);
const turnedScratch = new Float64Array(FAN_POINTS * 3);
/** `renderBans`' four corner turns, 0, 90, 270 and 180 degrees, with their cosines and sines made once. */
const CORNER_COS = Float64Array.from([0, 90, 270, 180], (degrees) =>
  Math.cos((degrees * Math.PI) / 180)
);
const CORNER_SIN = Float64Array.from([0, 90, 270, 180], (degrees) =>
  Math.sin((degrees * Math.PI) / 180)
);

/** {@link banRing} written into `out` as `x, y, z` triples. */
const banRingInto = (out: Float64Array, half: number, height: number) => {
  const value = height / half;
  const radius = Math.sqrt(Math.max(0, 1 - value * value)) * half;
  const step = (2 * Math.PI) / (FOG_BAN_DETAIL * 2);

  for (let index = 0; index < RING_POINTS; index += 1) {
    const angle = index * step;

    out[index * 3] = -radius * Math.cos(angle);
    out[index * 3 + 1] = radius * Math.sin(angle);
    out[index * 3 + 2] = height;
  }
};

/** Where {@link vertexAt} writes, set by {@link skyBanMeshInto}. */
let writePositions: Float32Array = new Float32Array(0);
let writeAlphas: Float32Array = new Float32Array(0);
let writeCount = 0;

/**
 * The three alphas a ban vertex takes, by slot: a double passed to `vertexAt` is boxed when the call is not inlined, so the
 * alphas travel in cells and the call takes a small integer (T-330).
 */
const alphaCells = new Float64Array(3);
const ALPHA_ONE = 0;
const ALPHA_LOWER = 1;
const ALPHA_UPPER = 2;

/** Appends one vertex of the point at triple `at` of `points`, in three.js axes `(x, z, -y)`. */
const vertexAt = (points: Float64Array, at: number, alphaSlot: number) => {
  const base = writeCount * 3;

  writePositions[base] = points[at * 3] ?? 0;
  writePositions[base + 1] = points[at * 3 + 2] ?? 0;
  writePositions[base + 2] = -(points[at * 3 + 1] ?? 0);
  writeAlphas[writeCount] = alphaCells[alphaSlot] ?? 0;
  writeCount += 1;
};

/**
 * {@link skyBanMesh} written straight into three.js buffers (`positions` as `(x, z, -y)` triples, one alpha per vertex),
 * the same triangles in the same order; returns the vertex count. Allocates nothing (T-330): the rings are module scratch.
 */
export const skyBanMeshInto = (
  params: SkyParams,
  bans: SkyBans,
  positions: Float32Array,
  alphas: Float32Array
) => {
  const { half, sphereHeight } = skyBox(params.visibleDistance);

  writePositions = positions;
  writeAlphas = alphas;
  writeCount = 0;
  alphaCells[ALPHA_ONE] = 1;
  alphaCells[ALPHA_LOWER] = bans.alphaLower;
  alphaCells[ALPHA_UPPER] = bans.alphaUpper;
  banRingInto(lowerRingScratch, half, bans.lower);
  banRingInto(upperRingScratch, half, bans.upper);

  if (bans.lower < sphereHeight) {
    for (let index = 0; index < RING_POINTS - 1; index += 1) {
      vertexAt(lowerRingScratch, index, ALPHA_ONE);
      vertexAt(upperRingScratch, index, ALPHA_LOWER);
      vertexAt(lowerRingScratch, index + 1, ALPHA_ONE);
      vertexAt(lowerRingScratch, index + 1, ALPHA_ONE);
      vertexAt(upperRingScratch, index, ALPHA_LOWER);
      vertexAt(upperRingScratch, index + 1, ALPHA_LOWER);
    }
  }

  for (let index = 0; index < RING_POINTS - 1; index += 1) {
    // The top fan's centre is `(0, 0, half)`: the fan scratch's first slot holds it for these triangles only.
    fanScratch[0] = 0;
    fanScratch[1] = 0;
    fanScratch[2] = half;
    vertexAt(fanScratch, 0, ALPHA_UPPER);
    vertexAt(upperRingScratch, index, ALPHA_LOWER);
    vertexAt(upperRingScratch, index + 1, ALPHA_LOWER);
  }

  // The filler fan: (-half, half), (-half, 0), the lower ring's first quarter, (0, half); all at `lower - 1`
  // except the ring points (`sky.cc:966-972`).
  const fillerZ = bans.lower - 1;
  const quarter = FOG_BAN_DETAIL / 2 + 1;

  fanScratch[0] = -half;
  fanScratch[1] = half;
  fanScratch[2] = fillerZ;
  fanScratch[3] = -half;
  fanScratch[4] = 0;
  fanScratch[5] = fillerZ;

  for (let index = 0; index < quarter * 3; index += 1) {
    fanScratch[6 + index] = lowerRingScratch[index] ?? 0;
  }

  fanScratch[6 + quarter * 3] = 0;
  fanScratch[7 + quarter * 3] = half;
  fanScratch[8 + quarter * 3] = fillerZ;

  for (let corner = 0; corner < CORNER_COS.length; corner += 1) {
    const cos = CORNER_COS[corner] ?? 1;
    const sin = CORNER_SIN[corner] ?? 0;

    for (let point = 0; point < FAN_POINTS; point += 1) {
      const x = fanScratch[point * 3] ?? 0;
      const y = fanScratch[point * 3 + 1] ?? 0;

      turnedScratch[point * 3] = x * cos - y * sin;
      turnedScratch[point * 3 + 1] = x * sin + y * cos;
      turnedScratch[point * 3 + 2] = fanScratch[point * 3 + 2] ?? 0;
    }

    for (let point = 1; point < FAN_POINTS - 1; point += 1) {
      vertexAt(turnedScratch, 0, ALPHA_ONE);
      vertexAt(turnedScratch, point, ALPHA_ONE);
      vertexAt(turnedScratch, point + 1, ALPHA_ONE);
    }
  }

  return writeCount;
};

/** The most vertices {@link skyBanMesh} can produce: side strip, top fan and four corner fans of six triangles. */
export const BAN_VERTEX_CAPACITY =
  (FOG_BAN_DETAIL * 2 * 2 + FOG_BAN_DETAIL * 2 + 4 * 6) * 3;
