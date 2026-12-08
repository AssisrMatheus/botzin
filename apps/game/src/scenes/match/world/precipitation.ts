// A map's `Precipitation` (T-196): iceland's `Precipitation(Rainz)` (`script:base/data/missions/iceland.mis:640-657`)
// with its `PrecipitationData(HeavyRain)` (`script:base/server/environment.cs:1`), drawn by the stock rule
// (`vendor/tge14/$HWNDPARENT/engine/game/fx/precipitation.cc`, the same as Marble Blast's `engine/game/fx/precipitation.cc`
// apart from formatting). Botzin's binary runs the stock code: the object's field table (`bin:0x50c350`), `spawnDrop`
// (`bin:0x50c9b0`, constants `0.5`, `15.5`, `2 pi` at `ds:0x71c730`, `ds:0x730410`, `ds:0x71faf8`), `getWindVelocity`
// (`bin:0x50c8f0`), `processTick` (`bin:0x50f5a0`: `fov / 180` at `ds:0x720e58`, the box moved by `0.25` of its
// size at `ds:0x7252b0`) and `renderPrecip` (`bin:0x50dc80`: `max(distance, 2)` at `ds:0x71c7cc`, `0.3` at `ds:0x723008`).
// Evidence and the field-by-field reading: `docs/research/second-map.md`, "Precipitation".
//
// The rule, per drop, in Torque units (a speed is per 32 ms tick):
// - spawn (`spawnDrop`): fall speed in [minSpeed, maxSpeed], x and y in [-boxWidth/2, boxWidth/2], an atlas tile
//   `(U32)(r * 15.5)` of the 4 x 4 drop texture, a turbulence phase `r * 2 pi`, a mass in [minMass, maxMass]; the first
//   fill also draws z in [-boxHeight/2, boxHeight/2] (`spawnNewDrop`);
// - each tick (`processTick`): `position += wind / mass`, `position.z -= speed`, then `wrapDrop` into a box of
//   boxWidth x boxWidth x boxHeight around the camera, moved a quarter of its size along the view direction: x and y
//   wrap by whole box widths; a drop under the box spawns again (x and y offset by the box minimum) and climbs by whole
//   box heights; a drop above it drops by whole box heights. No collision (`doCollision = 0` on iceland), so no splash;
// - wind (`getWindVelocity`): the sky's wind negated when the sky's `windEffectPrecipitation` is set, else none;
// - drawing (`renderPrecip`): a quad of half-size `dropSize` per drop that passes `dot(position - eye, viewDir) >
//   fov / 180`, either camera-facing (`useTrueBillboards`) or along the drop's velocity tilted to the eye, its texel
//   modulated by white, blended `SRC_ALPHA, ONE_MINUS_SRC_ALPHA` with no depth write.
//
// The port moves the drops at the frame rate (INV-PLATFORM-007): one compute dispatch per frame advances every drop by
// the frame's time in ticks, so a frame is the stock tick's motion scaled to the frame. Respawns draw from a GPU hash of
// the drop, its respawn count and a fixed seed, and the first fill from a seeded generator, so the same frames give the
// same drops (owner rule: random effects are accepted on code and data parity). Presentation only: nothing here feeds
// the simulation (INV-STRUCTURE-005), and nothing is allocated per frame.
import {
  all,
  array,
  ceil,
  cos,
  cross,
  dot,
  exp,
  float,
  floor,
  Fn,
  hash,
  If,
  instanceIndex,
  int,
  materialColor,
  max,
  normalize,
  positionGeometry,
  select,
  sin,
  smoothstep,
  storage,
  texture,
  uint,
  uniform,
  varying,
  vec2,
  vec3,
  vec4
} from 'three/tsl';
import {
  BufferAttribute,
  DoubleSide,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  NoColorSpace,
  type Node,
  NormalBlending,
  type PerspectiveCamera,
  StorageInstancedBufferAttribute,
  type Texture,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import type { SnowLook } from '../../../render-kit/stack/features/particles/particles.ts';
import type { PrecipitationDesc } from '../../../render-kit/world/map-environment.ts';

import { createSnowPowder, type SnowGround } from './snow-powder.ts';

/** T-465: how the Modern streaks look (the particle feature's lit colour, opacity and width share). */
export type ModernRainLook = {
  readonly colour: Node<'vec3'>;
  readonly opacity: Node<'float'>;
  /** The view angle of one pixel's height (`2 tan( fov / 2 ) / drawing-buffer height`): caps a streak's width on screen. */
  readonly pixelAngle: Node<'float'>;
  readonly width: Node<'float'>;
};

/** Ticks of fall a Modern streak spans: 1/60 s over the 32 ms tick. */
const MODERN_STREAK_TICKS = 1000 / 60 / 32;

/** The engine's tick in milliseconds: `processTick` runs once per 32 ms (`TickMs`, `gameProcess.h`). */
export const TICK_MS = 32;
/** Drops on a side of the drop texture (`DROPS_PER_SIDE`, `precipitation.h:13`): a 4 x 4 atlas. */
export const DROPS_PER_SIDE = 4;
/** `DROPS_PER_SIDE^2 - 0.5`, the tile draw's scale (`spawnDrop`, `precipitation.cc:481`; `ds:0x730410` holds 15.5). */
const TILE_SCALE = DROPS_PER_SIDE * DROPS_PER_SIDE - 0.5;
/** The camera-velocity tilt (`renderPrecip`, `precipitation.cc:847`: `camVel / max(distance, 2) * 0.3`). */
const CAMERA_TILT = 0.3;
/** The nearest distance the tilt divides by (`ds:0x71c7cc` = 2.0). */
const TILT_MIN_DISTANCE = 2;
/** The fixed seed of the first fill and the respawns: the same seed gives the same drops on every run. */
export const PRECIPITATION_SEED = 0x1966;
/** Floats per drop in each state buffer (two `vec4`). */
const STATE_FLOATS = 4;

/** Mutable vector the frame code writes into (no allocation per frame). */
type MutableVec3 = [number, number, number];

/** A Torque vector. */
type Vec3 = readonly [number, number, number];

/**
 * A seeded generator of floats in [0, 1) (mulberry32). The engine draws from `Platform::getRandom`, a process-wide
 * generator whose sequence the port cannot repeat; the distribution and the order of draws are what parity keeps.
 */
export const seededRandom = (seed: number) => {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let value = state;

    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);

    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
};

/** The drops `fillDropList` keeps: `(U32)(numDrops * percentage * $pref::precipitationDensity)` with both at 1. */
export const dropCount = (rule: Pick<PrecipitationDesc, 'numDrops'>) =>
  Math.max(0, Math.trunc(rule.numDrops * 1 * 1));

/**
 * The first fill, `spawnNewDrop` for every drop in list order (`fillDropList`, `precipitation.cc:398`): per drop the
 * draws are speed, x, y, tile, phase, mass (`spawnDrop`, `:476-484`) and then z (`:493`). Positions are around the
 * world origin, as in the engine; the first step wraps them into the camera's box. Returns two `vec4` per drop:
 * `(x, y, z, speed)` and `(mass, tile, phase, respawns)`.
 */
export const fillDrops = (rule: PrecipitationDesc, seed: number) => {
  const count = dropCount(rule);
  const random = seededRandom(seed);
  const motion = new Float32Array(count * STATE_FLOATS);
  const look = new Float32Array(count * STATE_FLOATS);

  for (let index = 0; index < count; index += 1) {
    const at = index * STATE_FLOATS;
    const speed = random() * (rule.maxSpeed - rule.minSpeed) + rule.minSpeed;
    const x = random() * rule.boxWidth - rule.boxWidth / 2;
    const y = random() * rule.boxWidth - rule.boxWidth / 2;
    const tile = Math.trunc(random() * TILE_SCALE);
    const phase = random() * Math.PI * 2;
    const mass = random() * (rule.maxMass - rule.minMass) + rule.minMass;
    const z = random() * rule.boxHeight - rule.boxHeight / 2;

    motion[at] = x;
    motion[at + 1] = y;
    motion[at + 2] = z;
    motion[at + 3] = speed;
    look[at] = mass;
    look[at + 1] = tile;
    look[at + 2] = phase;
    look[at + 3] = 0;
  }

  return { count, look, motion };
};

/**
 * The box the drops wrap in this frame (`processTick`, `precipitation.cc:675-685`): boxWidth x boxWidth x boxHeight
 * centred on the eye, moved a quarter of its width (x, y) and height (z) along the unit view direction. Written into
 * `min` and `max`, Torque axes.
 */
export const precipitationBox = (
  rule: Pick<PrecipitationDesc, 'boxHeight' | 'boxWidth'>,
  eye: Vec3,
  direction: Vec3,
  min: MutableVec3,
  max: MutableVec3
) => {
  const halfWidth = rule.boxWidth / 2;
  const halfHeight = rule.boxHeight / 2;
  // No arrays here: this runs every frame (nothing allocated per frame).
  const x = eye[0] + direction[0] * (rule.boxWidth / 4);
  const y = eye[1] + direction[1] * (rule.boxWidth / 4);
  const z = eye[2] + direction[2] * (rule.boxHeight / 4);

  min[0] = x - halfWidth;
  min[1] = y - halfWidth;
  min[2] = z - halfHeight;
  max[0] = x + halfWidth;
  max[1] = y + halfWidth;
  max[2] = z + halfHeight;
};

/**
 * Liquid drops use the original negated sky wind (bin:0x50c8f0). Iceland snow follows the match's horizontal
 * wind in Torque world axes, as requested for T-480. Both respect windEffectPrecipitation.
 */
export const precipitationWind = (
  rule: Pick<PrecipitationDesc, 'snow' | 'windEffect'>,
  skyWind: Vec3,
  target: MutableVec3
) => {
  const sign = rule.windEffect ? (rule.snow ? 1 : -1) : 0;

  target[0] = sign * skyWind[0];
  target[1] = sign * skyWind[1];
  target[2] = rule.snow ? 0 : sign * skyWind[2];
};

/** The stock wrap of one axis (`wrapDrop`'s `while` loops, `precipitation.h:185-227`): whole box sizes, no remainder. */
export const wrapAxis = (
  value: number,
  min: number,
  max: number,
  size: number
) =>
  value < min
    ? value + size * Math.ceil((min - value) / size)
    : value > max
      ? value - size * Math.ceil((value - max) / size)
      : value;

/** Torque `(x, y, z)` from a scene vector `(x, z, -y)`, written into `target`. */
const torqueOf = (scene: Vector3, target: MutableVec3) => {
  target[0] = scene.x;
  target[1] = -scene.z;
  target[2] = scene.y;
};

/**
 * Builds the drops of one `Precipitation`: a fixed pool of `numDrops` instanced quads whose state lives in two GPU
 * storage buffers, advanced by a compute node once per frame and read by the vertex stage. `dropTexture` is the
 * datablock's `dropTexture`; the drops own it from here and free it with themselves.
 */
export const createPrecipitation = (
  rule: PrecipitationDesc,
  dropTexture: Texture,
  seed = PRECIPITATION_SEED,
  modern?: ModernRainLook,
  ground?: SnowGround
) => {
  const { count, look, motion } = fillDrops(rule, seed);
  const geometry = new InstancedBufferGeometry();

  // A unit quad, corners `(+-1, +-1)`: `verts[0..3]` of `renderPrecip` are `+right+up, -right+up, -right-up, +right-up`.
  geometry.setAttribute(
    'position',
    new BufferAttribute(
      new Float32Array([1, 1, 0, -1, 1, 0, -1, -1, 0, 1, -1, 0]),
      3
    )
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);

  // The state buffers ride on the geometry so its disposer frees them (as `smoke-trail.ts` does).
  // spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
  // Instanced, so the WebGL 2 fallback steps them per drop: its compute is a transform feedback over these attributes
  // and its draw reads them as instanced vertex attributes. On WebGPU they are storage buffers either way.
  const motionBuffer = new StorageInstancedBufferAttribute(
    motion,
    STATE_FLOATS
  );
  const lookBuffer = new StorageInstancedBufferAttribute(look, STATE_FLOATS);

  geometry.setAttribute('dropMotion', motionBuffer);
  geometry.setAttribute('dropLook', lookBuffer);
  geometry.instanceCount = count;

  // Per frame, Torque axes.
  const ticks = uniform(0);
  const wind = uniform(new Vector3());
  const snowTravel = rule.snow ? uniform(new Vector3()) : undefined;
  const boxMin = uniform(new Vector3());
  const boxMax = uniform(new Vector3());
  const eye = uniform(new Vector3());
  const viewDirection = uniform(new Vector3());
  const eyeVelocity = uniform(new Vector3());
  const eyeRight = uniform(new Vector3(1, 0, 0));
  const eyeUp = uniform(new Vector3(0, 0, 1));
  const fovDot = uniform(0.5);

  const width = float(rule.boxWidth);
  const height = float(rule.boxHeight);
  const motionState = storage(motionBuffer, 'vec4', count);
  const lookState = storage(lookBuffer, 'vec4', count);

  // `processTick` scaled to the frame: move, then wrap x, y and z in that order; a drop under the box spawns again.
  const allowLanding = uniform(0);
  const snowSeconds = uniform(0);
  /** Lateral displacement shared by the Modern flake centre and its ground contact. */
  const drift = (
    speed: Node<'float'>,
    phase: Node<'float'>,
    mass: Node<'float'>,
    seconds: Node<'float'>,
    look: SnowLook
  ) => {
    const weight = speed
      .sub(rule.minSpeed)
      .div(Math.max(rule.maxSpeed - rule.minSpeed, Number.EPSILON))
      .clamp();
    const wave = seconds.add(phase);
    const sway = vec3(sin(wave), cos(wave), 0)
      .mul(weight.oneMinus())
      .mul(look.sway);
    return rule.useTurbulence
      ? sway.add(
          vec3(sin(phase), cos(phase), 0).mul(rule.maxTurbulence).div(mass)
        )
      : sway;
  };
  /** Builds the stock move and wrap, optionally detecting Modern snow contact during the move. */
  const makeStep = (
    powder?: ReturnType<typeof createSnowPowder>,
    look?: SnowLook
  ) =>
    Fn(() => {
      const drop = motionState.element(instanceIndex);
      const info = lookState.element(instanceIndex);
      const position = drop.xyz.toVar();
      const speed = drop.w.toVar();
      const mass = info.x.toVar();
      const tile = info.y.toVar();
      const phase = info.z.toVar();
      const respawns = info.w.toVar();

      if (rule.useTurbulence) {
        phase.addAssign(ticks.mul(rule.turbulenceSpeed));
      }

      position.addAssign(
        snowTravel === undefined
          ? wind.div(mass).mul(ticks)
          : snowTravel.div(mass)
      );
      position.z.subAssign(speed.mul(ticks));

      if (powder !== undefined && look !== undefined) {
        const dt = ticks.mul(TICK_MS / 1000);
        const inside = all(position.greaterThanEqual(boxMin)).and(
          all(position.lessThanEqual(boxMax))
        );
        const before = drop.xyz.add(
          drift(speed, info.z, mass, snowSeconds.sub(dt), look)
        );
        const after = position.add(
          drift(speed, phase, mass, snowSeconds, look)
        );
        powder.collide(
          before,
          after,
          dt,
          inside.and(allowLanding.greaterThan(0))
        );
      }

      If(position.x.lessThan(boxMin.x), () => {
        position.x.addAssign(
          width.mul(ceil(boxMin.x.sub(position.x).div(width)))
        );
      }).ElseIf(position.x.greaterThan(boxMax.x), () => {
        position.x.subAssign(
          width.mul(ceil(position.x.sub(boxMax.x).div(width)))
        );
      });
      If(position.y.lessThan(boxMin.y), () => {
        position.y.addAssign(
          width.mul(ceil(boxMin.y.sub(position.y).div(width)))
        );
      }).ElseIf(position.y.greaterThan(boxMax.y), () => {
        position.y.subAssign(
          width.mul(ceil(position.y.sub(boxMax.y).div(width)))
        );
      });
      If(position.z.lessThan(boxMin.z), () => {
        // `spawnDrop` in its draw order, keyed by the drop and how often it has spawned.
        const base = uint(instanceIndex)
          .mul(8)
          .add(uint(respawns).mul(uint(count * 8)))
          .add(uint(seed));
        /** The `n`th draw of this respawn, in [0, 1). */
        const draw = (n: number) => hash(base.add(n));

        speed.assign(
          draw(0)
            .mul(rule.maxSpeed - rule.minSpeed)
            .add(rule.minSpeed)
        );
        position.x.assign(draw(1).mul(width).sub(width.div(2)).add(boxMin.x));
        position.y.assign(draw(2).mul(width).sub(width.div(2)).add(boxMin.y));
        tile.assign(floor(draw(3).mul(TILE_SCALE)));
        phase.assign(draw(4).mul(Math.PI * 2));
        mass.assign(
          draw(5)
            .mul(rule.maxMass - rule.minMass)
            .add(rule.minMass)
        );
        respawns.addAssign(1);
        position.z.addAssign(
          height.mul(ceil(boxMin.z.sub(position.z).div(height)))
        );
      }).ElseIf(position.z.greaterThan(boxMax.z), () => {
        position.z.subAssign(
          height.mul(ceil(position.z.sub(boxMax.z).div(height)))
        );
      });

      drop.assign(vec4(position, speed));
      info.assign(vec4(mass, tile, phase, respawns));
    })().compute(count);

  const step = makeStep();
  let powder: ReturnType<typeof createSnowPowder> | undefined;

  // `renderPrecip` per drop, in Torque axes, then mapped to the scene's `(x, z, -y)`.
  const drawnMotion = storage(motionBuffer, 'vec4', count).toReadOnly();
  const drawnLook = storage(lookBuffer, 'vec4', count).toReadOnly();
  const drop = drawnMotion.element(instanceIndex);
  const info = drawnLook.element(instanceIndex);
  const dropMass = info.x;
  // `interpolateTick`: the drawn position adds the turbulence circle over the mass (`precipitation.cc:615-623`).
  const turbulence = rule.useTurbulence
    ? vec3(sin(info.z), cos(info.z), 0).mul(rule.maxTurbulence).div(dropMass)
    : vec3(0, 0, 0);
  const drawn = drop.xyz.add(turbulence);
  const toEye = eye.sub(drawn);
  const fall = wind.div(dropMass).toVar();
  const tilted = rule.rotateWithCamVel
    ? fall.sub(
        eyeVelocity.div(max(toEye.length(), TILT_MIN_DISTANCE)).mul(CAMERA_TILT)
      )
    : fall;
  const velocity = normalize(tilted.sub(vec3(0, 0, drop.w)));
  const orthogonal = normalize(toEye);
  const right =
    rule.useTrueBillboards && modern === undefined
      ? eyeRight
      : normalize(cross(velocity.negate(), orthogonal));
  const up =
    modern !== undefined
      ? velocity.negate()
      : rule.useTrueBillboards
        ? eyeUp
        : normalize(cross(orthogonal, right).mul(0.5).sub(velocity.mul(0.5)));
  // The render test (`processTick`, `precipitation.cc:712-713`) on the drop's position, not the drawn one.
  const shown = dot(drop.xyz.sub(eye), viewDirection).greaterThan(fovDot);
  const size = select(shown, float(rule.dropSize), float(0));
  const corner = positionGeometry.xy;
  // T-465, Modern streaks: a thin quad along the fall, as long as the drop's motion over 1/60 s (so the length does not
  // depend on the frame rate), `width` of the drop size wide; Classic keeps the stock quad of half-size `dropSize`.
  const halfLength =
    modern === undefined
      ? size
      : select(shown, drop.w.mul(MODERN_STREAK_TICKS / 2), float(0));
  // A Modern streak is at most about one pixel wide at any distance (a near drop is a thin line, never a broad quad),
  // and fades out nearer than 3 m, where a drop would cross the eye in a frame or two.
  const eyeDistance = toEye.length();
  const halfWidth =
    modern === undefined
      ? size
      : size.mul(modern.width).min(eyeDistance.mul(modern.pixelAngle).mul(0.6));
  const vertex = drawn
    .add(right.mul(corner.x.mul(halfWidth)))
    .add(up.mul(corner.y.mul(halfLength)));
  // The drop's tile: `texCoords[4 * index + k]`, x1 on the `+right` corners and y1 on the `+up` ones.
  const tileIndex = info.y;
  const column = tileIndex.mod(DROPS_PER_SIDE);
  const row = floor(tileIndex.div(DROPS_PER_SIDE));
  const tileUv = varying(
    vec2(
      column.add(float(1).sub(corner.x).mul(0.5)),
      row.add(float(1).sub(corner.y).mul(0.5))
    ).div(DROPS_PER_SIDE)
  );

  // The texture's rows are as loaded (row 0 at t = 0, as the engine uploads them).
  dropTexture.flipY = false;
  dropTexture.colorSpace = NoColorSpace;
  dropTexture.needsUpdate = true;

  const material = new MeshBasicNodeMaterial();

  // `glColor3f(1, 1, 1)` modulating the texel (`precipitation.cc:828`): HeavyRain's `rain.png` is white in every texel,
  // so the colour is the material's white; the tile's alpha is the coverage.
  material.colorNode = modern?.colour ?? materialColor;
  material.opacityNode =
    modern === undefined
      ? texture(dropTexture, tileUv).a
      : // A Modern streak is a soft line: densest on its axis, fading to its ends (no drop atlas tile).
        float(1)
          .sub(positionGeometry.x.abs())
          .mul(float(1).sub(positionGeometry.y.abs()).sqrt())
          .mul(modern.opacity)
          .mul(varying(smoothstep(1, 3, eyeDistance)));
  material.positionNode = vec3(vertex.x, vertex.z, vertex.y.negate());
  material.transparent = true;
  material.blending = NormalBlending;
  material.depthWrite = false;
  material.depthTest = true;
  material.side = DoubleSide;
  material.forceSinglePass = true;

  const stockPosition = material.positionNode;
  const stockOpacity = material.opacityNode;
  /** Switches only the drawing of this pool. Positions, wind and respawn draws stay continuous across level changes. */
  const setSnowLook = (look?: SnowLook) => {
    clearPowder();
    if (look === undefined) {
      if (material.positionNode === stockPosition) return;
      material.positionNode = stockPosition;
      material.opacityNode = stockOpacity;
    } else {
      // The mission already samples fall speeds. Slow, light-looking flakes wander further and draw smaller.
      // The independent stock mass still controls wind response. Phase stays fixed for the life of each flake.
      const weight = drop.w
        .sub(rule.minSpeed)
        .div(Math.max(rule.maxSpeed - rule.minSpeed, Number.EPSILON))
        .clamp();
      if (ground !== undefined && rule.snow) {
        powder = createSnowPowder(
          ground,
          geometry,
          count,
          wind,
          eyeRight,
          eyeUp,
          look
        );
        mesh.add(powder.mesh);
        computeList[0] = makeStep(powder, look);
      }
      const offset = drift(drop.w, info.z, dropMass, snowSeconds, look);
      const radius = size.mul(weight.mul(2).sub(1).mul(look.sizeSpread).add(1));
      const flake = drop.xyz
        .add(offset)
        .add(eyeRight.mul(corner.x.mul(radius)))
        .add(eyeUp.mul(corner.y.mul(radius)));
      material.positionNode = vec3(flake.x, flake.z, flake.y.negate());
      // Gaussian width (texels within a 32 px tile) and peak alpha fitted to each rain.png atlas row.
      const profile = varying(
        array([
          vec2(2.19, 0.57),
          vec2(2.24, 0.8),
          vec2(2.29, 0.92),
          vec2(2.4, 0.96)
        ]).element(int(row))
      );
      // Centre the fitted atlas profile on the simulated contact point.
      const delta = varying(corner.mul(16)).div(profile.x);
      material.opacityNode = exp(dot(delta, delta).mul(-0.5))
        .mul(profile.y)
        .mul(look.contact);
    }
    material.needsUpdate = true;
  };

  const mesh = new Mesh(geometry, material);

  mesh.name = 'precipitation';
  // The drops are placed on the GPU around the eye; the geometry's own bounds say nothing about where they draw.
  mesh.frustumCulled = false;
  // `SceneRenderImage::EndSort` (`precipitation.cc:754`): the engine draws it after the other translucent images.
  mesh.renderOrder = 999;

  const computeList = [step];
  /** Restore the original compute dispatch and release the contact receiver on a quality change. */
  const clearPowder = () => {
    if (powder === undefined) return;
    computeList[0]?.dispose();
    computeList[0] = step;
    powder.dispose();
    powder = undefined;
  };
  const scratch = new Vector3();
  const eyeNow: MutableVec3 = [0, 0, 0];
  const eyeBefore: MutableVec3 = [0, 0, 0];
  const directionNow: MutableVec3 = [0, 0, 0];
  const travelNow: MutableVec3 = [0, 0, 0];
  const windNow: MutableVec3 = [0, 0, 0];
  const minNow: MutableVec3 = [0, 0, 0];
  const maxNow: MutableVec3 = [0, 0, 0];
  let lastSeconds: number | undefined;
  let stepped = 0;

  /**
   * Advances the drops to `seconds` (the match's animation clock) around the camera and dispatches the step. `skyWind`
   * is the sky's wind velocity, Torque axes; `fovDegrees` the camera's horizontal field of view (`getCameraFov`).
   */
  const update = (
    renderer: WebGPURenderer,
    seconds: number,
    camera: PerspectiveCamera,
    skyWind: Vec3,
    fovDegrees: number,
    integratedSkyWind?: Vec3
  ) => {
    const elapsed =
      lastSeconds === undefined ? 0 : Math.max(0, seconds - lastSeconds);

    lastSeconds = seconds;
    camera.getWorldPosition(scratch);
    torqueOf(scratch, eyeNow);
    camera.getWorldDirection(scratch);
    torqueOf(scratch, directionNow);
    precipitationBox(rule, eyeNow, directionNow, minNow, maxNow);
    precipitationWind(rule, skyWind, windNow);

    // The camera object's velocity (`camObj->getVelocity()`, units per second), taken as the eye's motion over the
    // frame (HYPOTHESIS: the chase camera moves with the bot it follows). A jump of over half a box in one frame is a
    // cut (INV-PLATFORM-007) and counts as still.
    const moved = Math.hypot(
      eyeNow[0] - eyeBefore[0],
      eyeNow[1] - eyeBefore[1],
      eyeNow[2] - eyeBefore[2]
    );
    const still = elapsed === 0 || stepped === 0 || moved > rule.boxWidth / 2;

    eyeVelocity.value.set(
      still ? 0 : (eyeNow[0] - eyeBefore[0]) / elapsed,
      still ? 0 : (eyeNow[1] - eyeBefore[1]) / elapsed,
      still ? 0 : (eyeNow[2] - eyeBefore[2]) / elapsed
    );
    eyeBefore[0] = eyeNow[0];
    eyeBefore[1] = eyeNow[1];
    eyeBefore[2] = eyeNow[2];

    snowSeconds.value = seconds;
    allowLanding.value = still ? 0 : 1;
    ticks.value = (elapsed * 1000) / TICK_MS;
    wind.value.set(windNow[0], windNow[1], windNow[2]);
    if (snowTravel !== undefined) {
      if (integratedSkyWind === undefined)
        snowTravel.value.copy(wind.value).multiplyScalar(ticks.value);
      else {
        precipitationWind(rule, integratedSkyWind, travelNow);
        snowTravel.value.fromArray(travelNow);
      }
    }
    boxMin.value.set(minNow[0], minNow[1], minNow[2]);
    boxMax.value.set(maxNow[0], maxNow[1], maxNow[2]);
    eye.value.set(eyeNow[0], eyeNow[1], eyeNow[2]);
    viewDirection.value.set(directionNow[0], directionNow[1], directionNow[2]);
    // `state->mModelview.getRow(0)` and `getRow(2)`: the eye's right and up axes in the world.
    scratch.setFromMatrixColumn(camera.matrixWorld, 0);
    eyeRight.value.set(scratch.x, -scratch.z, scratch.y).normalize();
    scratch.setFromMatrixColumn(camera.matrixWorld, 1);
    eyeUp.value.set(scratch.x, -scratch.z, scratch.y).normalize();
    fovDot.value = fovDegrees / 180;
    // Synchronous in r186 (`Renderer.compute`); the returned promise is only for a renderer not yet initialised. The
    // list is the one made at build, so the renderer does not wrap the node in a new array each frame.
    void renderer.compute(computeList);
    stepped += 1;
  };

  /** What the dev seam reports: the rule, the pool and this frame's box and wind (Torque axes). */
  const describe = () => ({
    box: { max: [...maxNow], min: [...minNow] },
    drops: count,
    name: rule.name,
    steps: stepped,
    wind: [...windNow]
  });

  /** Frees the geometry (with the state buffers), the material, the compute node and the drop texture. */
  const dispose = () => {
    clearPowder();
    geometry.dispose();
    material.dispose();
    step.dispose();
    // A Modern rain borrows the map's drop texture (T-465); the Classic one owns it.
    if (modern === undefined) dropTexture.dispose();
  };

  /** Clears pending landings at the match boundary. The next step starts a new motion segment. */
  const resetLandings = () => {
    if (powder === undefined) return;
    powder.reset();
    lastSeconds = undefined;
  };

  return { count, describe, dispose, mesh, resetLandings, setSnowLook, update };
};

/** One drawn `Precipitation`. */
export type Precipitation = ReturnType<typeof createPrecipitation>;
