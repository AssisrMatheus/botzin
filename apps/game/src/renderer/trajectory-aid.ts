// The trajectory aid (`GuiTrajectoryHud`, T-156): the dots the original draws along the mounted weapon's predicted path,
// up to the room's ceiling. The path is the simulation's (`packages/sim/src/trajectory.rs`, ported from `FUN_004e7830` at
// `bin:0x4e7830`); this file only draws it, as one instanced draw call whose vertex shader orients and places every dot.
//
// What the original draws (`bin:0x4e7830`, `0x4e83c0..0x4e84d4` and the dot routine `bin:0x4e7310`): with depth testing off and
// `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA` blending, white, for each sample up to the first whose `cumulative / total` exceeds
// `maxpercent`, a quad of half-extent 1 world unit centred on the sample, textured with the field `reticlebitmap`
// (`./reticle.png`, a 32 x 32 green ring). The quad lies in the local X-Z plane of the orientation `FUN_005a4820` builds from
// the sample's velocity direction: `HYPOTHESIS` that this is stock `MathUtils::createOrientFromDir` (Y along the direction, X
// = direction x up, Z = X x direction), so each dot is a disc perpendicular to the flight. The `spotbitmap` sprite (`reticleSpot.png`) is
// drawn only when `maxpercent > 1`, which no room gives (`docs/research/difficulty-rooms.md`, row 3), so it is not drawn.
import {
  instanceIndex,
  positionGeometry,
  select,
  storage,
  texture,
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
  NoColorSpace,
  OneMinusSrcAlphaFactor,
  SrcAlphaFactor,
  StorageBufferAttribute,
  type Texture
} from 'three/webgpu';

import { trajectoryAidParams } from './trajectory-aid-params.ts';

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

/** The ceiling the aid draws up to: the room's, unless the lever sweeps it. */
export const effectiveCeiling = (roomCeiling: number, override: number) =>
  override < 0 ? roomCeiling : override;

/** The aid's mesh and upload: capacity for the original's 80 dots. */
export const createTrajectoryAid = ({ map }: { readonly map: Texture }) => {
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
  const sampleArray = new Float32Array(MAX_SAMPLES * SAMPLE_FLOATS);
  const samplesBuffer = new StorageBufferAttribute(sampleArray, 1);

  geometry.setAttribute('aidSamples', samplesBuffer);
  geometry.instanceCount = 0;

  map.flipY = false;
  map.colorSpace = NoColorSpace;

  const halfSize = uniform(trajectoryAidParams.halfSize);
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
  const world = centre
    .add(right.mul(corner.x.mul(halfSize)))
    .add(up.mul(corner.y.mul(halfSize)));
  const sample = texture(map, uv());

  // Torque `(x, y, z)` to scene `(x, z, -y)`.
  material.positionNode = vec3(world.x, world.z, world.y.negate());
  material.colorNode = vec4(sample.rgb, sample.a.mul(opacity));
  material.transparent = true;
  // `GL_DEPTH_TEST` is disabled for the dots (`bin:0x4e8329`, glDisable(0xb71)), so they draw over the world.
  material.depthTest = false;
  material.depthWrite = false;
  material.side = DoubleSide;
  material.fog = false;
  material.toneMapped = false;
  material.blending = CustomBlending;
  material.blendSrc = SrcAlphaFactor;
  material.blendDst = OneMinusSrcAlphaFactor;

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
  const upload = (path: Float32Array, count: number, ceiling: number) => {
    const length = Math.min(count, MAX_SAMPLES);

    sampleArray.set(path.subarray(0, length * SAMPLE_FLOATS));
    drawn = visibleSamples(sampleArray, length, ceiling);
    geometry.instanceCount = drawn;
    samplesBuffer.needsUpdate = true;
  };

  /** Applies the levers and the `T` mode each frame: `visible` is the mode's choice (`$pref::TrajectoryMode != 1`). */
  const update = (visible: boolean) => {
    halfSize.value = trajectoryAidParams.halfSize;
    opacity.value = trajectoryAidParams.opacity;
    mesh.visible = visible && trajectoryAidParams.show && drawn > 0;
  };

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

  /** Frees the geometry and material; the texture belongs to the loader. */
  const dispose = () => {
    geometry.dispose();
    material.dispose();
  };

  return { count, dispose, mesh, positions, update, upload };
};
