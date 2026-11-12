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

/** The sky box's size values (`Sky::calcPoints`, `sky.cc:1162`). */
export const skyBox = (visibleDistance: number) => {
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

/** The ban heights and alphas for one camera height (`Sky::render`, `sky.cc:682-740`). */
export type SkyBans = {
  /** `alphaBan[0]` and `alphaBan[1]`: the outer and the inner ban alpha, 0 to 1. */
  readonly alphaLower: number;
  readonly alphaUpper: number;
  /** Camera depth inside the fog volumes, positive when the camera is below the fog line. */
  readonly depthInFog: number;
  /** Whether the bans (and clouds) are drawn (`alphaBan[1] < 1 || depthInFog < 0`). */
  readonly drawBans: boolean;
  /** Whether the textured box is drawn (`alphaBan[1] < 1 || no fog volumes`). */
  readonly drawBox: boolean;
  /** `banHeights[0]` and `banHeights[1]`: the lower and the upper ban's height above the camera. */
  readonly lower: number;
  readonly upper: number;
};

/**
 * Ban heights and alphas for a camera at world height `cameraZ`. The fog line is the highest volume top
 * (`calcPoints`, `sky.cc:1196`). A camera under it is in fog and `calcAlphas_Heights` (`sky.cc:777`) decides the
 * bans; the final heights are scaled by the first volume's percentage, which is 0 in world_1.
 */
export const skyBans = (params: SkyParams, cameraZ: number): SkyBans => {
  const { half, sphereHeight } = skyBox(params.visibleDistance);
  const volumes = params.fogVolumes;
  const fogLine = volumes.reduce(
    (line, volume) => Math.max(line, volume.maxHeight),
    0
  );
  const depthInFog = volumes.length > 0 ? -(cameraZ - fogLine) : 0;
  let lower = HORIZON;
  let upper = HORIZON + OFFSET_HEIGHT;
  let alphaLower = 0;
  let alphaUpper = 0;

  if (depthInFog > 0) {
    const last = volumes.at(-1);
    const first = volumes[0];
    const setVis =
      params.visibleDistance +
      ((last?.visibleDistance ?? params.visibleDistance) -
        params.visibleDistance) *
        (last?.percentage ?? 1);
    let visDis = setVis;

    for (const volume of volumes.slice(0, -1)) {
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

  return {
    alphaLower,
    alphaUpper,
    depthInFog,
    drawBans: alphaUpper < 1 || depthInFog < 0,
    drawBox: alphaUpper < 1 || volumes.length === 0,
    lower,
    upper
  };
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

/** The most vertices {@link skyBanMesh} can produce: side strip, top fan and four corner fans of six triangles. */
export const BAN_VERTEX_CAPACITY =
  (FOG_BAN_DETAIL * 2 * 2 + FOG_BAN_DETAIL * 2 + 4 * 6) * 3;
