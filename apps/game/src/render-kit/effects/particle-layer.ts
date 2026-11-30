import {
  ORIENTED_RECORD_FLOATS,
  PARTICLE_RECORD_FLOATS
} from '@botzin/movie/movie-wasm';
// One particle layer of the effects (T-150): every particle of one emitter datablock as a single instanced draw, read from
// a storage buffer in the vertex shader. It is T-126's approach (`renderer/smoke-trail.ts`): the Rust emitter
// (`packages/movie`, `particles.rs`, the stock `particleEngine.cc` rules) produces records, they are copied into the
// buffer once per frame, and the GPU builds each quad; no per-particle JavaScript.
//
// Drawing follows `ParticleEmitter::renderObject` (`particleEngine.cc:910`): a billboard of `size / 2` half-width spun by
// `spinSpeed * age` (`renderBillboardParticle` `:1020`), or for `orientParticles` a quad along the particle's velocity,
// `size / 2` on each side of the point and `size / 2` wide, turned to face the eye (`renderOrientedParticle` `:1075`,
// `orientOnVelocity` defaults to true, and a particle with no velocity is not drawn). The texture is modulated by the
// particle colour and blended `GL_SRC_ALPHA, GL_ONE` when `useInvAlpha` is 0 and `GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA`
// when it is 1 (`:972`); no depth write, the depth test on, no fog (the stock particle draw does not fog).
import {
  cameraPosition,
  cameraWorldMatrix,
  cos,
  cross,
  float,
  instanceIndex,
  length,
  mix,
  normalize,
  positionGeometry,
  select,
  sin,
  sRGBTransferEOTF,
  storage,
  texture,
  uniform,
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
  DataTexture,
  DoubleSide,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  NoColorSpace,
  type Node,
  OneFactor,
  OneMinusSrcAlphaFactor,
  RGBAFormat,
  SrcAlphaFactor,
  StorageBufferAttribute,
  type Texture,
  ZeroFactor
} from 'three/webgpu';

import type { EmissionClass } from '../stack/features/emissive/emissive-decisions.ts';
import type { PlayerSprayShape } from '../stack/features/particles/player-spray.ts';

import {
  emissionGainOf,
  emissionTuningNodes,
  markEmittedColour
} from '../stack/features/emissive/emissive-output.ts';
import { markModernParticle } from '../stack/features/particles/particle-mark.ts';
import { markModernFog } from '../stack/world-fog-layers-node.ts';

/**
 * T-154: 1 feeds an additive layer's colour as the encoded value the original blends, 0 as its linear light. The original
 * blends every pass into an 8-bit sRGB-encoded framebuffer (`docs/research/sky-water.md`, "Framebuffer space"), so the
 * overlapping particles of a dense trail (`WeaponBoltEmitter5`: a particle every 4 ms, sizes 0.5 to 6, lifetime 5 s)
 * add their encoded colours and saturate to white (`work/t-154/run/p-06.png`); three.js sums in a linear half-float
 * target, where the same sum of linear values stays blue-violet (`work/t-154/port/age-2260-linear.png`). The encoded value added
 * in the linear target is the closest sum available there. Inverse-alpha layers keep the linear colour. Set each frame
 * from the `encodedAdditive` lever (`scenes/match/singlecannon-effects.ts` `advance`).
 */
export const encodedAdditive = uniform(1);

/** The Rust emitters as the layer uses them (`createParticles` of `movie-wasm.ts`). */
export type LayerRule = {
  readonly advance: (ms: number) => void;
  readonly burst: (
    slot: number,
    center: readonly [number, number, number],
    normal: readonly [number, number, number],
    radius: number,
    velocity: readonly [number, number, number],
    count: number
  ) => void;
  readonly dispose: () => void;
  readonly emit: (
    slot: number,
    point: readonly [number, number, number],
    axis: readonly [number, number, number],
    velocity: readonly [number, number, number],
    ms: number
  ) => void;
  /** The emitters' handle in the Rust module, which a trail block names (`createParticles`); a rule made elsewhere has none. */
  readonly handle?: number;
  readonly orientedRecords: () => Float32Array;
  /** Copies the oriented records into `target` and returns how many are live: no view per call (T-329); taken when present. */
  readonly orientedRecordsInto?: (target: Float32Array) => number;
  /** How many of the `records` are live, when the rule hands over a fixed region (a world emitter's, T-225); else all of them. */
  readonly recordCount?: () => number;
  readonly records: () => Float32Array;
  /** Copies the records into `target` and returns how many are live: no view per call (T-329); taken when present. */
  readonly recordsInto?: (target: Float32Array) => number;
  readonly reset: () => void;
  readonly restart: (slot: number) => void;
  /** The sky's wind for every later advance (Torque axes, m/s; `particles.rs` `set_wind`). */
  readonly wind: (x: number, y: number, z: number) => void;
};

/** A white texel, the texture of a particle datablock that names none (`HYPOTHESIS`: the engine binds texture 0). */
export const whiteTexture = () => {
  const white = new DataTexture(
    new Uint8Array([255, 255, 255, 255]),
    1,
    1,
    RGBAFormat
  );

  white.needsUpdate = true;

  return white;
};

/** Creates the layer: `capacity` instances of one quad, the storage buffer and the mesh. */
export const createParticleLayer = ({
  capacity,
  emission,
  lazy = false,
  map,
  name,
  oriented,
  overdraw = 1,
  renderOrder,
  rule,
  slots,
  spray,
  useInverseAlpha
}: {
  readonly capacity: number;
  /**
   * How the particle datablock emits (T-463, emissives.md "Weapons' projectiles and explosions": `particleEmissionOf`):
   * its linear colour times its class's gain lever then reaches the MRT `emissive` attachment, bloom's input, while bloom
   * is on. Nothing changes in Classic.
   */
  readonly emission?: EmissionClass;
  /** A layer that is rarely used sleeps while it holds no particle: no advance, no record copy, until something emits (T-184). */
  readonly lazy?: boolean;
  readonly map: Texture;
  readonly name: string;
  readonly oriented: boolean;
  /**
   * The emitter's expected overdraw (T-463): how many of its particles stack on a pixel, from its datablocks (the square
   * root of the particle lifetime over the ejection period, 1 to 16). The emitted colour is divided by it, so a dense
   * emitter glows like a sparse one instead of summing to white.
   */
  readonly overdraw?: number;
  readonly renderOrder: number;
  readonly rule: LayerRule;
  readonly slots: number;
  readonly spray?: PlayerSprayShape | undefined;
  readonly useInverseAlpha: boolean;
}) => {
  const stride = oriented ? ORIENTED_RECORD_FLOATS : PARTICLE_RECORD_FLOATS;
  const geometry = new InstancedBufferGeometry();

  // A quad of corners `(+-1, +-1)`; the texture coordinate `(0, 1)` at the lower left (`renderBillboardParticle`, `:1050`).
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

  const recordArray = new Float32Array(capacity * stride);
  const recordsBuffer = new StorageBufferAttribute(recordArray, 1);

  // Registered on the geometry so r186's geometry disposer also releases the storage attribute.
  geometry.setAttribute('particleRecords', recordsBuffer);
  geometry.instanceCount = 0;
  map.flipY = false;
  map.colorSpace = NoColorSpace;

  const material = new MeshBasicNodeMaterial();
  const records = storage(
    recordsBuffer,
    'float',
    recordArray.length
  ).toReadOnly();
  const offset = instanceIndex.mul(stride);
  const center = vec3(
    records.element(offset),
    records.element(offset.add(2)),
    records.element(offset.add(1)).negate()
  );
  const size = records.element(offset.add(3));
  const tint = varying(
    vec4(
      records.element(offset.add(4)),
      records.element(offset.add(5)),
      records.element(offset.add(6)),
      records.element(offset.add(7))
    )
  );
  const sample = texture(map, uv());

  let lift: Node<'float'> | undefined;
  if (oriented) {
    // The velocity in scene axes; a particle with none has no direction and is not drawn.
    const velocity = vec3(
      records.element(offset.add(8)),
      records.element(offset.add(10)),
      records.element(offset.add(9)).negate()
    );
    // Entry alpha decreases linearly with age. Vary the arc by the authored launch speed.
    if (spray !== undefined && name === 'PlayerSplashEmitter') {
      const remaining = records.element(offset.add(7));
      lift = remaining
        .mul(remaining.oneMinus())
        .mul(4)
        .mul(velocity.xz.length().mul(0.35).clamp(0.35, 1));
    }
    const direction = normalize(velocity);
    const side = normalize(cross(center.sub(cameraPosition), direction));
    const width = select(
      length(velocity).greaterThan(0),
      size.mul(0.5),
      float(0)
    );
    // Texture coordinates `(0, 0)` at the start and `+cross` side, `(1, 1)` at the end and `-cross` side.
    const along = uv().x.mul(2).sub(1);
    const across = float(1).sub(uv().y.mul(2));

    material.positionNode = center
      .add(direction.mul(along.mul(width)))
      .add(side.mul(across.mul(width)));
  } else {
    const spinAngle = records.element(offset.add(8));
    const half = size.mul(0.5);
    // The camera's right and up axes in the world: its world matrix applied to (1, 0, 0) and (0, 1, 0).
    const right = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz;
    const up = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz;
    const corner = positionGeometry.xy;
    const spun = vec2(
      cos(spinAngle).mul(corner.x).sub(sin(spinAngle).mul(corner.y)),
      sin(spinAngle).mul(corner.x).add(cos(spinAngle).mul(corner.y))
    );

    material.positionNode = center
      .add(right.mul(spun.x.mul(half)))
      .add(up.mul(spun.y.mul(half)));
  }

  const modulated = sample.rgb.mul(tint.rgb);
  const linear = sRGBTransferEOTF(modulated) as Node<'vec3'>;

  const drawnColour = useInverseAlpha
    ? linear
    : mix(linear, modulated, encodedAdditive);

  // Modern (T-463, owner 2026-11-20): a weapon effect's smoke is drawn at `emissive.smokeSceneGain` of its colour, so
  // it stays darker than the fire; the uniform is 1 in every Classic mix, so Classic draws the datablock colour.
  material.colorNode = vec4(
    emission === 'smoke'
      ? drawnColour.mul(emissionTuningNodes().smokeScene)
      : drawnColour,
    sample.a.mul(tint.a)
  );
  // spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
  if (emission !== undefined) {
    markEmittedColour(
      material,
      linear
        .mul(emissionGainOf(emission))
        .div(Math.min(16, Math.max(1, overdraw)))
    );
  }
  material.transparent = true;
  material.depthWrite = false;
  material.depthTest = true;
  material.side = DoubleSide;
  material.fog = false;
  // T-455: under the Modern fog the particles are fogged by their blending (additive: `c x T`).
  markModernFog(material, 'fog');
  // T-465: the Modern particle path (soft, lit, bloom input, extra GPU particles) finds the layer by this mark; Classic
  // ignores it (it lives in `userData`, outside three's material cache key).
  markModernParticle(material, {
    blend: useInverseAlpha ? 'inverse-alpha' : 'additive',
    ...(emission === undefined ? {} : { emission }),
    /** The layer's live record count now. */
    count: () => geometry.instanceCount,
    ...(spray === undefined
      ? {}
      : {
          spray: { shape: spray, tint, ...(lift === undefined ? {} : { lift }) }
        }),
    records: recordsBuffer,
    stride
  });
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

  mesh.name = `particles:${name}`;
  mesh.frustumCulled = false;
  mesh.renderOrder = renderOrder;

  let cursor = 0;
  let drawn = 0;
  let awake = !lazy;

  /** Starts a new emitter in the next slot (`new ParticleEmitter`); a full set reuses the oldest. */
  const begin = () => {
    const slot = cursor;

    cursor = (cursor + 1) % slots;
    rule.restart(slot);

    return slot;
  };

  /** Copies the Rust records once; the vertex shader maps Torque `(x, y, z)` to scene `(x, z, -y)`. */
  const upload = () => {
    if (!awake) {
      return 0;
    }

    const into = oriented ? rule.orientedRecordsInto : rule.recordsInto;

    if (into !== undefined) {
      // The copy lands in `recordArray` itself (`min(count * floats, length)` floats).
      const live = oriented
        ? (rule.orientedRecordsInto?.(recordArray) ?? 0)
        : (rule.recordsInto?.(recordArray) ?? 0);
      const taken = Math.min(capacity, live);

      if (taken === 0 && drawn === 0) {
        awake = !lazy;

        return 0;
      }
      geometry.instanceCount = taken;
      recordsBuffer.needsUpdate = true;
      drawn = taken;

      return taken;
    }

    const found = oriented ? rule.orientedRecords() : rule.records();
    const count = Math.min(
      capacity,
      rule.recordCount?.() ?? Math.floor(found.length / stride)
    );

    if (count === 0 && drawn === 0) {
      awake = !lazy;

      return 0;
    }

    recordArray.set(
      found.length <= recordArray.length
        ? found
        : found.subarray(0, recordArray.length)
    );
    geometry.instanceCount = count;
    recordsBuffer.needsUpdate = true;
    drawn = count;

    return count;
  };

  /**
   * Draws one zeroed instance (nothing visible) while `on`, so the first frame that has this layer builds its pipeline
   * during the warm-up, not when the first particle spawns (T-158). `prime(false)` gives the count back.
   */
  const prime = (on: boolean) => {
    geometry.instanceCount = on ? 1 : drawn;
  };

  /** Forgets every particle and restarts the emitters. */
  const reset = () => {
    rule.reset();
    cursor = 0;
    geometry.instanceCount = 0;
    drawn = 0;
    awake = !lazy;
  };

  /** Frees the geometry, the material and the Rust emitters; the texture belongs to the loader. */
  const dispose = () => {
    geometry.dispose();
    material.dispose();
    rule.dispose();
  };

  return {
    /** Whether the layer is advanced and uploaded (a lazy layer sleeps while empty). */
    awake: () => awake,
    begin,
    /** How many particles the last upload drew. */
    count: () => drawn,
    dispose,
    mesh,
    prime,
    reset,
    rule,
    upload,
    /** Wakes a lazy layer: something emitted into it. */
    wake: () => {
      awake = true;
    }
  };
};

/** The layer made by {@link createParticleLayer}. */
export type ParticleLayer = ReturnType<typeof createParticleLayer>;
