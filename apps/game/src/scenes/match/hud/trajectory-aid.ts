// The trajectory aid (`GuiTrajectoryHud`, T-156): the dots the original draws along the mounted weapon's predicted path,
// up to the room's ceiling. The path is the simulation's (`packages/sim/src/trajectory.rs`, ported from `FUN_004e7830` at
// `bin:0x4e7830`); this file only draws it, as one instanced draw call whose vertex shader orients and places every dot.
//
// What the original draws (`bin:0x4e7830`, `0x4e83c0..0x4e84d4` and the dot routine `bin:0x4e7310`): with depth testing on (`GL_LEQUAL`, no depth writes) and
// `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` blending, white, for each sample up to the first whose `cumulative / total` exceeds
// `maxpercent`, a quad of half-extent 1 world unit centred on the sample, textured with the field `reticlebitmap`
// (`./reticle.png`, a 32 x 32 green ring). The quad lies in the local X-Z plane of the orientation `FUN_005a4820` builds from
// the sample's velocity direction: `HYPOTHESIS` that this is stock `MathUtils::createOrientFromDir` (Y along the direction, X
// = direction x up, Z = X x direction), so each dot is a disc perpendicular to the flight. The `spotbitmap` sprite (`reticleSpot.png`) is
// drawn at the path's end when `maxpercent >= 1` (T-172: `bin:0x4e845c`, `TEST AH,0x41; JP` skips only below 1.0; T-156 read `> 1`): a
// 4 x 4 quad (half-extent 2.0, `0x71c7cc`) at the hit point lifted 0.05 along the surface normal (`0x722090`), oriented to the
// normal, the same state as the dots; `reticleSpot.png` is a red ring plus a dot (`docs/research/difficulty-rooms.md`).
import {
  float,
  instanceIndex,
  positionGeometry,
  select,
  storage,
  uniform,
  uv,
  vec3,
  vec4
} from 'three/tsl';
import {
  BufferAttribute,
  CustomBlending,
  DoubleSide,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
  SrcAlphaFactor,
  SRGBColorSpace,
  StorageBufferAttribute,
  ZeroFactor
} from 'three/webgpu';

import { createHudSampler, type HudImage } from './hud-sampler.ts';
import { trajectoryAidParams } from './trajectory-aid-params.ts';

/** The floats of the aid's end record: `hit, x, y, z, nx, ny, nz, 0` (`PATH_END_FLOATS` of `scenes/match/sim/sim-wasm.ts`). */
export const END_FLOATS = 8;

/** The spot's half-extent in world units (`0x71c7cc`, the float `0x40000000`). */
export const SPOT_HALF_SIZE = 2;

/** How far the spot sits off the surface along the normal (`0x722090`, the double `0x3FA999999A000000`). */
export const SPOT_NORMAL_OFFSET = 0.05;

/** Whether the original draws the spot for this ceiling: `bin:0x4e845c` skips it only when `1.0 > maxpercent` (or NaN). */
export const spotDrawn = (ceiling: number) => ceiling >= 1;

/** Floats per sample (`SAMPLE_FLOATS` of `packages/sim/src/trajectory.rs`): `x, y, z, fraction, dx, dy, dz, 0`. */
export const SAMPLE_FLOATS = 8;

/** The most samples the original keeps (`CMP EBP, 0x50`, `bin:0x4e7d7d`). */
export const MAX_SAMPLES = 80;

/** Where the fraction sits in a sample. */
const FRACTION = 3;

/**
 * How many of the first `count` samples the original draws for `ceiling` (`TrajectoryHud.maxpercent`): it walks the samples
 * and stops at the first whose fraction exceeds the ceiling (`bin:0x4e83d3..0x4e83e0`, `if (maxpercent < fraction) break`).
 * The fractions rise, so the drawn ones are a prefix.
 */
export const visibleSamples = (
  samples: Float32Array,
  count: number,
  ceiling: number
) => {
  let drawn = 0;

  while (
    drawn < count &&
    (samples[drawn * SAMPLE_FLOATS + FRACTION] ?? Infinity) <= ceiling
  ) {
    drawn += 1;
  }

  return drawn;
};

/**
 * Whether the aid's control is visible for `$pref::TrajectoryMode`: `T` cycles 0 (both), 1 (crosshair only), 2 (trajectory only);
 * mode 1 sets `TrajectoryHud.visible = 0` (`script:base/client/default.bind.cs:344-360`), the others `1`. `FUN_004e7830` draws
 * nothing for an invisible control (the engine skips `onRender`), and its own further conditions (a controlled shape with a
 * ballistic mounted weapon, power at least 0.1, both textures loaded, `bin:0x4e7839..0x4e7934`) are the sim's `trace_path` and
 * the loader's.
 */
export const aidVisible = (trajectoryMode: number) => trajectoryMode !== 1;

/** The ceiling the aid draws up to: the room's, unless the lever sweeps it. */
export const effectiveCeiling = (roomCeiling: number, override: number) =>
  override < 0 ? roomCeiling : override;

/** The aid's mesh and upload: capacity for the original's 80 dots. */
export const createTrajectoryAid = ({
  map,
  spotMap
}: {
  readonly map: HudImage;
  readonly spotMap?: HudImage;
}) => {
  const geometry = new InstancedBufferGeometry();

  // Corners `(+-1, +-1)` as (along X, along Z); the texture runs `u` against Z and `v` against X, as the dot routine's
  // four vertices do (`bin:0x4e7310`: `(0, 1)` at `(-s, +s)`, `(1, 1)` at `(-s, -s)`, `(1, 0)` at `(+s, -s)`, `(0, 0)` at `(+s, +s)`).
  geometry.setAttribute(
    'position',
    new BufferAttribute(
      new Float32Array([-1, 1, 0, -1, -1, 0, 1, -1, 0, 1, 1, 0]),
      3
    )
  );
  geometry.setAttribute(
    'uv',
    new BufferAttribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2)
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);

  // Owned by the match engine; registered on the geometry so its disposer also releases the storage attribute.
  // One more slot than the original's 80 dots: the end marker is the instance right after the last dot (the original draws it after
  // the dot loop, `0x4e8456..0x4e84d4`, so in one instanced draw it is the last instance and draws last, deterministically).
  const sampleArray = new Float32Array((MAX_SAMPLES + 1) * SAMPLE_FLOATS);
  const samplesBuffer = new StorageBufferAttribute(sampleArray, 1);

  geometry.setAttribute('aidSamples', samplesBuffer);
  geometry.instanceCount = 0;

  // The original modulates the texel with white in its 8-bit framebuffer (`glColor4f(1,1,1,1)`, `GL_MODULATE`, `bin:0x4e7310`,
  // `0x4e8389..0x4e839e`): the stored colour comes out unchanged. The pipeline encodes linear light to sRGB at the output, so the
  // texture is read as sRGB (decoded to linear) and the encode gives the stored bytes back (T-172: `(234, 18, 18)` came out
  // `(246, 75, 75)` with the raw read).
  const dot = createHudSampler(map, SRGBColorSpace);
  const spot =
    spotMap === undefined
      ? undefined
      : createHudSampler(spotMap, SRGBColorSpace);

  const halfSize = uniform(trajectoryAidParams.halfSize);
  /** The instance that is the end marker, or -1: its slot holds the lifted hit point and the surface normal (in the direction slots). */
  const spotSlot = uniform(-1);
  const opacity = uniform(trajectoryAidParams.opacity);
  const material = new MeshBasicNodeMaterial();
  const samples = storage(
    samplesBuffer,
    'float',
    sampleArray.length
  ).toReadOnly();
  const offset = instanceIndex.mul(SAMPLE_FLOATS);
  // Torque axes: the sample's position and unit velocity direction.
  const centre = vec3(
    samples.element(offset),
    samples.element(offset.add(1)),
    samples.element(offset.add(2))
  );
  const forward = vec3(
    samples.element(offset.add(4)),
    samples.element(offset.add(5)),
    samples.element(offset.add(6))
  );
  // `createOrientFromDir`: X = forward x (0, 0, 1) = (fy, -fx, 0), normalised, or (1, 0, 0) when that is under 0.01 long;
  // Z = X x forward.
  const across = vec3(forward.y, forward.x.negate(), 0);
  const acrossLength = across.length();
  const right = select(
    acrossLength.lessThan(0.01),
    vec3(1, 0, 0),
    across.div(acrossLength.max(0.000_001))
  );
  const up = vec3(
    right.y.mul(forward.z).sub(right.z.mul(forward.y)),
    right.z.mul(forward.x).sub(right.x.mul(forward.z)),
    right.x.mul(forward.y).sub(right.y.mul(forward.x))
  );
  const corner = positionGeometry.xy;
  const isSpot = float(instanceIndex).equal(spotSlot);
  const half = select(isSpot, float(SPOT_HALF_SIZE), halfSize);
  const world = centre
    .add(right.mul(corner.x.mul(half)))
    .add(up.mul(corner.y.mul(half)));
  const dotSample = dot.node.sample(uv());
  const spotSample = (spot ?? dot).node.sample(uv());
  const sample = select(isSpot, spotSample, dotSample);

  // Torque `(x, y, z)` to scene `(x, z, -y)`.
  material.positionNode = vec3(world.x, world.z, world.y.negate());
  material.colorNode = vec4(sample.rgb, sample.a.mul(opacity));
  material.transparent = true;
  // `glEnable(GL_DEPTH_TEST 0xb71)` (`bin:0x4e8329`, the import at `0x901f90` is the enable, `0x901f48` the disable used at the end) with
  // `glDepthFunc(GL_LEQUAL 0x203)` and `glDepthMask(GL_FALSE)` (`0x4e8334..0x4e833f`): the dots are tested against the scene's depth
  // and write none, so terrain, bots and statics hide them (T-172 original frame: the bot covers the marker; T-156 read it as disabled).
  material.depthTest = true;
  material.depthWrite = false;
  material.side = DoubleSide;
  material.fog = false;
  material.toneMapped = false;
  material.blending = CustomBlending;
  material.blendSrc = SrcAlphaFactor;
  material.blendDst = OneMinusSrcAlphaFactor;
  // The original framebuffer has no alpha (CreatePixelFormat, bin:0x5c9f30).
  material.blendSrcAlpha = ZeroFactor;
  material.blendDstAlpha = OneFactor;

  /** Whether the last path ended on a hit, the ceiling it was drawn for, and the marker's place (Torque axes). */
  let spotActive = false;
  const spotCentre: [number, number, number] = [0, 0, 0];
  const spotNormal: [number, number, number] = [0, 0, 1];

  const mesh = new Mesh(geometry, material);

  mesh.name = 'trajectoryAid';
  // The positions come from the samples in the vertex shader.
  mesh.frustumCulled = false;
  // After the world and its particles, as the HUD draws after the 3D view.
  mesh.renderOrder = 1000;
  mesh.visible = false;

  /** The dots now drawn. */
  let drawn = 0;

  /**
   * Takes the path of one tick: `count` samples from `path`, drawn up to `ceiling` of the path's length. A path with
   * nothing to draw hides the mesh. It copies the floats and allocates nothing.
   */
  const upload = (
    path: Float32Array,
    count: number,
    ceiling: number,
    end?: Float32Array
  ) => {
    const length = Math.min(count, MAX_SAMPLES);

    // A loop, not `set(subarray(...))`: the view would be a new object on every upload.
    for (let index = 0; index < length * SAMPLE_FLOATS; index += 1) {
      sampleArray[index] = path[index] ?? 0;
    }

    drawn = visibleSamples(sampleArray, length, ceiling);

    // The marker does not depend on the dots: a short shot draws it with none (`0x4e8456..0x4e84d4`); it needs the hit and a
    // ceiling of 1 or more (`0x4e845c`). It takes the slot after the last dot and is the last instance.
    spotActive = spotMap !== undefined && end?.[0] === 1 && spotDrawn(ceiling);
    if (spotActive && end !== undefined) {
      const at = drawn * SAMPLE_FLOATS;

      spotNormal[0] = end[4] ?? 0;
      spotNormal[1] = end[5] ?? 0;
      spotNormal[2] = end[6] ?? 1;
      spotCentre[0] = (end[1] ?? 0) + spotNormal[0] * SPOT_NORMAL_OFFSET;
      spotCentre[1] = (end[2] ?? 0) + spotNormal[1] * SPOT_NORMAL_OFFSET;
      spotCentre[2] = (end[3] ?? 0) + spotNormal[2] * SPOT_NORMAL_OFFSET;
      sampleArray[at] = spotCentre[0];
      sampleArray[at + 1] = spotCentre[1];
      sampleArray[at + 2] = spotCentre[2];
      sampleArray[at + 3] = 0;
      sampleArray[at + 4] = spotNormal[0];
      sampleArray[at + 5] = spotNormal[1];
      sampleArray[at + 6] = spotNormal[2];
      sampleArray[at + 7] = 0;
    }
    spotSlot.value = spotActive ? drawn : -1;
    geometry.instanceCount = drawn + (spotActive ? 1 : 0);
    samplesBuffer.needsUpdate = true;
  };

  /** Applies the levers and the `T` mode each frame: `visible` is the mode's choice (`$pref::TrajectoryMode != 1`). */
  const update = (visible: boolean) => {
    halfSize.value = trajectoryAidParams.halfSize;
    opacity.value = trajectoryAidParams.opacity;
    mesh.visible =
      visible && trajectoryAidParams.show && (drawn > 0 || spotActive);
    if (mesh.visible) {
      if (drawn > 0) dot.use();
      if (spotActive) spot?.use();
    }
  };

  /** The marker as drawn now, for the test seam: whether it shows and its centre and normal in Torque axes. */
  const spotState = () => ({
    centre: [...spotCentre] as [number, number, number],
    normal: [...spotNormal] as [number, number, number],
    visible: mesh.visible && spotActive
  });

  /** The dots drawn now, for the test seam. */
  const count = () => drawn;

  /** The drawn dots' centres in Torque axes, for the test seam (allocates; debug only). */
  const positions = () =>
    Array.from({ length: drawn }, (_, index) => {
      const at = index * SAMPLE_FLOATS;

      return [
        sampleArray[at] ?? 0,
        sampleArray[at + 1] ?? 0,
        sampleArray[at + 2] ?? 0
      ] as const;
    });

  /** Frees the geometry, the material and the two textures it was given (T-390: a match loaded again leaves none on the device). */
  const dispose = () => {
    geometry.dispose();
    material.dispose();
    dot.dispose();
    spot?.dispose();
  };

  return { count, dispose, mesh, positions, spotState, update, upload };
};
