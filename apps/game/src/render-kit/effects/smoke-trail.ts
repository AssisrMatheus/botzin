import { PARTICLE_RECORD_FLOATS } from '@botzin/movie/movie-wasm';
// The dirigible's smoke trail (T-110): the engines' particle emitters, driven from the movie's pose, drawn as one
// instanced draw call. The particle rules (`ParticleEmitter`, `PEngine`) are Rust (`packages/movie`, `particles.rs`, the
// stock `particleEngine.cc`); this file feeds them and draws their records.
//
// Emission follows `Actor::advanceTime`'s emitter loop (`bin:0x472900`, the same as `ShapeBase::updateImageAnimation`'s,
// `vendor/tge14/$HWNDPARENT/engine/game/shapeImage.cc:1779`): for each enabled slot whose emitter exists, take the slot's
// node transform in the world, its position and its Y axis, and emit from the last position to this one over the
// frame's whole milliseconds, `(U32)(dt * 1000)`. Then the emitter ages and moves its particles by the same milliseconds
// (`ParticleEmitter::advanceTime`, which runs after the actor's in the process list: HYPOTHESIS from the order the
// engine appends emitters).
//
// Drawing follows `ParticleEmitter::renderObject` (`particleEngine.cc:910`, `renderBillboardParticle` `:1020`): a quad
// of `size / 2` half-width facing the camera, spun by `spinSpeed * age`, its texture modulated by the particle colour,
// blended `GL_SRC_ALPHA, GL_ONE` when `useInvAlpha` is 0 (`:972`), no depth write, the depth test on, no fog. The engine
// sorts particles back to front; an additive blend does not depend on the order, so the port does not sort.
import {
  cameraWorldMatrix,
  cos,
  instanceIndex,
  positionGeometry,
  sin,
  sRGBTransferEOTF,
  storage,
  texture,
  uv,
  varying,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  AdditiveBlending,
  BufferAttribute,
  CustomBlending,
  DoubleSide,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  NoColorSpace,
  type Node,
  OneFactor,
  OneMinusSrcAlphaFactor,
  SrcAlphaFactor,
  StorageBufferAttribute,
  type Texture,
  ZeroFactor
} from 'three/webgpu';

import { markModernFog } from '../stack/world-fog-layers-node.ts';

/** An actor pose in Torque axes (`MoviePose`). */
export type ActorPose = {
  readonly position: readonly [number, number, number];
  readonly rotation: readonly number[];
};

/** Where a slot emits from: the node's world position and its Y axis. */
export type Emission = {
  readonly axis: [number, number, number];
  readonly point: [number, number, number];
};

/** A node's transform in the shape's own space, Torque axes: a row-major rotation and a position. */
export type EngineNode = {
  readonly position: readonly [number, number, number];
  /** `m[row * 3 + column]`, `v' = m v`. */
  readonly rotation: readonly number[];
};

/** The Rust emitters as the renderer uses them. */
export type ParticleRule = {
  readonly advance: (ms: number) => void;
  readonly dispose: () => void;
  readonly emit: (
    slot: number,
    point: readonly [number, number, number],
    axis: readonly [number, number, number],
    velocity: readonly [number, number, number],
    ms: number
  ) => void;
  readonly records: () => Float32Array;
  /** Copies the records into `target` and returns how many are live: no view per call (T-329); taken when present. */
  readonly recordsInto?: (target: Float32Array) => number;
  readonly reset: () => void;
};

/** `m[row][column]` of a flat row-major matrix, 0 when absent. */
const at = (matrix: readonly number[], row: number, column: number) =>
  matrix[row * 3 + column] ?? 0;

/**
 * The node's transform in the world, `pose * node` (the engine's `getRenderTransform() * nodeTransform`, `bin:0x472900`):
 * the position is `R p_node + p_pose` and the axis the node's Y column through the actor's rotation. Written into
 * `target`, so a frame allocates nothing.
 */
export const engineEmission = (
  pose: ActorPose,
  node: EngineNode,
  target: Emission
) => {
  const nx = node.position[0];
  const ny = node.position[1];
  const nz = node.position[2];
  const axisX = at(node.rotation, 0, 1);
  const axisY = at(node.rotation, 1, 1);
  const axisZ = at(node.rotation, 2, 1);

  for (let row = 0; row < 3; row += 1) {
    const r0 = at(pose.rotation, row, 0);
    const r1 = at(pose.rotation, row, 1);
    const r2 = at(pose.rotation, row, 2);

    target.point[row] = r0 * nx + r1 * ny + r2 * nz + (pose.position[row] ?? 0);
    target.axis[row] = r0 * axisX + r1 * axisY + r2 * axisZ;
  }

  return target;
};

/** Milliseconds per simulation step: a long frame is split so the emitter sees the movement in pieces (a frame in the original is one). */
const STEP_MS = 32;

/** Longest a trail can hold a particle (`lifetimeMS + lifetimeVarianceMS` plus a margin), the span replayed after a rewind. */
const REPLAY_MS = 3300;

/** The velocity passed to the emitter: `inheritedVelFactor` is 0 for the dirigible's particles, so it does not matter. */
const NO_VELOCITY = [0, 0, 0] as const;

/**
 * Drives the emitters from the movie. `pose(ms)` gives the actor's pose that many milliseconds after playback began,
 * `nodes[slot]` the slot's node, and `enabledAtMs[slot]` the movie time its `enableEmitter(slot, true)` script key runs.
 */
export const createTrailDriver = ({
  enabledAtMs,
  nodes,
  pose,
  rule
}: {
  readonly enabledAtMs: readonly number[];
  readonly nodes: readonly EngineNode[];
  readonly pose: (ms: number) => ActorPose | Error;
  readonly rule: ParticleRule;
}) => {
  /** The simulated time in whole milliseconds since playback began; -1 before the first step (a number, never null). */
  let simulated = -1;
  const emission: Emission = { axis: [0, 0, 0], point: [0, 0, 0] };
  let failure: Error | undefined;

  /** One engine frame of `ms` ending at `now`: every enabled slot emits, then the particles age. */
  const frame = (now: number, ms: number) => {
    const actor = pose(now);

    if (actor instanceof Error) {
      failure = actor;
    } else {
      for (let slot = 0; slot < nodes.length; slot += 1) {
        const node = nodes[slot];

        if (node !== undefined && now >= (enabledAtMs[slot] ?? Infinity)) {
          engineEmission(actor, node, emission);
          rule.emit(slot, emission.point, emission.axis, NO_VELOCITY, ms);
        }
      }
    }
    rule.advance(ms);
  };

  /**
   * Brings the trail to `elapsedMs` of movie time. A time before the simulated one, or more than the replay span
   * ahead, restarts the emitters at `elapsedMs` minus the span (a capture holding the scene at a time).
   */
  const advanceTarget = (target: number) => {
    if (simulated < 0 || target < simulated || target - simulated > REPLAY_MS) {
      rule.reset();
      simulated = Math.max(0, target - REPLAY_MS);
    }
    while (simulated < target) {
      const ms = Math.min(STEP_MS, target - simulated);

      simulated += ms;
      frame(simulated, ms);
    }
  };

  /** {@link advanceTarget} for a time in milliseconds. */
  const advanceTo = (elapsedMs: number) => {
    advanceTarget(Math.max(0, Math.floor(elapsedMs)));
  };

  /**
   * {@link advanceTo} reading the time from `cell[0]` (milliseconds): a caller that keeps its clock in a typed array passes no boxed
   * number per frame (T-328, T-329).
   */
  const advanceToCell = (cell: Float64Array) => {
    advanceTarget(Math.max(0, Math.floor(cell[0] ?? 0)));
  };

  /** The last pose error, so a failing movie shows in a test instead of freezing the trail. */
  const lastFailure = () => failure;

  return { advanceTo, advanceToCell, failure: lastFailure };
};

/** The mesh and its upload: `capacity` instances of one quad. */
export const createSmokeMesh = ({
  capacity,
  map,
  useInverseAlpha
}: {
  readonly capacity: number;
  readonly map: Texture;
  readonly useInverseAlpha: boolean;
}) => {
  const geometry = new InstancedBufferGeometry();

  // A quad of corners `(+-1, +-1)`; texture `(0, 1)` at the lower left (`renderBillboardParticle`, `:1050`).
  geometry.setAttribute(
    'position',
    new BufferAttribute(
      new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
      3
    )
  );
  geometry.setAttribute(
    'uv',
    new BufferAttribute(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), 2)
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);

  // Scene objects (and this buffer) are owned by the match engine across match restarts. Register it on the
  // geometry so r186's geometry disposer also releases the storage attribute when the engine is disposed.
  const recordArray = new Float32Array(capacity * PARTICLE_RECORD_FLOATS);
  const recordsBuffer = new StorageBufferAttribute(recordArray, 1);

  geometry.setAttribute('particleRecords', recordsBuffer);
  geometry.instanceCount = 0;

  map.flipY = false;
  map.colorSpace = NoColorSpace;

  const material = new MeshBasicNodeMaterial();
  const recordsNode = storage(
    recordsBuffer,
    'float',
    recordArray.length
  ).toReadOnly();
  const offset = instanceIndex.mul(PARTICLE_RECORD_FLOATS);
  const center = vec3(
    recordsNode.element(offset),
    recordsNode.element(offset.add(2)),
    recordsNode.element(offset.add(1)).negate()
  );
  const shape = vec2(
    recordsNode.element(offset.add(3)).mul(0.5),
    recordsNode.element(offset.add(8))
  );
  const tint = varying(
    vec4(
      recordsNode.element(offset.add(4)),
      recordsNode.element(offset.add(5)),
      recordsNode.element(offset.add(6)),
      recordsNode.element(offset.add(7))
    )
  );
  const sample = texture(map, uv());
  // The camera's right and up axes in the world: its world matrix applied to (1, 0, 0) and (0, 1, 0).
  const right = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz;
  const up = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz;
  const corner = positionGeometry.xy;
  const spun = vec2(
    cos(shape.y).mul(corner.x).sub(sin(shape.y).mul(corner.y)),
    sin(shape.y).mul(corner.x).add(cos(shape.y).mul(corner.y))
  );

  material.positionNode = center
    .add(right.mul(spun.x.mul(shape.x)))
    .add(up.mul(spun.y.mul(shape.x)));
  material.colorNode = vec4(
    sRGBTransferEOTF(sample.rgb.mul(tint.rgb)) as Node<'vec3'>,
    sample.a.mul(tint.a)
  );
  material.transparent = true;
  material.depthWrite = false;
  material.depthTest = true;
  material.side = DoubleSide;
  // T-165: every puff is a quad in the camera's right-up plane, so all of them face the same way and a single pass draws
  // them in the order three's two-pass default does (its other pass draws nothing): one draw instead of two.
  material.forceSinglePass = true;
  material.fog = false;
  // T-455: under the Modern fog the trail is fogged by its blending (additive: `c x T`).
  markModernFog(material, 'fog');
  material.toneMapped = false;
  if (useInverseAlpha) {
    material.blending = CustomBlending;
    material.blendSrc = SrcAlphaFactor;
    material.blendDst = OneMinusSrcAlphaFactor;
    // The original framebuffer has no alpha (CreatePixelFormat, bin:0x5c9f30).
    material.blendSrcAlpha = ZeroFactor;
    material.blendDstAlpha = OneFactor;
  } else {
    material.blending = AdditiveBlending;
  }

  const mesh = new Mesh(geometry, material);

  mesh.name = 'smokeTrail';
  // The positions are computed on the GPU from the instance centres.
  mesh.frustumCulled = false;

  /** The instances the last upload drew. */
  let drawn = 0;

  /** Copies the Rust records once; the vertex shader maps Torque `(x, y, z)` to scene `(x, z, -y)`. */
  const upload = (records: Float32Array) => {
    const count = Math.min(
      capacity,
      Math.floor(records.length / PARTICLE_RECORD_FLOATS)
    );
    // Normal Rust records are already capped; an oversized external input is clipped to preserve the API.
    recordArray.set(
      records.length <= recordArray.length
        ? records
        : records.subarray(0, recordArray.length)
    );
    geometry.instanceCount = count;
    drawn = count;
    recordsBuffer.needsUpdate = true;

    return count;
  };

  /**
   * Draws one zeroed instance (nothing visible) while `on`, so the first frame that has the trail builds its pipeline
   * during the warm-up, not when the first particle spawns (T-158). `prime(false)` gives the count back.
   */
  const prime = (on: boolean) => {
    geometry.instanceCount = on ? Math.max(1, drawn) : drawn;
  };

  /** Frees the geometry and material; the texture belongs to the loader. */
  const dispose = () => {
    geometry.dispose();
    material.dispose();
  };

  return { dispose, mesh, prime, upload };
};
