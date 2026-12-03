// A map's `Lightning` (T-203): swamp's and deadcolony's `Lightning(LightBoltz)` (`swamp.mis:1430-1444`,
// `deadcolony.mis:577-591`) with the `LightningData(LightningStorm)` they name (`script:base/server/environment.cs:41-48`).
// Botzin's binary runs the stock 1.4 `Lightning` (`vendor/tge14/$HWNDPARENT/engine/game/fx/lightning.cc`) with one change,
// the thunder's place (`docs/research/lightning.md`); every rule is in `packages/sim/src/lightning.rs`, which holds the
// citations and the tests, and reaches this file through the module's `botzin_lightning_*` exports.
//
// What a strike does to the game is nothing (`Lightning::applyDamage` runs a `LightningData::applyDamage` script that
// Botzin does not define, `bin:0x501b43`), so it is presentation driven by the match seed and the sim tick: the module
// says how many strikes have fired (`strikesPerMinute`, `bin:0x504a20`), where each lands (two seeded draws, then the
// event's ten-bit coordinates, `bin:0x502103`), what the thunder does (distance over 330, `bin:0x502590`) and every
// ribbon segment of its three bolts at an age (`generateNodes`, `startSplits`, `createSplit`, `Bolt::update`). This file
// only places the strike on the ground (`processEvent`'s ray), starts the thunder, and draws the segments.
//
// Drawing (`Lightning::renderObject`, `bin:0x5046c0`): no culling, additive `SRC_ALPHA, ONE` blending, no depth write, one
// camera-facing ribbon per bolt line (`renderSegment`, `crossVec = normalize((point - camera) x direction) * width / 2`),
// each segment one instance of a four-vertex quad whose corners are placed in the vertex stage. The segments are written
// by the module into one instance buffer. The strike's texture is `lightning.dml`, which is not a bitmap: stock
// `GBitmap::findBmpResource` finds no `.dml` image, so the handle is empty and the ribbon is the plain colour
// (`HYPOTHESIS`, `docs/research/lightning.md`). `useFog` enables the fixed pipeline's fog with the fog coordinate as its
// source (`bin:0x50474a..0x5047fa`); the segments set no fog coordinate, so the port applies the scene's fog the usual way.
//
// Memory: one geometry (with its instance buffer), one material, and the module's scratch buffers, all freed by
// `dispose`; a strike is a pooled record, so a match restart (a new engine) leaves nothing behind. No per-frame allocation.
import {
  attribute,
  cameraPosition,
  cross,
  length,
  max,
  mix,
  positionGeometry,
  sRGBTransferEOTF,
  texture,
  uniform,
  vec3
} from 'three/tsl';
import {
  BufferAttribute,
  CustomBlending,
  DoubleSide,
  InstancedBufferGeometry,
  InstancedInterleavedBuffer,
  InterleavedBufferAttribute,
  Mesh,
  MeshBasicNodeMaterial,
  type Node,
  OneFactor,
  type PerspectiveCamera,
  SrcAlphaFactor,
  type Texture,
  type TextureNode,
  Vector3
} from 'three/webgpu';

import type { WorldTextures } from '../engine/textures/world-textures.ts';
import type { LightningDesc } from '../render-kit/world/map-environment.ts';

import { gameFileUrl } from '../engine/assets/game-files.ts';
import { flashEvents } from '../render-kit/stack/features/particles/flash-events.ts';
import { lightningParams } from './lightning-params.ts';

/** Floats of one segment record, as `lightning::RECORD_FLOATS` writes them. */
export const RECORD_FLOATS = 20;
/** Floats of the parameter block, as `lightning::PARAM_FLOATS` reads it. */
export const PARAM_FLOATS = 20;
/** Strikes alive at once; at 5 a minute and 1.6 s each one is plenty (a faster schedule drops the oldest). */
export const MAX_STRIKES = 4;
/** Records one strike can hold: three bolts of 27 segments and splits, at most `3 * (27 + 135 * 4)` (`lightning.rs`). */
export const RECORDS_PER_STRIKE = 1700;
/** The segments the instance buffer holds. */
export const CAPACITY = MAX_STRIKES * RECORDS_PER_STRIKE;
/** The engine's server tick in ms (`TickMs`, `bin:0x504a61`). */
export const TICK_MS = 32;
/** The first index of a strike the dev path places (the schedule's own indices count from 0). */
const DEV_STRIKE_INDEX = 0x80_00_00;

/** What the module offers the bolt (`sim-wasm.ts` `createLightningBridge`); a test can stand in for it. */
export type LightningBridge = {
  /** `Strike::deathAge`, seconds. */
  readonly deathAge: () => number;
  /** Frees the module-side scratch buffers. */
  readonly dispose: () => void;
  /** Writes strike `index`'s segments at `age` into the record buffer and returns how many. */
  readonly emit: (
    seed: readonly [number, number],
    index: number,
    age: number,
    end: Vec3
  ) => number;
  /** The record buffer of the last `emit` (valid until the next call). */
  readonly records: () => Float32Array;
  /** Where the parameter block lies in the module's memory (a session's `lightningTarget` reads it there). */
  readonly ruleBuffer?: { readonly length: number; readonly pointer: number };
  /** Writes the parameter block the other calls read. */
  readonly setRule: (block: Float32Array) => void;
  /** Writes the eight floats of `lightning::strike_geometry` into `out`; 0 on success. */
  readonly strike: (
    seed: readonly [number, number],
    index: number,
    out: Float32Array
  ) => number;
  /** Strikes fired after `ticks` server ticks. */
  readonly strikesByTick: (perMinute: number, ticks: number) => number;
  /** Writes `after (0 or 1), seconds, sound` into `out`; 0 on success. */
  readonly thunder: (
    seed: readonly [number, number],
    index: number,
    camera: readonly [number, number],
    strike: readonly [number, number],
    sounds: number,
    out: Float32Array
  ) => number;
};

/** A Torque point. */
type Vec3 = readonly [number, number, number];

/**
 * The constructor's values (`bin:0x501260`; `docs/research/lightning.md`), the base of the dev path's `Lightning` on a map
 * that has none. Its thunder sounds are `LightningStorm`'s four (`script:base/server/environment.cs:43-47`).
 */
export const STOCK_LIGHTNING: LightningDesc = {
  boltStartRadius: 20,
  chanceToHitTarget: 0.5,
  color: [1, 1, 1, 1],
  fadeColor: [0.1, 0.1, 1, 1],
  name: 'dev',
  position: [0, 0, 0],
  scale: [512, 512, 300],
  strikeRadius: 20,
  strikesPerMinute: 12,
  strikeTexture: 'data/environment/lightning.dml',
  strikeWidth: 2.5,
  thunderSounds: [
    'ThunderCrash1Sound',
    'ThunderCrash2Sound',
    'ThunderCrash3Sound',
    'ThunderCrash4Sound'
  ],
  useFog: true
};

/** One thunder to play: the profile name (`ThunderCrash1Sound`), seconds from now and where it sounds (Torque). */
export type ThunderCue = {
  readonly delaySeconds: number;
  readonly position: Vec3;
  readonly profile: string;
};

/** One pooled strike. */
type StrikeSlot = {
  active: boolean;
  /** Seconds on the animation clock when it began. */
  begun: number;
  /** Where the bolts end, Torque coordinates. */
  readonly end: [number, number, number];
  index: number;
  /** Records written at the last update. */
  records: number;
  /** Whether the strike ends on a bot (T-235). */
  targeted: boolean;
};

/** Strikes whose target the sim tick has chosen and the draw has not begun yet (a strike begins within a frame of its tick). */
const TARGET_RING = 8;

/** The block the module reads: the rule's fields in `lightning::Rule::from_le_bytes`' order. */
export const ruleBlock = (rule: LightningDesc, target: Float32Array) => {
  target.set([
    rule.strikesPerMinute,
    rule.strikeWidth,
    rule.strikeRadius,
    rule.chanceToHitTarget,
    rule.boltStartRadius,
    ...rule.position,
    ...rule.scale,
    ...rule.color,
    ...rule.fadeColor,
    lightningParams.jitterHz
  ]);

  return target;
};

/** The converted strike material list contains the frames in authored DML order. */
const lightningFrameUrls = async (list: string) => {
  const name = list.split('/').pop() ?? '';
  const route = gameFileUrl(`environment/${name.replace(/\.dml$/iu, '.json')}`);
  const response = await fetch(route);
  if (!response.ok)
    throw new Error(
      `Lightning frame list ${route}: ${String(response.status)}`
    );
  const data: unknown = await response.json();
  if (
    !data ||
    typeof data !== 'object' ||
    !('textures' in data) ||
    !Array.isArray(data.textures) ||
    data.textures.length === 0
  ) {
    throw new Error(`Invalid lightning frame list ${route}`);
  }
  return (data.textures as unknown[]).map((entry) => {
    if (
      !entry ||
      typeof entry !== 'object' ||
      !('file' in entry) ||
      typeof entry.file !== 'string'
    ) {
      throw new Error(`Invalid lightning frame in ${route}`);
    }
    return gameFileUrl(`environment/${entry.file.split('/').pop() ?? ''}`);
  });
};

/** Demand-loaded frames of a reviewed bolt. Classic uses the stock plain ribbon. */
// spec: docs/specs/game/engine/asset-loading.md#required-and-deferred
const strikeFrames = (
  list: string,
  textures: Pick<WorldTextures, 'loadTexture' | 'quality'>,
  warn: (message: string) => void
) => {
  let frames: Texture[] = [];
  let epoch = 0;
  let requested = false;
  let failed = false;

  /** Releases finished frames and prevents outstanding requests from attaching. */
  const clear = () => {
    epoch += 1;
    requested = false;
    failed = false;
    for (const frame of frames) frame.dispose();
    frames = [];
  };

  /** Preserves the plain ribbon while the list and frames are loading. */
  const load = async (generation: number) => {
    const urls = await lightningFrameUrls(list);
    if (generation !== epoch) return;
    if (textures.quality() === 'classic') {
      clear();
      return;
    }
    const loaded = await Promise.allSettled(
      urls.map((url) => textures.loadTexture(url))
    );
    const ready: Texture[] = [];
    for (const result of loaded) {
      if (result.status === 'fulfilled') ready.push(result.value);
    }
    if (
      generation !== epoch ||
      textures.quality() === 'classic' ||
      ready.length !== urls.length
    ) {
      for (const frame of ready) frame.dispose();
      if (generation !== epoch) return;
      if (textures.quality() === 'classic') {
        clear();
        return;
      }
      throw new Error(`Could not load the frames of ${list}`);
      return;
    }
    frames = ready;
  };

  return {
    clear,
    /** Picks a frame over the lifetime of the youngest visible strike. */
    frame: (visible: boolean, phase: number) => {
      if (!visible && failed) clear();
      if (!visible && !requested) return undefined;
      if (textures.quality() === 'classic') {
        if (requested) clear();
        return undefined;
      }
      if (!requested && visible) {
        requested = true;
        const generation = epoch;
        void load(generation).catch((error: unknown) => {
          if (generation === epoch) {
            failed = true;
            warn(String(error));
          }
        });
      }
      return frames[
        Math.min(frames.length - 1, Math.floor(phase * frames.length))
      ];
    }
  };
};

/**
 * Builds the map's `Lightning`. `seed` is the match seed, `groundAt(x, y, top, bottom)` the `z` of the first static
 * collision or water surface on the vertical segment (`processEvent`'s `castRay`, mask static collision plus water), with
 * the terrain's height as the fallback (`findHeight`) and 0 outside it; `onThunder` plays a thunder.
 */
export const createLightning = ({
  bridge,
  groundAt,
  onThunder,
  onUnavailable,
  rule,
  seed,
  target,
  textures
}: {
  readonly bridge: LightningBridge;
  readonly groundAt: (
    x: number,
    y: number,
    top: number,
    bottom: number
  ) => number;
  readonly onThunder: (cue: ThunderCue) => void;
  /** Reports a failed optional frame load while the plain bolt stays visible. */
  readonly onUnavailable?: (message: string) => void;
  readonly rule: LightningDesc;
  readonly seed: readonly [number, number];
  /**
   * Writes the centre of the bot strike `index` ends on into `out` and returns true (`lightning::pick_bot_target` over the
   * session's state, T-235), or returns false for no target; asked once per strike, on the sim tick that fires it.
   */
  readonly target?: (index: number, out: Float32Array) => boolean;
  /** The scene loader for reviewed strike frames. */
  readonly textures?: Pick<WorldTextures, 'loadTexture' | 'quality'>;
}) => {
  const block = new Float32Array(PARAM_FLOATS);
  const geometry = new InstancedBufferGeometry();
  const instances = new Float32Array(CAPACITY * RECORD_FLOATS);
  const buffer = new InstancedInterleavedBuffer(instances, RECORD_FLOATS, 1);

  // The quad: x picks the segment's end, y the side of the ribbon.
  geometry.setAttribute(
    'position',
    new BufferAttribute(
      new Float32Array([0, -1, 0, 0, 1, 0, 1, -1, 0, 1, 1, 0]),
      3
    )
  );
  geometry.setAttribute(
    'uv',
    new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2)
  );
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  geometry.setAttribute('segA', new InterleavedBufferAttribute(buffer, 4, 0));
  geometry.setAttribute('segB', new InterleavedBufferAttribute(buffer, 4, 4));
  geometry.setAttribute('dirA', new InterleavedBufferAttribute(buffer, 4, 8));
  geometry.setAttribute('dirB', new InterleavedBufferAttribute(buffer, 4, 12));
  geometry.setAttribute(
    'segColour',
    new InterleavedBufferAttribute(buffer, 4, 16)
  );
  geometry.instanceCount = 0;

  const widthScale = uniform(1);
  const intensity = uniform(1);
  const decode = uniform(1);
  const segA = attribute('segA', 'vec4');
  const segB = attribute('segB', 'vec4');
  const dirA = attribute('dirA', 'vec4');
  const dirB = attribute('dirB', 'vec4');
  const colour = attribute('segColour', 'vec4');
  const corner = positionGeometry;
  // The eye in Torque axes (scene `(x, y, z)` is Torque `(x, -z, y)` mirrored: Torque `(x, y, z)` is scene `(x, z, -y)`).
  const eye = vec3(
    cameraPosition.x,
    cameraPosition.z.negate(),
    cameraPosition.y
  );
  /** `crossVec` of one end: `normalize((point - eye) x direction) * halfWidth`. */
  const offset = (point: typeof segA, direction: typeof dirA) => {
    const side = cross(point.xyz.sub(eye), direction.xyz);

    return side.div(max(length(side), 1e-6)).mul(segA.w.mul(widthScale));
  };
  const base = mix(segA.xyz, segB.xyz, corner.x);
  const shift = mix(offset(segA, dirA), offset(segB, dirB), corner.x);
  const vertex = base.add(shift.mul(corner.y));
  /** The sRGB decode of a byte-domain constant (the colour lands on the same byte over a dark sky). */
  const linear = sRGBTransferEOTF(colour.rgb) as Node<'vec3'>;
  const material = new MeshBasicNodeMaterial();

  const plain = mix(colour.rgb, linear, decode).mul(intensity);
  const animation =
    textures && onUnavailable && rule.strikeTexture
      ? strikeFrames(rule.strikeTexture, textures, onUnavailable)
      : undefined;
  let sample: TextureNode | undefined;
  material.colorNode = plain;
  material.opacityNode = colour.a;
  material.positionNode = vec3(vertex.x, vertex.z, vertex.y.negate());
  material.transparent = true;
  // `glBlendFunc(GL_SRC_ALPHA, GL_ONE)`, `glDepthMask(GL_FALSE)`, `glDisable(GL_CULL_FACE)` (`bin:0x504704..0x504744`).
  material.blending = CustomBlending;
  material.blendSrc = SrcAlphaFactor;
  material.blendDst = OneFactor;
  material.blendSrcAlpha = SrcAlphaFactor;
  material.blendDstAlpha = OneFactor;
  material.depthWrite = false;
  material.depthTest = true;
  material.side = DoubleSide;
  material.forceSinglePass = true;
  material.fog = rule.useFog;

  const mesh = new Mesh(geometry, material);

  mesh.name = 'lightning';
  // The segments are placed on the GPU from the camera; the quad's own bounds say nothing about where they draw.
  mesh.frustumCulled = false;
  // `SceneRenderImage::EndSort` (`lightning.cc:425`): the engine draws it after the other translucent images.
  mesh.renderOrder = 998;
  mesh.visible = false;

  const slots: StrikeSlot[] = Array.from({ length: MAX_STRIKES }, () => ({
    active: false,
    begun: 0,
    end: [0, 0, 0],
    index: 0,
    records: 0,
    targeted: false
  }));
  /** The targets chosen on the strike ticks: index, whether a bot is struck, its centre (a ring: no allocation per strike). */
  const chosenIndex = new Int32Array(TARGET_RING).fill(-1);
  const chosenHit = new Uint8Array(TARGET_RING);
  const chosenPoint = new Float32Array(TARGET_RING * 3);
  const targetOut = new Float32Array(3);
  let noted = 0;
  const geometryOut = new Float32Array(8);
  const thunderOut = new Float32Array(3);
  const scratch = new Vector3();
  const eyeTorque: [number, number, number] = [0, 0, 0];
  const deathAge = bridge.deathAge();
  let spawned = 0;
  let devStrikes = 0;
  let nextSlot = 0;
  let drawn = 0;

  ruleBlock(rule, block);
  bridge.setRule(block);

  /** Starts a strike with the given shape index at the Torque point `(x, y)`: the ray, the thunder, a pooled slot. */
  const begin = (
    index: number,
    pointX: number,
    pointY: number,
    seconds: number
  ) => {
    let x = pointX;
    let y = pointY;

    const slot = slots[nextSlot];

    if (slot === undefined) {
      return;
    }
    nextSlot = (nextSlot + 1) % MAX_STRIKES;
    // `processEvent`: cast from the top of the strike box to its bottom; `findHeight` is the fallback.
    const top = rule.scale[2] * 0.5 + rule.position[2];
    const bottom = rule.position[2] + -rule.scale[2] * 0.5;

    const place = index % TARGET_RING;
    // `processEvent` with a target: `strikePoint = objectCenter` (the bolts end on the bot's centre, the thunder is placed
    // there); without one, the ray's ground.
    const targeted = chosenIndex[place] === index && chosenHit[place] === 1;

    if (targeted) {
      x = chosenPoint[place * 3] ?? x;
      y = chosenPoint[place * 3 + 1] ?? y;
    }
    slot.active = true;
    slot.begun = seconds;
    slot.index = index;
    slot.targeted = targeted;
    slot.end[0] = x;
    slot.end[1] = y;
    slot.end[2] = targeted
      ? (chosenPoint[place * 3 + 2] ?? 0)
      : groundAt(x, y, top, bottom);
    // T-465: the Modern flash's envelope starts with the strike, at its end point (wall clock; nothing reads it in
    // Classic).
    flashEvents.note(performance.now() / 1000, index, x, y, slot.end[2]);

    // `scheduleThunder`: nothing without thunder sounds; the camera is the listener's place.
    if (rule.thunderSounds.length === 0) {
      return;
    }
    const failure = bridge.thunder(
      seed,
      index,
      [eyeTorque[0], eyeTorque[1]],
      [x, y],
      rule.thunderSounds.length,
      thunderOut
    );
    const profile = rule.thunderSounds[Math.trunc(thunderOut[2] ?? 0)];

    if (failure === 0 && profile !== undefined) {
      onThunder({
        delaySeconds: thunderOut[0] === 0 ? 0 : (thunderOut[1] ?? 0),
        position: [x, y, 0],
        profile
      });
    }
  };

  /**
   * Starts the strikes the sim tick has reached, writes every live strike's segments into the instance buffer at its age
   * (`seconds` on the animation clock), and draws what was written. `tick` is the match's server tick count (the
   * object ticks from the match's first tick: `HYPOTHESIS`, the original counts from when the mission loaded).
   */
  const update = (seconds: number, tick: number, camera: PerspectiveCamera) => {
    camera.getWorldPosition(scratch);
    eyeTorque[0] = scratch.x;
    eyeTorque[1] = -scratch.z;
    eyeTorque[2] = scratch.y;
    widthScale.value = lightningParams.widthScale;
    intensity.value = lightningParams.intensity;
    decode.value = lightningParams.decodeColour ? 1 : 0;

    if (block[PARAM_FLOATS - 1] !== lightningParams.jitterHz) {
      block[PARAM_FLOATS - 1] = lightningParams.jitterHz;
      bridge.setRule(block);
    }

    const due = bridge.strikesByTick(rule.strikesPerMinute, tick);

    // The tick went back (a match restart): the schedule starts over.
    spawned = Math.min(spawned, due);

    // A jump past the pool (a resume, a long stall) starts only the last strike: the older ones are over.
    spawned = Math.max(spawned, due - 1);
    while (spawned < due && bridge.strike(seed, spawned, geometryOut) === 0) {
      begin(spawned, geometryOut[2] ?? 0, geometryOut[3] ?? 0, seconds);
      spawned += 1;
    }

    let offset = 0;
    let youngest = deathAge;

    for (const slot of slots) {
      if (!slot.active) {
        continue;
      }
      const age = seconds - slot.begun;

      if (age > deathAge) {
        slot.active = false;
        slot.records = 0;
        continue;
      }
      youngest = Math.min(youngest, age);
      const room = (CAPACITY - offset) * RECORD_FLOATS;
      const count = Math.min(
        bridge.emit(seed, slot.index, age, slot.end),
        RECORDS_PER_STRIKE,
        Math.floor(room / RECORD_FLOATS)
      );

      instances.set(
        bridge.records().subarray(0, count * RECORD_FLOATS),
        offset * RECORD_FLOATS
      );
      slot.records = count;
      offset += count;
    }

    drawn = offset;
    geometry.instanceCount = drawn;
    buffer.needsUpdate = drawn > 0;
    mesh.visible = drawn > 0;
    const frame = animation?.frame(
      mesh.visible,
      Math.max(0, youngest / deathAge)
    );
    if (frame && !sample) {
      sample = texture(frame);
      material.colorNode = plain.mul(sample.rgb);
      material.needsUpdate = true;
    } else if (sample && frame) {
      sample.value = frame;
    } else if (sample) {
      sample = undefined;
      material.colorNode = plain;
      material.needsUpdate = true;
    }
  };

  /**
   * The sim tick `tick` was simulated: when it fires a strike, chooses its target from the session's state at that very
   * tick (`strikeRandomPoint` runs in the server's tick), so every peer holding the same state picks the same bot
   * (T-235). The draw begins the strike a frame later and reads this choice.
   */
  const onTick = (tick: number) => {
    if (target === undefined) {
      return;
    }
    const due = bridge.strikesByTick(rule.strikesPerMinute, tick);

    // The tick went back (a rollback, a restart): the strikes after it are chosen again.
    noted = Math.min(noted, due);
    // A jump past the pool starts only the last strike (as `update` does).
    noted = Math.max(noted, due - 1);
    while (noted < due) {
      const place = noted % TARGET_RING;

      chosenIndex[place] = noted;
      chosenHit[place] = target(noted, targetOut) ? 1 : 0;
      chosenPoint[place * 3] = targetOut[0] ?? 0;
      chosenPoint[place * 3 + 1] = targetOut[1] ?? 0;
      chosenPoint[place * 3 + 2] = targetOut[2] ?? 0;
      noted += 1;
    }
  };

  /**
   * The dev path: starts a strike now at the Torque point `(x, y)` (a shape index of its own, so it is not one the schedule
   * will use), for a map with no `Lightning` or between scheduled strikes.
   */
  const strikeAt = (x: number, y: number, seconds: number) => {
    begin(DEV_STRIKE_INDEX + devStrikes, x, y, seconds);
    devStrikes += 1;
  };

  /** What the dev seam reports. */
  const describe = () => ({
    active: slots
      .filter((slot) => slot.active)
      .map((slot) => ({
        end: [...slot.end],
        index: slot.index,
        records: slot.records,
        targeted: slot.targeted
      })),
    capacity: CAPACITY,
    drawn,
    name: rule.name,
    spawned,
    strikesPerMinute: rule.strikesPerMinute,
    thunderSounds: [...rule.thunderSounds],
    useFog: rule.useFog
  });

  /** Frees the geometry (with its instance buffer), the material and the module's scratch buffers. */
  const dispose = () => {
    animation?.clear();
    geometry.dispose();
    material.dispose();
    bridge.dispose();
  };

  return { describe, dispose, mesh, onTick, strikeAt, update };
};

/** One drawn `Lightning`. */
export type Lightning = ReturnType<typeof createLightning>;
