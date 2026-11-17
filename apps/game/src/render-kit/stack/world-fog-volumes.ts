// The fog volumes' haze, ported from the binary (T-204). Pure functions, no three.js, so the rules run under Bun's test
// runner; `world-fog.ts` builds the shader from the same bands. Coordinates are Torque's: heights are world Z.
//
// Source. `SceneState::setupFog` is `bin:0x5e00f0` (stock `sceneGraph/sceneState.cc:744-828`; `FogVolume` is 0x20 bytes,
// `{visibleDistance, minHeight, maxHeight, percentage, color RGBA}`, the `Sky` fields `fogVolume1..3` at `Sky+0xe4c`,
// `+0xe6c`, `+0xe8c`, `bin:0x60b3f0-0x60b4a0`; `FogBand` is 0x1c bytes, `{isFog, cap, factor, color RGBA}`). It builds
// the bands from the camera's height `camZ` (`SceneState+0x120`) once per frame, and `SceneState::getHazeAndFog` is
// `bin:0x5df920` (stock `sceneState.cc:936-975`) with the same operations as stock. `SceneState::getFog(dist, deltaZ)`
// is `bin:0x5df840`, the terrain fog texture's per-row volume term (`bin:0x5cd890`, stock `sceneGraph.cc:216-285`).
// The fog volumes' colour is never read by any of them (see {@link FOG_VOLUME_COLOUR_USED}).
import type { SkyFogVolume } from './sky-state.ts';

/** One band of volume fog (`FogBand`, `sceneState.h:123`): `cap` is its height, `factor` its haze per unit of distance. */
export type FogBand = {
  /** The band's height: how much of the ray's Z range it covers. */
  readonly cap: number;
  /** Haze per unit of distance inside the band: `1 / (visibleDistance * visFactor) * percentage`, 0 for a gap band. */
  readonly factor: number;
  /** Whether the band is fog (`FogBand::isFog`); a gap band between two volumes only consumes height. */
  readonly isFog: boolean;
};

/** The bands above the camera (`mPosFogBands`) and below it (`mNegFogBands`). */
export type FogBands = {
  readonly negative: readonly FogBand[];
  readonly positive: readonly FogBand[];
};

/** `MaxFogVolumes` (`sky.h`): `Sky::onAdd` reads at most this many (`bin:0x60be60`, `cmp edx, 3`). */
export const MAX_FOG_VOLUMES = 3;

/** Most bands one direction can hold: a gap band and a fog band per volume. */
export const MAX_FOG_BANDS = MAX_FOG_VOLUMES * 2;

/**
 * Whether a volume's `fogVolumeColor` changes any drawn pixel: no. `bin:0x5e00f0` copies it into the bands' colour, and
 * the only readers of a band's colour are `SceneState::getFogs` and the terrain clip bands (`terrRender.cc:478-480`,
 * which read `isFog`), both of which stock uses for the unused `buildFogTextureSpecial`; `bin:0x5df920`, `bin:0x5df840`
 * and the terrain fog texture builder `bin:0x5cd890` (colour from the scene's `mFogColor`, `ColorI(mFogColor)`) never
 * read it. The garbage alphas and RGB 128 in the missions are therefore harmless.
 */
export const FOG_VOLUME_COLOUR_USED = false;

/**
 * Sky's volume count (`Sky::onAdd`, `bin:0x611c4f` and `bin:0x60be60`): volumes are counted from the first until one has a visible
 * distance of -1 or 0, at most three. A volume with zero thickness (`300 150 150`) still counts.
 */
export const countFogVolumes = (
  visibleDistances: readonly number[]
): number => {
  let count = 0;

  while (count < MAX_FOG_VOLUMES) {
    const distance = visibleDistances[count];

    if (distance === undefined || distance === -1 || distance === 0) {
      break;
    }

    count += 1;
  }

  return count;
};

/**
 * `SceneState::setupFog`'s band construction (`bin:0x5e00f0`) for a camera at height `camZ`. `visFactor` is the visible
 * distance modifier (`SceneState+0x138`, `SceneGraph::smVisibleDistanceMod`, 1 for the port).
 */
export const buildFogBands = (
  volumes: readonly SkyFogVolume[],
  camZ: number,
  visFactor = 1
): FogBands => {
  const positive: FogBand[] = [];
  const negative: FogBand[] = [];
  /** The band's haze per unit of distance: `1 / (visibleDistance * visFactor) * percentage` (`bin:0x5e00f0`). */
  const factorOf = (volume: SkyFogVolume) =>
    (1 / (volume.visibleDistance * visFactor)) * volume.percentage;
  let index = 0;

  // The first volume whose top is above the camera (`bin:0x5e00f0`, `camZ < maxHeight`).
  while (index < volumes.length && !(camZ < (volumes[index]?.maxHeight ?? 0))) {
    index += 1;
  }

  let previous = camZ;

  for (; index < volumes.length; index += 1) {
    const volume = volumes[index];

    if (volume === undefined) {
      break;
    }

    if (previous < volume.minHeight) {
      positive.push({
        cap: volume.minHeight - previous,
        factor: 0,
        isFog: false
      });
      previous = volume.minHeight;
    }

    positive.push({
      cap: volume.maxHeight - previous,
      factor: factorOf(volume),
      isFog: true
    });
    previous = volume.maxHeight;
  }

  // The highest volume whose bottom is below the camera (`camZ > minHeight`), then downward.
  index = volumes.length - 1;

  while (index >= 0 && !(camZ > (volumes[index]?.minHeight ?? 0))) {
    index -= 1;
  }

  previous = camZ;

  for (; index >= 0; index -= 1) {
    const volume = volumes[index];

    if (volume === undefined) {
      break;
    }

    if (previous > volume.maxHeight) {
      negative.push({
        cap: previous - volume.maxHeight,
        factor: 0,
        isFog: false
      });
      previous = volume.maxHeight;
    }

    negative.push({
      cap: previous - volume.minHeight,
      factor: factorOf(volume),
      isFog: true
    });
    previous = volume.minHeight;
  }

  return { negative, positive };
};

/** The packed band lists the shader reads and the CPU haze walks: `[cap, factor]` pairs, {@link MAX_FOG_BANDS} each. */
export type PackedFogBands = {
  readonly negative: Float32Array;
  readonly positive: Float32Array;
};

/** A fresh packed storage, every slot a pad (`PAD_CAP`, 0): the haze is the ramp alone until bands are built. */
export const createPackedFogBands = (): PackedFogBands => {
  const packed = {
    negative: new Float32Array(MAX_FOG_BANDS * 2),
    positive: new Float32Array(MAX_FOG_BANDS * 2)
  };

  for (let index = 0; index < MAX_FOG_BANDS; index += 1) {
    packed.negative[index * 2] = PAD_CAP;
    packed.positive[index * 2] = PAD_CAP;
  }

  return packed;
};

/**
 * Writes one band at slot `used` of `list` and returns the next free slot. Module-level and pure, not a closure inside
 * {@link buildFogBandsInto}: a closure that captures `used` costs V8 a closure and a context object on every call
 * (about 100 B, measured by `world-fog-alloc-probe.ts`).
 */
const putBand = (
  list: Float32Array,
  used: number,
  cap: number,
  factor: number
) => {
  list[used * 2] = cap;
  list[used * 2 + 1] = factor;

  return used + 1;
};

/**
 * {@link buildFogBands} and {@link packBands} in one pass, straight into preallocated storage: the same bands, written
 * as `[cap, factor]` pairs (a gap band's factor 0) and padded, with no array or object made. The renderer calls it
 * whenever the camera's height changes (`SceneState::setupFog` runs once per frame, `bin:0x5e00f0`), so it allocates
 * nothing (`docs/best-practices/threejs.md`, "Allocate nothing per frame").
 */
export const buildFogBandsInto = (
  volumes: readonly SkyFogVolume[],
  camZ: number,
  into: PackedFogBands,
  visFactor = 1
) => {
  const count = Math.min(volumes.length, MAX_FOG_VOLUMES);
  let used = 0;
  let index = 0;

  // Up: the first volume whose top is above the camera (`bin:0x5e00f0`, `camZ < maxHeight`).
  while (index < count && !(camZ < (volumes[index]?.maxHeight ?? 0))) {
    index += 1;
  }

  let previous = camZ;

  for (; index < count; index += 1) {
    const volume = volumes[index];

    if (volume === undefined) {
      break;
    }

    if (previous < volume.minHeight) {
      used = putBand(into.positive, used, volume.minHeight - previous, 0);
      previous = volume.minHeight;
    }

    used = putBand(
      into.positive,
      used,
      volume.maxHeight - previous,
      (1 / (volume.visibleDistance * visFactor)) * volume.percentage
    );
    previous = volume.maxHeight;
  }

  for (let slot = used; slot < MAX_FOG_BANDS; slot += 1) {
    into.positive[slot * 2] = PAD_CAP;
    into.positive[slot * 2 + 1] = 0;
  }

  // Down: the highest volume whose bottom is below the camera (`camZ > minHeight`), then downward.
  used = 0;
  index = count - 1;

  while (index >= 0 && !(camZ > (volumes[index]?.minHeight ?? 0))) {
    index -= 1;
  }

  previous = camZ;

  for (; index >= 0; index -= 1) {
    const volume = volumes[index];

    if (volume === undefined) {
      break;
    }

    if (previous > volume.maxHeight) {
      used = putBand(into.negative, used, previous - volume.maxHeight, 0);
      previous = volume.maxHeight;
    }

    used = putBand(
      into.negative,
      used,
      previous - volume.minHeight,
      (1 / (volume.visibleDistance * visFactor)) * volume.percentage
    );
    previous = volume.minHeight;
  }

  for (let slot = used; slot < MAX_FOG_BANDS; slot += 1) {
    into.negative[slot * 2] = PAD_CAP;
    into.negative[slot * 2 + 1] = 0;
  }
};

/** The scene's own ramp (`SceneState::getHaze`, `bin:0x5cd630`): 0 to the fog distance, 1 past the visible distance. */
export type DistanceHaze = (distance: number) => number;

/**
 * The volume term of `SceneState::getHazeAndFog` (`bin:0x5df920`, the band loop; the same loop is `getFog`,
 * `bin:0x5df840`): walks the bands the ray from the camera crosses. `deltaZ` is the point's height minus the camera's;
 * a negative one walks the negative bands.
 */
export const volumeHaze = (
  bands: FogBands,
  distance: number,
  deltaZ: number
) => {
  const list = deltaZ < 0 ? bands.negative : bands.positive;
  let height = Math.abs(deltaZ);
  let remaining = distance;
  let haze = 0;

  for (const band of list) {
    if (height < band.cap) {
      if (band.isFog) {
        haze += remaining * band.factor;
      }

      break;
    }

    const sub = (remaining * band.cap) / height;

    if (band.isFog) {
      haze += sub * band.factor;
    }

    remaining -= sub;
    height -= band.cap;
  }

  return haze;
};

/**
 * `SceneState::getHazeAndFog(dist, deltaZ)` (`bin:0x5df920`): the distance ramp, then the volume term, clamped to 1.
 * Past the visible distance it is 1 before the volumes are read.
 */
export const hazeAndFog = (
  ramp: DistanceHaze,
  bands: FogBands,
  distance: number,
  deltaZ: number
) => {
  const base = ramp(distance);

  if (base >= 1) {
    return 1;
  }

  const haze = base + volumeHaze(bands, distance, deltaZ);

  return haze > 1 ? 1 : haze;
};

/**
 * The band list as the shader reads it: exactly {@link MAX_FOG_BANDS} entries of `[cap, factor]`, unused ones padded
 * with a cap no ray reaches and factor 0, so the shader's fixed loop ends where the CPU loop does (`break` on
 * `height < cap`). A gap band's factor is 0 (`isFog` false adds nothing).
 */
export const PAD_CAP = 1e30;

/** Packs one direction's bands for the shader: `[cap, factor]` pairs, {@link MAX_FOG_BANDS} of them. */
export const packBands = (
  bands: readonly FogBand[],
  into: Float32Array = new Float32Array(MAX_FOG_BANDS * 2)
) => {
  for (let index = 0; index < MAX_FOG_BANDS; index += 1) {
    const band = bands[index];

    into[index * 2] = band === undefined ? PAD_CAP : band.cap;
    into[index * 2 + 1] = band?.isFog === true ? band.factor : 0;
  }

  return into;
};

/**
 * The shader's algebra on numbers: a fixed number of steps with a `live` flag instead of `break`, masks instead of
 * branches. `world-fog.ts` builds the same expression in TSL; the test holds it equal to {@link volumeHaze}.
 */
export const volumeHazeFixed = (
  packed: { readonly negative: Float32Array; readonly positive: Float32Array },
  distance: number,
  deltaZ: number
) => {
  const list = deltaZ < 0 ? packed.negative : packed.positive;
  let height = Math.abs(deltaZ);
  let remaining = distance;
  let live = true;
  let haze = 0;

  for (let index = 0; index < MAX_FOG_BANDS; index += 1) {
    const cap = list[index * 2] ?? PAD_CAP;
    const factor = list[index * 2 + 1] ?? 0;
    const inside = height < cap;
    const sub = inside ? remaining : (remaining * cap) / height;

    if (live) {
      haze += sub * factor;
    }

    remaining -= sub;
    height -= cap;
    live = live && !inside;
  }

  return haze;
};

/**
 * `SceneState::getHazeAndFog` (`bin:0x5df920`) on the packed bands, the CPU twin of the shader: the distance ramp, then
 * {@link volumeHazeFixed}'s walk, clamped to 1; past the visible distance it is 1 before the volumes are read.
 * Allocation-free, for the per-frame consumers that cull and fade by it (statics, projected shadows).
 */
export const hazeAndFogPacked = (
  ramp: DistanceHaze,
  packed: PackedFogBands,
  distance: number,
  deltaZ: number
) => {
  const base = ramp(distance);

  if (base >= 1) {
    return 1;
  }

  const haze = base + volumeHazeFixed(packed, distance, deltaZ);

  return haze > 1 ? 1 : haze;
};
