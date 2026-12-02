// Low-lying ground fog ("floor fog") parameters, levers and pure helpers (T-541): no three.js here so Bun unit tests
// pin the fake-volume thickness integral, the snapped grid window, the water draw order, the terrain+dry-margin packing
// and the deterministic seamless 2D noise texture.
// spec: docs/modern-rendering/fog.md#ground-fog
import { defineLevers } from '@botzin/levers/schema';

import {
  type TranslucentTree,
  watersBefore
} from '../../../effects/translucent-order.ts';
import { emptySquareMask, fluidRegion } from '../../../world/water-depth.ts';
import {
  FLUID_SPACE_OFFSET,
  TERRAIN_BLOCK_SQUARES
} from '../../../world/world-environment.ts';

/** Subdivisions per axis of the displaced fog sheet mesh (one draw call). */
export const GROUND_FOG_GRID_RES = 128;

/** Resolution per axis of the GPU disturbance ping-pong simulation texture. */
export const DISTURBANCE_SIZE = 128;

/** Resolution per axis of the procedural seamless 2D noise texture. */
export const NOISE_TEX_SIZE = 256;

/** Maximum simultaneous movers (bots, projectiles, items) tracked per frame by the trail simulation. */
export const MAX_DISTURBERS = 24;

/** Floats per mover: scene `x, y, z`, brush radius scale, entity id, vanish burst radius (m, 0 for none). */
export const DISTURBER_STRIDE = 6;

/** Maximum live bursts (impacts and landings). */
export const MAX_BURSTS = 8;

/** Brushes the simulation reads per step: the movers and the bursts. */
export const MAX_BRUSHES = MAX_DISTURBERS + MAX_BURSTS;

/** Seconds a burst keeps pushing the fog outward. */
export const BURST_SECONDS = 0.25;

/** Height (m) above the ground under which a mover counts as inside the fog layer for a landing. */
export const LANDING_HEIGHT = 0.6;

/** Slowest fall (m/s) into the layer that makes a landing burst. */
export const LANDING_MIN_SPEED = 1.5;

/** Height (m) above the ground under which a vanishing projectile is an impact on the ground. */
export const IMPACT_HEIGHT = 2.5;

/** Radius (m) of the burst a projectile's ground impact leaves. */
export const IMPACT_BURST_RADIUS = 5;

/** Radius (m) of a landing's burst from the fall speed (m/s): a hop clears little, a long fall a wide ring. */
// spec: docs/modern-rendering/fog.md#ground-fog
export const landingBurstRadius = (fallSpeed: number) =>
  Math.min(Math.max(1.4 + 0.22 * fallSpeed, 1.6), 4.5);

/** Raw Torque terrain heights are 11.5 fixed point (`fixedToFloat`, `terrData.h`). */
const HEIGHT_SCALE = 0.03125;

/** Dry-margin sentinel (metres) where no water block covers the terrain square. */
export const DRY_SENTINEL = 100;

/** Height sentinel (metres) for empty terrain squares so the sheet sinks cleanly below view. */
export const EMPTY_HEIGHT = -1e4;

/** Draw order before all water planes (`world-emitters.ts` `BEFORE_WATER_ORDER`). */
const BEFORE_WATER_ORDER = -1;

/** Terrain and water placement handed to the ground fog when a map loads. */
export type GroundFogTerrain = Readonly<{
  emptySquares: readonly number[];
  heights: Uint16Array;
  origin: readonly [number, number];
  squareSize: number;
  waters: readonly GroundFogWater[];
}>;

/** Water block descriptor read from `MapEnvironment.waters`. */
export type GroundFogWater = Readonly<{
  position: readonly [number, number, number];
  scale: readonly [number, number, number];
}>;

/**
 * The `groundFog` lever group: presentation-only tunables for the low-lying ground fog sheet and its GPU disturbance
 * trail simulation (development and debug builds only; INV-LEVERS-001).
 */
// spec: docs/modern-rendering/fog.md#ground-fog
export const groundFogLevers = defineLevers(
  'groundFog',
  {
    cameraFade: {
      cite: 'distance (m) from the camera over which the ground fog fades out so it never clips hard across the near plane',
      number: [1.2, 0, 12, 0.1]
    },
    carveRadius: {
      cite: 'base radius (m) of each bot trail brush in the disturbance simulation (a projectile uses 0.6 of it)',
      number: [0.9, 0.3, 5, 0.05]
    },
    carveSpeed: {
      cite: 'rate (1/s) at which a moving bot carves through the ground fog',
      number: [10, 0.5, 30, 0.5]
    },
    densityScale: {
      cite: 'multiplier over the map look ground fog optical density',
      number: [1, 0, 4, 0.05]
    },
    detailCycle: {
      cite: 'flow-map wisp cycle length in seconds (longer stretches wisps further along disturbance velocity)',
      number: [1.6, 0.3, 5, 0.1]
    },
    detailScale: {
      cite: 'per-pixel flow-map wisp frequency (1/m)',
      number: [0.06, 0.01, 1, 0.01]
    },
    detailStrength: {
      cite: 'per-pixel flow-map wisp modulation strength [0, 1]',
      number: [0.85, 0, 1, 0.02]
    },
    disturbance: {
      cite: 'enable the GPU ping-pong disturbance trail simulation on tiers that support it (high and ultra)',
      flag: true
    },
    edgeSoftness: {
      cite: 'radial fade width (m) at the outer rim of the camera-following fog sheet',
      number: [18, 2, 80, 1]
    },
    enabled: {
      cite: 'master presentation toggle for the low-lying ground fog sheet on opt-in maps',
      flag: true
    },
    flowSpeed: {
      cite: 'shallow-water wave return speed (m/s) in the disturbance simulation',
      number: [1.8, 0.2, 6, 0.1]
    },
    groundSoftness: {
      cite: 'shallow layer depth (m) over which the fog melts smoothly into the ground',
      number: [0.65, 0.02, 2, 0.02]
    },
    heightScale: {
      cite: 'multiplier over the map look ground fog height above terrain',
      number: [1, 0, 4, 0.05]
    },
    ledgeDrape: {
      cite: '8-tap terrain blur radius (m) so the fog drapes gently over slopes instead of stepping sharply',
      number: [0.8, 0, 4, 0.1]
    },
    morphSpeed: {
      cite: 'cross-wind second noise layer speed so fog hills morph instead of only sliding',
      number: [0.12, 0, 1, 0.01]
    },
    radius: {
      cite: 'half-size (m) of the camera-following ground fog sheet window',
      number: [36, 12, 240, 2]
    },
    refillSpeed: {
      cite: 'exponential healing rate (1/s) returning carved trails back to rest height',
      number: [0.25, 0.05, 3, 0.05]
    },
    streak: {
      cite: 'advection strength smearing fog hills along disturbance flow velocity',
      number: [0.6, 0, 2, 0.05]
    },
    vorticity: {
      cite: 'vorticity confinement strength keeping swirling eddies alive behind moving bots',
      number: [0.8, 0, 4, 0.1]
    },
    wakeLift: {
      cite: 'rim pile-up factor lifting fog along the gradient of carved trails',
      number: [0.25, 0, 2, 0.05]
    },
    waterFade: {
      cite: 'height margin (m) above a water surface over which ground fog fades in from zero',
      number: [0.55, 0.05, 4, 0.05]
    }
  },
  {
    scope: 'presentation',
    source:
      'apps/game/src/render-kit/stack/features/volumetrics/ground-fog-params.ts'
  }
);

/** The live `groundFog` tuning: the levers write it, the feature reads it once a frame. */
export type GroundFogTuning = {
  -readonly [
    K in keyof typeof groundFogLevers.defaults
  ]: (typeof groundFogLevers.defaults)[K];
};

/** The one live ground fog tuning record (development and debug builds write it through the levers). */
export const groundFogTuning: GroundFogTuning = {
  ...groundFogLevers.defaults
};

/** Snaps a world coordinate to an integer texel cell so the camera-following sheet never swims. */
export const snapGridCell = (coord: number, texel: number) =>
  Math.round(coord / Math.max(texel, 1e-4));

/**
 * Fake-volume optical thickness for a view ray crossing a fog slab of thickness `layer` with downward ray component
 * `descent = max(-dir.y, 0.18)` and distance `rayLen` to the scene depth behind the fog top.
 *
 * Density ramps linearly from 0 at the fog top to 1 at the base (`integral = 0.5 * t^2 * descent / slab`), with `t`
 * clamped at `tBase = slab / descent` so rays exiting an island edge over distant water never explode to opaque.
 */
// spec: docs/modern-rendering/fog.md#ground-fog
export const groundFogThickness = (
  rayLen: number,
  descent: number,
  layer: number
) => {
  const d = Math.max(descent, 0.18);
  const slab = Math.max(layer, 0.001);
  const tBase = slab / d;
  const t = Math.min(Math.max(rayLen, 0), tBase);

  return (t * t * d) / (slab * 2);
};

/**
 * Computes the fog sheet's `renderOrder` against the map's water planes (`translucent-order.ts`).
 * Dry-land fog sits above the water plane (`fogY`), so when the eye is above water it draws after the water planes
 * (`2 * waterCount + 1`), and when the eye is submerged below water it draws before them (`-1`).
 */
// spec: docs/modern-rendering/fog.md#ground-fog
export const groundFogRenderOrder = (
  tree: TranslucentTree,
  waterCount: number,
  eyeY: number,
  fogY: number
) => {
  if (waterCount === 0) return 1;

  const before = watersBefore(tree, waterCount, eyeY, fogY);

  if (before === 0) return BEFORE_WATER_ORDER;
  if (before < waterCount) return 2 * before - 1;

  return 2 * waterCount + 1;
};

/**
 * Packs a 256×256 terrain block's heights (R, metres) and dry margin above water (G, metres) into interleaved RG
 * floats. Texels under a water surface have `G <= 0`, empty squares have `R = EMPTY_HEIGHT, G = -DRY_SENTINEL`, and
 * dry land outside water blocks has `G = DRY_SENTINEL`.
 */
// spec: docs/modern-rendering/fog.md#ground-fog
export const buildTerrainHeightDryField = (terrain: GroundFogTerrain) => {
  const side = TERRAIN_BLOCK_SQUARES;
  const holes = emptySquareMask(terrain.emptySquares);
  const regions = terrain.waters.map((water) =>
    fluidRegion(water.position, water.scale)
  );
  const out = new Float32Array(side * side * 2);
  const [originX, originY] = terrain.origin;
  const { heights, squareSize } = terrain;

  for (let row = 0; row < side; row += 1) {
    const torqueY = originY + row * squareSize;
    const fluidY = torqueY + FLUID_SPACE_OFFSET;

    for (let col = 0; col < side; col += 1) {
      const index = row * side + col;
      const offset = index * 2;

      if (holes[index] === 1) {
        out[offset] = EMPTY_HEIGHT;
        out[offset + 1] = -DRY_SENTINEL;
        continue;
      }

      const height = (heights[index] ?? 0) * HEIGHT_SCALE;
      const torqueX = originX + col * squareSize;
      const fluidX = torqueX + FLUID_SPACE_OFFSET;
      let dryMargin = DRY_SENTINEL;

      for (const region of regions) {
        if (
          fluidX >= region.x0 &&
          fluidX <= region.x0 + region.sizeX &&
          fluidY >= region.y0 &&
          fluidY <= region.y0 + region.sizeY
        ) {
          const margin = height - region.surfaceZ;

          if (margin < dryMargin) dryMargin = margin;
        }
      }

      out[offset] = height;
      out[offset + 1] = dryMargin;
    }
  }

  return out;
};

/** Integer hash in `[0, 1]` for periodic lattice coordinates. */
const latticeHash = (ix: number, iy: number, period: number, seed: number) => {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h =
    Math.imul(x, 374_761_393) ^
    Math.imul(y, 668_265_263) ^
    Math.imul(seed, 1_274_126_177);

  h = Math.imul(h ^ (h >>> 13), 1_274_126_177);

  return ((h ^ (h >>> 16)) >>> 0) / 4_294_967_295;
};

/** Periodic bilinear smooth value noise at `(u, v)` in `[0, 1)^2` with integer `period`. */
const periodicNoise = (u: number, v: number, period: number, seed: number) => {
  const fx = u * period;
  const fy = v * period;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const v00 = latticeHash(x0, y0, period, seed);
  const v10 = latticeHash(x0 + 1, y0, period, seed);
  const v01 = latticeHash(x0, y0 + 1, period, seed);
  const v11 = latticeHash(x0 + 1, y0 + 1, period, seed);
  const a = v00 + (v10 - v00) * sx;
  const b = v01 + (v11 - v01) * sx;

  return a + (b - a) * sy;
};

/**
 * Generates a deterministic, seamless tileable 2D fBm noise texture (`Uint8Array`, `size * size`) normalized across
 * the full `[0, 255]` range. Used for fog hills, slow coverage patches and per-pixel flow-map wisps.
 */
// spec: docs/modern-rendering/fog.md#ground-fog
export const generateSeamlessNoise = (size = NOISE_TEX_SIZE) => {
  const raw = new Float32Array(size * size);
  let minVal = Number.POSITIVE_INFINITY;
  let maxVal = Number.NEGATIVE_INFINITY;

  for (let y = 0; y < size; y += 1) {
    const v = y / size;

    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const n =
        periodicNoise(u, v, 4, 17) * 0.5 +
        periodicNoise(u, v, 8, 53) * 0.28 +
        periodicNoise(u, v, 16, 97) * 0.14 +
        periodicNoise(u, v, 32, 193) * 0.08;

      raw[y * size + x] = n;
      if (n < minVal) minVal = n;
      if (n > maxVal) maxVal = n;
    }
  }

  const pixels = new Uint8Array(size * size);
  const invRange = 1 / Math.max(maxVal - minVal, 1e-6);

  for (let i = 0; i < raw.length; i += 1) {
    const norm = ((raw[i] ?? minVal) - minVal) * invRange;

    pixels[i] = Math.max(0, Math.min(255, Math.round(norm * 255)));
  }

  return pixels;
};
