// T-534: feeds the ground drop rule (`render-kit/animation/ground-drop.ts`) for each drawn bot, and moves the body under
// the bot's holder by its offset. The holder keeps the simulation's interpolated transform, so what reads it (the camera,
// the nameplate anchor, the mission wall's eye, the drones that take the same transform cells) stays on the simulation
// position; the body, the weapon and pack mounted on its nodes, and the projected shadow cast from its meshes follow the
// drawn body. Nothing here is read by the simulation (INV-STRUCTURE-005).
//
// Ground heights, cheapest correct source per sample: the simulation's ray over terrain, statics and interiors
// (`simLoop.rayT`) and its terrain-only ray (`terrainCast.t`) say what is under the sample; where that is terrain the
// height is the drawn level-of-detail triangle's (`TerrainMesh.drawnHeight`, a binary search over the chunk-ordered index
// buffer, no mesh ray cast), else the collision surface, which the interiors and statics draw as they collide
// (`work/t-531/port-findings.md` cause 4: drawn equals collision under 1 mm near the eye). The two rays are cast again only
// when the bot moved or turned; the drawn terrain is read every frame, since it follows the eye.
import type { Object3D } from 'three/webgpu';

import type { GroundDropParams } from '../../render-kit/animation/ground-drop.ts';

import {
  createGroundDropState,
  dropTarget,
  stepGroundDrop,
  touchesGround,
  turnSamples
} from '../../render-kit/animation/ground-drop.ts';
import {
  readSoleFootprint,
  SOLE_SAMPLES
} from '../../render-kit/animation/sole-footprint.ts';

/** What the drop reads of the match. */
export type GroundDropSources = Readonly<{
  /** A bot definition's `boundingBox` half extents in x and y (`PlayerData.boundingBox`), or undefined. */
  box: (defId: string) => readonly [number, number] | undefined;
  /** The drawn terrain's height under a Torque point (`NaN` where it draws none or has no level of detail). */
  drawnTerrain?: (x: number, y: number) => number;
  /** The simulation's ray over terrain, statics and interiors: fraction of `from -> to`, `-1` for none. */
  rayT: (from: Point, to: Point) => number;
  /** The simulation's terrain-only ray: fraction of `from -> to`, `-1` for none. */
  terrainT: (from: Point, to: Point) => number;
  /** Whether a Torque point is in a `WaterBlock`. */
  water?: (x: number, y: number, z: number) => boolean;
}>;

/** A Torque point. */
type Point = [number, number, number];

/** The ray over each sample starts this far over the origin (under a ceiling: the box is 1.5 m tall), metres. */
const RAY_UP = 0.3;
/** The ray reaches this far under the origin, metres. */
const RAY_DOWN = 2.5;
/** Collision rays are cast again when the bot moved more than this, metres, or turned more than this, radians. */
const MOVED = 0.001;
/** Two grounds closer than this are the same surface, metres. */
const SAME = 0.002;
/** Box samples: its four world-aligned corners and its centre (the box never turns, `player_move.rs` `scaled_box`). */
const BOX_SAMPLES = 5;
/** Draws of a bot before its rest footprint may be read: its animator has adopted and posed the bones by then. */
const POSED_AFTER = 10;
/**
 * A rest footprint whose soles are further than this from the origin is a body not yet posed (the bind pose); it is read
 * again on a later draw. The idle root stands the converted soles 0.002-0.003 m over the origin
 * (`work/t-531/port-findings.md` cause 3), metres.
 */
const STANDING = 0.1;
/** Reads of a shape's footprint before it is given up as not standing (`null`: no drop for that shape). */
const READS = 120;
/** Every sample: the soles, then the box. */
const SAMPLES = SOLE_SAMPLES + BOX_SAMPLES;

/** One bot's drop: its state and its cached collision grounds. */
export type BotGroundDrop = {
  /** Collision ground under each sample, `NaN` for none. */
  readonly collision: Float64Array;
  /** Draws of this bot so far (the footprint waits for `POSED_AFTER`). */
  draws: number;
  /** This frame's grounded inputs, for the debug seam: alive, in water, touching the ground (1 or 0). */
  readonly flags: Uint8Array;
  /** Ground under each sample used this frame (the drawn terrain where the collision ground is terrain). */
  readonly grounds: Float64Array;
  /** The pose the collision grounds were cast for: x, y, z, yaw. */
  readonly last: Float64Array;
  /** The body-local samples the rule last read (the shape's), for the debug seam; undefined until known. */
  samples: Float64Array | undefined;
  readonly state: ReturnType<typeof createGroundDropState>;
  /** 1 where the collision ground under a sample is terrain. */
  readonly terrain: Uint8Array;
  /** World x y of each sample. */
  readonly xy: Float64Array;
};

/** A fresh per-bot record, made with the bot's object. */
export const createBotGroundDrop = (): BotGroundDrop => ({
  collision: new Float64Array(SAMPLES),
  draws: 0,
  flags: new Uint8Array(3),
  grounds: new Float64Array(SAMPLES),
  last: new Float64Array([Number.NaN, Number.NaN, Number.NaN, Number.NaN]),
  samples: undefined,
  state: createGroundDropState(),
  terrain: new Uint8Array(SAMPLES),
  xy: new Float64Array(SAMPLES * 2)
});

/** What `update` needs of one bot this frame, written in place by the driver. */
export type GroundDropInput = {
  /** The bot is alive (a dead, parked or destroyed bot is drawn where the simulation put it). */
  alive: boolean;
  defId: string;
  /** The frame's seconds. */
  dt: number;
  /** The bot's drawn object (its transform is the simulation's). */
  holder: Object3D;
  /** The skinned shape under the holder; its parent is the body pivot the offset moves. */
  model: Object3D;
  /** The bot's action thread plays its idle root (the rest footprint is read in it). */
  resting: boolean;
  x: number;
  y: number;
  yaw: number;
  z: number;
};

/**
 * Builds the drop over the match's ground sources. `update` writes the body pivot's height under the holder and returns
 * the offset (metres, negative lowers); it allocates nothing after a shape's footprint is read.
 */
export const createGroundDropDriver = (
  sources: GroundDropSources,
  params: GroundDropParams
) => {
  /** Each shape's sole samples, read once (`null`: the shape has no skinned feet). */
  const footprints = new Map<string, Float64Array | null>();
  /** Body-local samples per shape: the soles, then the box (filled when its footprint is read). */
  const samples = new Map<string, Float64Array>();
  /** Footprint reads per shape that found the body not yet standing. */
  const reads = new Map<string, number>();
  const from: Point = [0, 0, 0];
  const to: Point = [0, 0, 0];
  /** The drawn body's local samples of the shape, or undefined while they are unknown. */
  const samplesOf = (input: GroundDropInput, draws: number) => {
    const known = samples.get(input.defId);

    if (known !== undefined || footprints.get(input.defId) === null)
      return known;

    const box = sources.box(input.defId);

    // The rest footprint is read with no offset on the body and the bot in its idle pose.
    if (
      box === undefined ||
      !input.resting ||
      draws < POSED_AFTER ||
      input.model.parent === null
    )
      return undefined;

    const pivot = input.model.parent;
    const held = pivot.position.y;

    pivot.position.y = 0;

    const soles = readSoleFootprint(input.holder, input.model);

    pivot.position.y = held;

    if (soles === undefined) {
      footprints.set(input.defId, null);

      return undefined;
    }

    for (let i = 2; i < soles.length; i += 3) {
      if (!(Math.abs(soles[i] ?? Number.NaN) <= STANDING)) {
        const count = (reads.get(input.defId) ?? 0) + 1;

        reads.set(input.defId, count);
        if (count >= READS) footprints.set(input.defId, null);

        return undefined;
      }
    }

    footprints.set(input.defId, soles);

    const all = new Float64Array(SAMPLES * 3);
    const [hx, hy] = box;
    const corners = [-hx, -hy, hx, -hy, hx, hy, -hx, hy, 0, 0];

    all.set(soles);
    for (let c = 0; c < BOX_SAMPLES; c += 1) {
      all[(SOLE_SAMPLES + c) * 3] = corners[c * 2] ?? 0;
      all[(SOLE_SAMPLES + c) * 3 + 1] = corners[c * 2 + 1] ?? 0;
    }
    samples.set(input.defId, all);

    return all;
  };

  /** Casts the collision rays under every sample of `drop` (the box ones unturned). */
  const cast = (drop: BotGroundDrop, input: GroundDropInput) => {
    const span = RAY_UP + RAY_DOWN;

    for (let i = 0; i < SAMPLES; i += 1) {
      const x = drop.xy[i * 2] ?? 0;
      const y = drop.xy[i * 2 + 1] ?? 0;

      from[0] = x;
      from[1] = y;
      from[2] = input.z + RAY_UP;
      to[0] = x;
      to[1] = y;
      to[2] = input.z - RAY_DOWN;

      const t = sources.rayT(from, to);
      const ground = t < 0 ? Number.NaN : input.z + RAY_UP - t * span;
      const tt = t < 0 ? -1 : sources.terrainT(from, to);
      const terrain = tt < 0 ? Number.NaN : input.z + RAY_UP - tt * span;

      drop.collision[i] = ground;
      drop.terrain[i] = Math.abs(ground - terrain) <= SAME ? 1 : 0;
    }

    drop.last[0] = input.x;
    drop.last[1] = input.y;
    drop.last[2] = input.z;
    drop.last[3] = input.yaw;
  };

  /** Moves one bot's body onto the drawn ground for this frame; returns the offset. */
  const update = (drop: BotGroundDrop, input: GroundDropInput) => {
    const pivot = input.model.parent;
    drop.draws += 1;

    const local =
      params.mode === 'drop' ? samplesOf(input, drop.draws) : undefined;

    if (pivot === null) return 0;

    drop.samples = local;

    if (local === undefined) {
      pivot.position.y = stepGroundDrop(drop.state, 0, false, input.dt, params);

      return pivot.position.y;
    }

    // The soles turn with the body; the box corners stay world-aligned.
    turnSamples(local, SOLE_SAMPLES, input.yaw, input.x, input.y, drop.xy);
    for (let c = SOLE_SAMPLES; c < SAMPLES; c += 1) {
      drop.xy[c * 2] = input.x + (local[c * 3] ?? 0);
      drop.xy[c * 2 + 1] = input.y + (local[c * 3 + 1] ?? 0);
    }

    const { last } = drop;

    if (
      !(Math.abs((last[0] ?? 0) - input.x) <= MOVED) ||
      !(Math.abs((last[1] ?? 0) - input.y) <= MOVED) ||
      !(Math.abs((last[2] ?? 0) - input.z) <= MOVED) ||
      !(Math.abs((last[3] ?? 0) - input.yaw) <= MOVED)
    ) {
      cast(drop, input);
    }

    for (let i = 0; i < SAMPLES; i += 1) {
      const collision = drop.collision[i] ?? Number.NaN;
      const drawn =
        drop.terrain[i] === 1 && sources.drawnTerrain !== undefined
          ? sources.drawnTerrain(drop.xy[i * 2] ?? 0, drop.xy[i * 2 + 1] ?? 0)
          : Number.NaN;

      drop.grounds[i] = Number.isNaN(drawn) ? collision : drawn;
    }

    const wet = sources.water?.(input.x, input.y, input.z) ?? false;
    const touches = touchesGround(
      input.z,
      drop.collision,
      SAMPLES,
      params.contact
    );
    const grounded = input.alive && !wet && touches;

    drop.flags[0] = input.alive ? 1 : 0;
    drop.flags[1] = wet ? 1 : 0;
    drop.flags[2] = touches ? 1 : 0;
    const target = grounded
      ? dropTarget(input.z, local, drop.grounds, SOLE_SAMPLES, params)
      : 0;

    pivot.position.y = stepGroundDrop(
      drop.state,
      target,
      grounded,
      input.dt,
      params
    );

    return pivot.position.y;
  };

  return { update };
};

/** The drop the driver calls per bot. */
export type GroundDropDriver = ReturnType<typeof createGroundDropDriver>;
