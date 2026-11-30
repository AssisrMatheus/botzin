// The map's static emitters (T-463, emissives.md "The emissive pass" step 3, lighting-shadows.md "Local lights as
// built"): fixed local lights placed at load over the surfaces the emissive decisions say glow and light, the lava
// blocks (`liquid:Lava:*`) and the hot rock terrain layer (`terrain-material:hotrock`) of `world_4`. Derived, never
// painted: the colour is the mean linear colour of the surface texture's texels over the luminance mask, recorded in
// the decision as `glow` and recomputed from the texture by the test; where a lava block shows is where its surface is
// above the terrain; the hot rock's weight is the layer's opacity map. Pure: no three.js, so Bun tests run it.
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
import type { StaticEmitter } from './pool.ts';

import {
  EMISSIVE_DECISIONS,
  glowOfDecision
} from '../emissive/emissive-decisions.ts';

/** Linear luminance over which a texel glows (emissives.md step 3, the lights scene's lava mask): a look value. */
export const GLOW_MASK = 0.35;

/** A surface's glow: its alpha-weighted linear colour above the mask and its covered share of the texture. */
export type Glow = Readonly<{
  colour: readonly [number, number, number];
  share: number;
}>;

/** sRGB byte to linear (IEC 61966-2-1). */
const linear = (byte: number) => {
  const c = byte / 255;

  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

/** The glow of a decoded RGBA8 image (sRGB bytes): its texels over the mask, their mean linear colour and share. */
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
export const glowOf = (
  rgba: Uint8Array | Uint8ClampedArray,
  mask = GLOW_MASK
): Glow => {
  let r = 0;
  let g = 0;
  let b = 0;
  let coverage = 0;
  const texels = Math.floor(rgba.length / 4);

  for (let at = 0; at < texels * 4; at += 4) {
    const lr = linear(rgba[at] ?? 0);
    const lg = linear(rgba[at + 1] ?? 0);
    const lb = linear(rgba[at + 2] ?? 0);

    if (0.2126 * lr + 0.7152 * lg + 0.0722 * lb < mask) continue;
    const alpha = (rgba[at + 3] ?? 0) / 255;

    r += lr * alpha;
    g += lg * alpha;
    b += lb * alpha;
    coverage += alpha;
  }

  return coverage === 0
    ? { colour: [0, 0, 0], share: 0 }
    : {
        colour: [r / coverage, g / coverage, b / coverage],
        share: coverage / Math.max(1, texels)
      };
};

/** Torque `(x, y)` to the terrain height under it (`interior-ambient.ts` `terrainHeightAt`, periodic block). */
export type HeightAt = (x: number, y: number) => number;

/** Where the emitters go: their grid step, the light's reach over that step, and the lift above the surface (look values). */
export const STATIC_EMITTER_LAYOUT = {
  /** Metres from the surface to the light: it lights the shore and the rock around, not only the surface below. */
  lift: 2,
  /** The light's cutoff over the step: neighbouring lights overlap, so the lit ground has no gaps. */
  reach: 1.5,
  /** Metres between lights. */
  step: 32
} as const;

/** One liquid block as the mission places it (`WaterBlock` `position`, `scale`, `liquidType`, `surfaceTexture`). */
export type LiquidBlock = Readonly<{
  liquidType: string;
  position: readonly [number, number, number];
  scale: readonly [number, number, number];
  /** The mission's `surfaceTexture` path (`~/data/textures/lavapool`), which the decision row names. */
  surfaceTexture: string;
}>;

/** Torque (x, y, z) to scene axes (x, z, -y). */
const toScene = (x: number, y: number, z: number) => [x, z, -y] as const;

/**
 * The lava's emitters: a grid of {@link STATIC_EMITTER_LAYOUT} `step` over each `Lava` block, one light per cell whose
 * centre has the block's surface (`position.z + scale.z`, `fluidSupport.cc:365` as `water-depth.ts` reads it) above the
 * terrain, at intensity 1 (the light's gain is the `localLights.gain` lever) and the lava's glow colour.
 */
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
export const lavaEmittersOf = (
  blocks: readonly LiquidBlock[],
  heightAt: HeightAt,
  glow: Glow,
  layout = STATIC_EMITTER_LAYOUT
): StaticEmitter[] => {
  const emitters: StaticEmitter[] = [];

  for (const block of blocks) {
    if (block.liquidType !== 'Lava') continue;

    const surface = block.position[2] + block.scale[2];
    const columns = Math.max(1, Math.round(block.scale[0] / layout.step));
    const rows = Math.max(1, Math.round(block.scale[1] / layout.step));
    const dx = block.scale[0] / columns;
    const dy = block.scale[1] / rows;

    for (let j = 0; j < rows; j += 1) {
      for (let i = 0; i < columns; i += 1) {
        const x = block.position[0] + dx * (i + 0.5);
        const y = block.position[1] + dy * (j + 0.5);

        if (surface <= heightAt(x, y)) continue;
        emitters.push({
          colour: glow.colour,
          cutoff: Math.max(dx, dy) * layout.reach,
          intensity: 1,
          position: toScene(x, y, surface + layout.lift),
          source: liquidRowOf(block)
        });
      }
    }
  }

  return emitters;
};

/** The terrain block's layer the hot rock emitters read. */
export type GlowLayer = Readonly<{
  /** The layer's opacity map, 256 x 256 bytes, row-major (`TerrainData.alphaMaps`). */
  alpha: Uint8Array;
  /** Torque (x, y) of the block's south-west corner. */
  origin: readonly [number, number];
  /** Metres per square. */
  squareSize: number;
}>;

/** The terrain block's side in squares (`TerrainBlock::BlockSize`). */
const BLOCK_SQUARES = 256;

/** The least mean layer opacity a cell must have for a light (half: the cell is mostly that layer). */
export const GLOW_LAYER_FLOOR = 0.5;

/**
 * The hot rock's emitters: a grid of `step` over the terrain block, one light per cell whose mean layer opacity is at
 * least {@link GLOW_LAYER_FLOOR}, on the ground plus the lift. Its intensity is that opacity times the glowing share of
 * its texture over the lava's (`relative`): a hot rock cell gives off what its glowing texels give, measured against the
 * lava's intensity 1.
 */
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
export const layerEmittersOf = (
  layer: GlowLayer,
  heightAt: HeightAt,
  glow: Glow,
  relative: number,
  source: string,
  layout = STATIC_EMITTER_LAYOUT
): StaticEmitter[] => {
  const emitters: StaticEmitter[] = [];
  const side = BLOCK_SQUARES * layer.squareSize;
  const cells = Math.max(1, Math.round(side / layout.step));
  const squaresPerCell = BLOCK_SQUARES / cells;
  const cellSize = side / cells;

  for (let cy = 0; cy < cells; cy += 1) {
    for (let cx = 0; cx < cells; cx += 1) {
      const x0 = Math.floor(cx * squaresPerCell);
      const x1 = Math.floor((cx + 1) * squaresPerCell);
      const y0 = Math.floor(cy * squaresPerCell);
      const y1 = Math.floor((cy + 1) * squaresPerCell);
      let sum = 0;

      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          sum += layer.alpha[sy * BLOCK_SQUARES + sx] ?? 0;
        }
      }

      const weight = sum / (255 * Math.max(1, (x1 - x0) * (y1 - y0)));

      if (weight < GLOW_LAYER_FLOOR) continue;

      const x = layer.origin[0] + cellSize * (cx + 0.5);
      const y = layer.origin[1] + cellSize * (cy + 0.5);

      emitters.push({
        colour: glow.colour,
        cutoff: cellSize * layout.reach,
        intensity: weight * relative,
        position: toScene(x, y, heightAt(x, y) + layout.lift),
        source
      });
    }
  }

  return emitters;
};

/**
 * The decision row of a liquid block: `liquid:<type>:<texture>` with the mission's `~/` path (the scan's form); the
 * environment reader drops the `~/` (`map-environment.ts`).
 */
export const liquidRowOf = (block: LiquidBlock) =>
  `liquid:${block.liquidType}:${block.surfaceTexture.startsWith('~/') ? '' : '~/'}${block.surfaceTexture}`;

/** Whether a decision feeds the local lights and has a recorded glow. */
const lightingGlow = (id: string) =>
  EMISSIVE_DECISIONS[id]?.consumers.includes('local-light') === true
    ? glowOfDecision(id)
    : undefined;

/** Alpha-weighted linear colour and coverage of the panel's visible advertise.png texels. */
// spec: docs/modern-rendering/emissives.md#outdoor-panel
const SHAPE_GLOWS: Readonly<Partial<Record<string, Glow>>> = {
  'shape-material:scene/outdoor.glb#advertise': {
    colour: [0.18676599, 0.39973058, 0.04449534],
    share: 0.07865229587928971
  }
};

/**
 * A self-lit sign's light (T-517 Part F look values): cutoff over the face diagonal, and intensity over the texture's
 * lit share, independent of the face's area so a 45 m panel tints only the structure beside it.
 */
// spec: docs/modern-rendering/emissives.md#outdoor-panel
export const SIGN_LIGHT = { gain: 2, reach: 0.55 } as const;

/** Whether a static emitter comes from a self-lit shape sign (excluded from fog-volume lamp scatter, T-517 Part F). */
export const isSignEmitter = (source: string) =>
  source.startsWith('shape-material:');

/** Turns a shape material's recorded glow and world-space bounds into a restrained local light around the panel frame. */
// spec: docs/modern-rendering/emissives.md#outdoor-panel
export const shapeEmitterOf = (
  source: string,
  position: StaticEmitter['position'],
  span: number
): StaticEmitter | undefined => {
  const glow = SHAPE_GLOWS[source];

  if (glow === undefined || span <= 0) return undefined;

  // T-517 Part F: under linear 1/d local-light decay (`localLights.decay = 1`), area-scaled `pi * r^2 * share`
  // (~124 at span 45 m) cast an unshadowed green floodlight across world_1, iceland and world_5 at high/ultra only.
  // Keep a floating sign's light tight to its own frame so nearby structure catches a subtle tint without dyeing bots
  // or terrain.
  return {
    colour: glow.colour,
    cutoff: span * SIGN_LIGHT.reach,
    intensity: glow.share * SIGN_LIGHT.gain,
    position,
    source
  };
};

/** The map data the static emitters are placed from. */
export type MapEmitterInputs = Readonly<{
  heightAt: HeightAt;
  liquids: readonly LiquidBlock[];
  terrain: Readonly<{
    alphaMaps: readonly Uint8Array[];
    /** Material paths in layer order (`TerrainData.materials`, `base/data/terrains/hotrock`). */
    materials: readonly string[];
    origin: readonly [number, number];
    squareSize: number;
  }>;
}>;

/**
 * Every static emitter of a map, from its decisions: the lava blocks whose `liquid:<type>:<texture>` row feeds the local
 * lights, and the terrain layers whose `terrain-material:<name>` row does, the latter at their glowing share over the
 * lava's (`world_4`: hot rock 0.0099 against lava 0.0260). A map with neither has none.
 */
// spec: docs/modern-rendering/lighting-shadows.md#local-lights-as-built-t-463
export const mapEmittersOf = (inputs: MapEmitterInputs): StaticEmitter[] => {
  const emitters: StaticEmitter[] = [];
  let reference: Glow | undefined;

  for (const block of inputs.liquids) {
    const glow = lightingGlow(liquidRowOf(block));

    if (glow === undefined) continue;
    reference ??= glow;
    emitters.push(...lavaEmittersOf([block], inputs.heightAt, glow));
  }

  for (const [layer, path] of inputs.terrain.materials.entries()) {
    const name = path.split('/').pop() ?? path;
    const id = `terrain-material:${name}`;
    const glow = lightingGlow(id);
    const alpha = inputs.terrain.alphaMaps[layer];

    if (glow === undefined || alpha === undefined) continue;

    // The lava's glow is the reference of intensity 1; a map without lava measures the layer against itself.
    const base =
      reference ??
      glowOfDecision('liquid:Lava:~/data/textures/lavapool') ??
      glow;

    emitters.push(
      ...layerEmittersOf(
        {
          alpha,
          origin: inputs.terrain.origin,
          squareSize: inputs.terrain.squareSize
        },
        inputs.heightAt,
        glow,
        base.share > 0 ? glow.share / base.share : 1,
        id
      )
    );
  }

  return emitters;
};
