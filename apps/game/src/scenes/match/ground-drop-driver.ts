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
// when the sample moved; the drawn terrain is read every frame, since it follows the eye.
//
// T-535: mode `ik` samples the soles where the animation puts them this frame (each foot bone's sole corners, read once
// per shape in the foot's own frame), drops the body to the lower planted foot's ground, then bends each leg with the
// two-bone solve (`render-kit/animation/foot-ik.ts`) and tilts the foot to the ground. It runs after the animator wrote
// the pose to the bones and before the renderer builds the world and skinning matrices, and writes bone matrices only.
import type { Object3D } from 'three/webgpu';

import { Matrix4, Quaternion } from 'three/webgpu';

import type { GroundDropParams } from '../../render-kit/animation/ground-drop.ts';

import {
  ankleHeight,
  groundNormal,
  IK_ANKLE,
  IK_CELLS,
  IK_HIP,
  IK_KNEE,
  IK_OUT_ANKLE,
  IK_OUT_KNEE,
  IK_POLE,
  IK_REACH,
  IK_TARGET,
  IK_WEIGHT,
  plantWeight,
  rotationBetween,
  scaleRotation,
  solveTwoBone
} from '../../render-kit/animation/foot-ik.ts';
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
  /** The eye the frame is drawn from (its world matrix); the leg solve skips bots past `ikRange` of it (T-535). */
  eye?: Object3D;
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
/** A sample's collision ray is cast again when the sample or the origin's height moved more than this, metres. */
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
/** Corners per sole (`sole-footprint.ts`). */
const CORNERS = SOLE_SAMPLES / 2;
/** The leg bones of a Bip01 rig, per side: thigh, calf, foot (the converted Bot01 shapes' node names). */
const LEG_BONES = [
  /L[ _]Thigh$/i,
  /L[ _]Calf$/i,
  /L[ _]Foot$/i,
  /R[ _]Thigh$/i,
  /R[ _]Calf$/i,
  /R[ _]Foot$/i
] as const;
/** Slots of a bot's `ik` cells (debug seam and state). */
export const IK_STATE = {
  /** 1 when the bot was past `ikRange` last frame. */
  far: 11,
  /** Each foot's sole height over the origin in the clip, metres. */
  heightL: 3,
  heightR: 4,
  /** How far the solve moved each ankle up, metres (0 when not solved). */
  liftL: 5,
  liftR: 6,
  /** Milliseconds this bot's whole `ik` update took this frame (samples, rays, target, solve), while `timed` is set. */
  ms: 10,
  /** Each foot's planted weight, eased (left, right). */
  plantL: 1,
  plantR: 2,
  /** 0 to 1: eases to 0 where the solve is not seen or the lower foot is past `maxDrop` (the body takes T-534's drop). */
  reach: 0,
  /** 1 when each leg reached its target this frame. */
  reachedL: 8,
  reachedR: 9,
  /** 1 when the solve ran this frame (in range, grounded), else 0. */
  solved: 7
} as const;
/** Cells of a bot's `ik` state. */
const IK_STATE_CELLS = 12;

/** One bot's drop: its state and its cached collision grounds. */
export type BotGroundDrop = {
  /** Each leg's bone chain from the model down to the foot (left, right; T-535), `null` without legs, undefined until looked up. */
  chains: null | readonly (readonly Object3D[])[] | undefined;
  /** Collision ground under each sample, `NaN` for none. */
  readonly collision: Float64Array;
  /** The sole corners where the animation puts them this frame, scene axes (`ik` mode), body offset 0. */
  readonly corners: Float64Array;
  /** Draws of this bot so far (the footprint waits for `POSED_AFTER`). */
  draws: number;
  /** This frame's grounded inputs, for the debug seam: alive, in water, touching the ground (1 or 0). */
  readonly flags: Uint8Array;
  /** Ground under each sample used this frame (the drawn terrain where the collision ground is terrain). */
  readonly grounds: Float64Array;
  /** The leg solve's state (`IK_STATE` slots). */
  readonly ik: Float64Array;
  /** Where each sample's collision ray was cast: x, y per sample, then the origin's z. */
  readonly last: Float64Array;
  /** The body-local samples the rule last read (the shape's), for the debug seam; undefined until known. */
  samples: Float64Array | undefined;
  readonly state: ReturnType<typeof createGroundDropState>;
  /** 1 where the collision ground under a sample is terrain. */
  readonly terrain: Uint8Array;
  /** Times each `ik` update into the `ms` cell (set through the debug seam; off in play). */
  timed: boolean;
  /** World x y of each sample. */
  readonly xy: Float64Array;
};

/** A shape's sole corners in each foot bone's frame, and each sole's normal there (read once per shape). */
type FootRig = {
  /** `CORNERS` x y z per foot (left then right), foot-bone local. */
  readonly corners: Float64Array;
  /** The sole's up direction in each foot bone's frame (left then right). */
  readonly normals: Float64Array;
};

/** A fresh per-bot record, made with the bot's object. */
export const createBotGroundDrop = (): BotGroundDrop => ({
  chains: undefined,
  collision: new Float64Array(SAMPLES),
  corners: new Float64Array(SOLE_SAMPLES * 3),
  draws: 0,
  flags: new Uint8Array(3),
  grounds: new Float64Array(SAMPLES),
  ik: new Float64Array(IK_STATE_CELLS).fill(1, 0, 3),
  last: new Float64Array(SAMPLES * 2 + 1).fill(Number.NaN),
  samples: undefined,
  state: createGroundDropState(),
  terrain: new Uint8Array(SAMPLES),
  timed: false,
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
  /** The bot's action thread plays its idle root with its transition finished (the rest footprint is read in it; T-535). */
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
  /** Each shape's sole corners in its foot bones' frames (`ik` mode), `null` for a shape without leg bones. */
  const footRigs = new Map<string, FootRig | null>();
  /** Footprint reads per shape that found the body not yet standing. */
  const reads = new Map<string, number>();
  const from: Point = [0, 0, 0];
  const to: Point = [0, 0, 0];
  // Scratch of the leg solve, made once (no allocation per frame).
  const io = new Float64Array(IK_CELLS);
  /** Vectors for `rotationBetween`: a at 0, b at 3. */
  const pair = new Float64Array(6);
  /** Rotation quaternions: the thigh's at 0, the calf's at 4, the foot's tilt at 8. */
  const turns = new Float64Array(12);
  /** One sole's corners (x, ground, z) for `groundNormal`, then the ground normal at 12. */
  const plane = new Float64Array(15);
  /** One sole's corner offsets from the ankle after the tilt. */
  const rel = new Float64Array(CORNERS * 3);
  /** Grounds under both soles' corners. */
  const soleGrounds = new Float64Array(SOLE_SAMPLES);
  /** Per foot: the tilt quaternion (`prepareFeet`), the ankle height it needs, and the ankle's height at offset 0. */
  const tilts = new Float64Array(8);
  const need = new Float64Array(2);
  const ankles = new Float64Array(2);
  /** The ground's unlimited normal under the sole `prepareFeet` is on. */
  const slope = new Float64Array(3);
  /** `ikTarget`'s result: the body target, and 1 when the lower foot's drop fits the clamp. */
  const bodyCells = new Float64Array(2);
  const quaternion = new Quaternion();
  const turn = new Matrix4();
  const inverse = new Matrix4();
  const footBefore = new Matrix4();
  const world = new Matrix4();

  /** Each leg's chain of nodes from the model down to its foot (thigh, calf and foot at the end), or null. */
  const chainsOf = (model: Object3D) => {
    const found: (Object3D | undefined)[] = LEG_BONES.map(() => undefined);

    model.traverse((node) => {
      LEG_BONES.forEach((pattern, index) => {
        if (found[index] === undefined && pattern.test(node.name))
          found[index] = node;
      });
    });

    const chains: Object3D[][] = [];

    for (let side = 0; side < 2; side += 1) {
      const thigh = found[side * 3];
      const calf = found[side * 3 + 1];
      const foot = found[side * 3 + 2];

      if (
        thigh === undefined ||
        calf === undefined ||
        foot?.parent !== calf ||
        calf.parent !== thigh
      )
        return null;

      const chain: Object3D[] = [];

      for (
        let node: null | Object3D = foot;
        node !== null;
        node = node.parent
      ) {
        chain.unshift(node);
        if (node === model) break;
      }

      if (chain[0] !== model) return null;
      chains.push(chain);
    }

    return chains;
  };

  /** Brings each chain node's world matrix up to date from its parent's (the pivot and holder first). */
  const updateChains = (
    chains: readonly (readonly Object3D[])[],
    pivot: Object3D
  ) => {
    pivot.updateWorldMatrix(true, false);
    for (const chain of chains) {
      for (const node of chain) {
        if (node.matrixAutoUpdate) node.updateMatrix();
        if (node.parent !== null)
          node.matrixWorld.multiplyMatrices(
            node.parent.matrixWorld,
            node.matrix
          );
      }
    }
  };

  /**
   * Reads a shape's foot rig from a bot posed at rest with the body offset at 0: each sole corner and the up direction in
   * its foot bone's frame. Action path, once per shape (it allocates).
   */
  const readFootRig = (
    holder: Object3D,
    chains: readonly (readonly Object3D[])[],
    soles: Float64Array
  ): FootRig => {
    const corners = new Float64Array(SOLE_SAMPLES * 3);
    const normals = new Float64Array(6);
    const toFoot = new Matrix4();
    const point = new Matrix4();

    for (let side = 0; side < 2; side += 1) {
      const foot = chains[side]?.at(-1);

      if (foot === undefined) continue;

      toFoot.copy(foot.matrixWorld).invert();

      for (let c = 0; c < CORNERS; c += 1) {
        const at = (side * CORNERS + c) * 3;
        // Holder-local Torque (x, y north, z up) to scene (x, y up, z south), then to world, then to the foot's frame.
        const e = point
          .makeTranslation(
            soles[at] ?? 0,
            soles[at + 2] ?? 0,
            -(soles[at + 1] ?? 0)
          )
          .premultiply(holder.matrixWorld)
          .premultiply(toFoot).elements;

        corners[at] = e[12];
        corners[at + 1] = e[13];
        corners[at + 2] = e[14];
      }

      // World up in the foot's frame (direction only).
      const e = toFoot.elements;
      const nx = e[4];
      const ny = e[5];
      const nz = e[6];
      const len = Math.hypot(nx, ny, nz) || 1;

      normals[side * 3] = nx / len;
      normals[side * 3 + 1] = ny / len;
      normals[side * 3 + 2] = nz / len;
    }

    return { corners, normals };
  };

  /** The drawn body's local samples of the shape, or undefined while they are unknown. */
  const samplesOf = (drop: BotGroundDrop, input: GroundDropInput) => {
    const known = samples.get(input.defId);

    if (known !== undefined || footprints.get(input.defId) === null)
      return known;

    const box = sources.box(input.defId);

    // The rest footprint is read with no offset on the body and the bot in its idle pose.
    if (
      box === undefined ||
      !input.resting ||
      drop.draws < POSED_AFTER ||
      input.model.parent === null
    )
      return undefined;

    const pivot = input.model.parent;
    const held = pivot.position.y;

    pivot.position.y = 0;

    const soles = readSoleFootprint(input.holder, input.model);
    let standing = soles !== undefined;

    for (let i = 2; soles !== undefined && i < soles.length; i += 3) {
      if (!(Math.abs(soles[i] ?? Number.NaN) <= STANDING)) standing = false;
    }

    // `readSoleFootprint` brought every world matrix up to date with the offset at 0: the foot rig is read in that pose.
    if (soles !== undefined && standing) {
      drop.chains ??= chainsOf(input.model);
      footRigs.set(
        input.defId,
        drop.chains === null
          ? null
          : readFootRig(input.holder, drop.chains, soles)
      );
    }

    pivot.position.y = held;

    if (soles === undefined) {
      footprints.set(input.defId, null);

      return undefined;
    }

    if (!standing) {
      const count = (reads.get(input.defId) ?? 0) + 1;

      reads.set(input.defId, count);
      if (count >= READS) footprints.set(input.defId, null);

      return undefined;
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

  /** Casts the collision ray under each sample of `drop` that moved since its last ray. */
  const cast = (drop: BotGroundDrop, input: GroundDropInput) => {
    const span = RAY_UP + RAY_DOWN;
    const { last } = drop;
    const raised = !(Math.abs((last[SAMPLES * 2] ?? 0) - input.z) <= MOVED);

    for (let i = 0; i < SAMPLES; i += 1) {
      const x = drop.xy[i * 2] ?? 0;
      const y = drop.xy[i * 2 + 1] ?? 0;

      if (
        !raised &&
        Math.abs((last[i * 2] ?? 0) - x) <= MOVED &&
        Math.abs((last[i * 2 + 1] ?? 0) - y) <= MOVED
      )
        continue;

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
      last[i * 2] = x;
      last[i * 2 + 1] = y;
    }

    last[SAMPLES * 2] = input.z;
  };

  /**
   * Writes the animated sole corners (scene axes, body offset 0) into `drop.corners` and their Torque x y into the sole
   * samples, and each foot's sole height over the origin into the `ik` cells. The chains are up to date.
   */
  const placeCorners = (
    drop: BotGroundDrop,
    rig: FootRig,
    chains: readonly (readonly Object3D[])[],
    originY: number
  ) => {
    for (let side = 0; side < 2; side += 1) {
      const e = chains[side]?.at(-1)?.matrixWorld.elements;
      let low = Number.POSITIVE_INFINITY;

      if (e === undefined) continue;

      for (let c = 0; c < CORNERS; c += 1) {
        const at = (side * CORNERS + c) * 3;
        const lx = rig.corners[at] ?? 0;
        const ly = rig.corners[at + 1] ?? 0;
        const lz = rig.corners[at + 2] ?? 0;
        const x = e[0] * lx + e[4] * ly + e[8] * lz + e[12];
        const y = e[1] * lx + e[5] * ly + e[9] * lz + e[13];
        const z = e[2] * lx + e[6] * ly + e[10] * lz + e[14];

        drop.corners[at] = x;
        drop.corners[at + 1] = y;
        drop.corners[at + 2] = z;
        drop.xy[(side * CORNERS + c) * 2] = x;
        drop.xy[(side * CORNERS + c) * 2 + 1] = -z;
        if (y < low) low = y;
      }

      drop.ik[side === 0 ? IK_STATE.heightL : IK_STATE.heightR] = low - originY;
    }
  };

  /**
   * Per foot, with the body offset at 0 and the chains up to date: the tilt that turns its sole onto the ground under its
   * corners (at most `maxTilt`, a planted-weight part of the way) into `tilts`, and the ankle height that rests the
   * tilted sole's lowest corner at the clearance into `need` (`NaN` without ground). `ankles` keeps each ankle's height.
   */
  const prepareFeet = (
    drop: BotGroundDrop,
    rig: FootRig,
    chains: readonly (readonly Object3D[])[]
  ) => {
    for (let side = 0; side < 2; side += 1) {
      const fe = chains[side]?.at(-1)?.matrixWorld.elements;
      let grounded = 0;

      need[side] = Number.NaN;
      tilts[side * 4] = 0;
      tilts[side * 4 + 1] = 0;
      tilts[side * 4 + 2] = 0;
      tilts[side * 4 + 3] = 1;

      if (fe === undefined) continue;

      const ax = fe[12];
      const ay = fe[13];
      const az = fe[14];

      ankles[side] = ay;

      for (let c = 0; c < CORNERS; c += 1) {
        const i = side * CORNERS + c;
        const ground = drop.grounds[i] ?? Number.NaN;

        soleGrounds[side * CORNERS + c] = ground;
        plane[c * 3] = drop.corners[i * 3] ?? 0;
        plane[c * 3 + 1] = Number.isNaN(ground)
          ? (drop.corners[i * 3 + 1] ?? 0)
          : ground;
        plane[c * 3 + 2] = drop.corners[i * 3 + 2] ?? 0;
        if (!Number.isNaN(ground)) grounded += 1;
      }

      if (grounded === 0) continue;

      // The tilt: the sole's up direction now onto the ground's normal (limited), a planted-weight part of the way.
      groundNormal(plane, (params.maxTilt * Math.PI) / 180, 1, plane, 12);
      // The ground's own (unlimited) normal, to follow its height where the tilt moves a corner.
      groundNormal(plane, Math.PI / 2, 1, slope, 0);

      const nx = rig.normals[side * 3] ?? 0;
      const ny = rig.normals[side * 3 + 1] ?? 1;
      const nz = rig.normals[side * 3 + 2] ?? 0;

      pair[0] = fe[0] * nx + fe[4] * ny + fe[8] * nz;
      pair[1] = fe[1] * nx + fe[5] * ny + fe[9] * nz;
      pair[2] = fe[2] * nx + fe[6] * ny + fe[10] * nz;
      pair[3] = plane[12] ?? 0;
      pair[4] = plane[13] ?? 1;
      pair[5] = plane[14] ?? 0;
      rotationBetween(pair, 0, 3, tilts, side * 4);
      scaleRotation(
        tilts,
        side * 4,
        drop.ik[side === 0 ? IK_STATE.plantL : IK_STATE.plantR] ?? 0
      );

      // Corner offsets from the ankle after the tilt; the ankle height that rests the lowest on its ground.
      quaternion.set(
        tilts[side * 4] ?? 0,
        tilts[side * 4 + 1] ?? 0,
        tilts[side * 4 + 2] ?? 0,
        tilts[side * 4 + 3] ?? 1
      );
      turn.makeRotationFromQuaternion(quaternion);

      const te = turn.elements;

      for (let c = 0; c < CORNERS; c += 1) {
        const i = side * CORNERS + c;
        const rx = (drop.corners[i * 3] ?? 0) - ax;
        const ry = (drop.corners[i * 3 + 1] ?? 0) - ay;
        const rz = (drop.corners[i * 3 + 2] ?? 0) - az;

        rel[c * 3] = te[0] * rx + te[4] * ry + te[8] * rz;
        rel[c * 3 + 1] = te[1] * rx + te[5] * ry + te[9] * rz;
        rel[c * 3 + 2] = te[2] * rx + te[6] * ry + te[10] * rz;

        // The tilt turns the sole about the ankle, which moves the corner across the ground: its ground follows the
        // ground's plane by that move (a 28 degree tilt moves a corner 0.08 m under the ankle about 0.04 m).
        const ground = soleGrounds[side * CORNERS + c] ?? Number.NaN;
        const sy = slope[1] ?? 1;

        soleGrounds[side * CORNERS + c] =
          ground -
          ((slope[0] ?? 0) * ((rel[c * 3] ?? 0) - rx) +
            (slope[2] ?? 0) * ((rel[c * 3 + 2] ?? 0) - rz)) /
            (sy > 0 ? sy : 1);
      }

      need[side] = ankleHeight(
        rel,
        soleGrounds,
        side * CORNERS,
        CORNERS,
        params.clearance
      );
    }
  };

  /**
   * The `ik` body target. `near` is the drop that rests the nearer untilted sole at the clearance (T-534's, what is drawn
   * where the solve does not run); `low` the one that rests the lower planted foot's tilted sole (each foot's offset
   * blended towards `near` by `1 - planted weight`, so a swinging foot does not pull the body down). The target is
   * `near + (low - near) * reach`, clamped to `[-maxDrop, maxLift]`. Writes into `bodyCells` the target (0) and whether
   * `low` fits the clamp (1).
   */
  const ikTarget = (
    drop: BotGroundDrop,
    chains: readonly (readonly Object3D[])[]
  ) => {
    let near = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < SOLE_SAMPLES; i += 1) {
      const ground = drop.grounds[i] ?? Number.NaN;

      if (Number.isNaN(ground)) continue;

      const offset =
        params.clearance - ((drop.corners[i * 3 + 1] ?? 0) - ground);

      if (offset > near) near = offset;
    }

    if (near === Number.NEGATIVE_INFINITY) {
      bodyCells[0] = 0;
      bodyCells[1] = 0;

      return;
    }

    let low = Number.POSITIVE_INFINITY;

    for (let side = 0; side < 2; side += 1) {
      const wanted = need[side] ?? Number.NaN;
      const plant =
        drop.ik[side === 0 ? IK_STATE.plantL : IK_STATE.plantR] ?? 0;
      const offset = Number.isNaN(wanted)
        ? near
        : plant * (wanted - (ankles[side] ?? 0)) + (1 - plant) * near;

      if (offset < low) low = offset;
    }

    const target = near + (low - near) * (drop.ik[IK_STATE.reach] ?? 0);

    bodyCells[0] =
      target < -params.maxDrop
        ? -params.maxDrop
        : target > params.maxLift
          ? params.maxLift
          : target;
    bodyCells[1] = low >= -params.maxDrop && low <= params.maxLift ? 1 : 0;

    // Each planted leg must reach its ankle target with the body at `low`, at full weight: the hip moves down by `low`,
    // the target stays; the leg spans from its fold (|thigh - calf|) to `IK_REACH` of its length, from this frame's pose.
    // Judged on geometry, not on last frame's solve, so the fallback cannot hold itself on.
    for (let side = 0; side < 2 && bodyCells[1] === 1; side += 1) {
      const chain = chains[side];
      const wanted = need[side] ?? Number.NaN;
      const plant =
        drop.ik[side === 0 ? IK_STATE.plantL : IK_STATE.plantR] ?? 0;

      if (chain === undefined || Number.isNaN(wanted) || plant <= 1e-3)
        continue;

      const he = chain.at(-3)?.matrixWorld.elements;
      const ke = chain.at(-2)?.matrixWorld.elements;
      const fe = chain.at(-1)?.matrixWorld.elements;

      if (he === undefined || ke === undefined || fe === undefined) continue;

      const thigh = Math.hypot(
        ke[12] - he[12],
        ke[13] - he[13],
        ke[14] - he[14]
      );
      const calf = Math.hypot(
        fe[12] - ke[12],
        fe[13] - ke[13],
        fe[14] - ke[14]
      );
      const span = Math.hypot(
        fe[12] - he[12],
        wanted - (he[13] + low),
        fe[14] - he[14]
      );
      // 1 cm: a leg at its fold or stretch limit flips with the idle's breathing on a 1 mm margin; a clamp of 1 cm leaves the
      // sole within 1 cm of its target.
      const tolerance = 0.01;
      // A leg reaches whatever is within the span its pose already has: the idle legs stand nearly straight, past
      // `IK_REACH` on some frames, and the lower foot's target is its own ankle.
      const now = Math.hypot(fe[12] - he[12], fe[13] - he[13], fe[14] - he[14]);
      const longest = Math.max((thigh + calf) * IK_REACH, now);
      const shortest = Math.min(
        Math.abs(thigh - calf) + (thigh + calf) * (1 - IK_REACH),
        now
      );

      if (span > longest + tolerance || span < shortest - tolerance)
        bodyCells[1] = 0;
    }
  };

  /** Rotates `m` by the quaternion at `turns[at]` about the world point (x, y, z), in place. */
  const turnAbout = (
    m: Matrix4,
    at: number,
    x: number,
    y: number,
    z: number
  ) => {
    quaternion.set(
      turns[at] ?? 0,
      turns[at + 1] ?? 0,
      turns[at + 2] ?? 0,
      turns[at + 3] ?? 1
    );
    turn.makeRotationFromQuaternion(quaternion);
    m.elements[12] = m.elements[12] - x;
    m.elements[13] = m.elements[13] - y;
    m.elements[14] = m.elements[14] - z;
    m.premultiply(turn);
    m.elements[12] = m.elements[12] + x;
    m.elements[13] = m.elements[13] + y;
    m.elements[14] = m.elements[14] + z;
  };

  /** Sets `node.matrix` so its world matrix is `world` under its parent, and keeps `world` as its world matrix. */
  const writeLocal = (node: Object3D, target: Matrix4) => {
    const parent = node.parent;

    if (parent === null) return;

    inverse.copy(parent.matrixWorld).invert();
    node.matrix.multiplyMatrices(inverse, target);
    node.matrixWorld.copy(target);
    node.matrixWorldNeedsUpdate = true;
  };

  /**
   * Solves one leg (side 0 left, 1 right) with the body offset applied and the chains up to date: puts the ankle at the
   * height `prepareFeet` found, `weight` of the way, bends thigh and calf with `solveTwoBone`, tilts the foot by its
   * tilt scaled by `tiltScale`, and writes the three bones' matrices. Returns whether the leg reached its target.
   */
  const solveLeg = (
    drop: BotGroundDrop,
    chain: readonly Object3D[],
    side: number,
    weight: number,
    tiltScale: number
  ) => {
    const foot = chain.at(-1);
    const calf = chain.at(-2);
    const thigh = chain.at(-3);
    const height = need[side] ?? Number.NaN;

    if (
      foot === undefined ||
      calf === undefined ||
      thigh === undefined ||
      Number.isNaN(height)
    )
      return true;

    const fe = foot.matrixWorld.elements;
    const ax = fe[12];
    const ay = fe[13];
    const az = fe[14];
    const ce = calf.matrixWorld.elements;
    const he = thigh.matrixWorld.elements;

    io[IK_HIP] = he[12];
    io[IK_HIP + 1] = he[13];
    io[IK_HIP + 2] = he[14];
    io[IK_KNEE] = ce[12];
    io[IK_KNEE + 1] = ce[13];
    io[IK_KNEE + 2] = ce[14];
    io[IK_ANKLE] = ax;
    io[IK_ANKLE + 1] = ay;
    io[IK_ANKLE + 2] = az;
    io[IK_TARGET] = ax;
    io[IK_TARGET + 1] = height;
    io[IK_TARGET + 2] = az;
    io[IK_WEIGHT] = weight;
    solveTwoBone(io);

    // Reached: the solved ankle is within 1 mm of the weighted target (a clamp of a nearly straight leg moves less).
    const reached =
      Math.abs((io[IK_OUT_ANKLE + 1] ?? 0) - (ay + (height - ay) * weight)) <=
      0.001;

    drop.ik[side === 0 ? IK_STATE.liftL : IK_STATE.liftR] =
      (io[IK_OUT_ANKLE + 1] ?? 0) - ay;

    // Thigh: turn about the hip so the knee lands on the solved knee.
    footBefore.copy(foot.matrixWorld);
    for (let k = 0; k < 3; k += 1) {
      pair[k] = (io[IK_KNEE + k] ?? 0) - (io[IK_HIP + k] ?? 0);
      pair[3 + k] = (io[IK_OUT_KNEE + k] ?? 0) - (io[IK_HIP + k] ?? 0);
    }
    rotationBetween(pair, 0, 3, turns, 0);
    world.copy(thigh.matrixWorld);
    turnAbout(world, 0, io[IK_HIP], io[IK_HIP + 1] ?? 0, io[IK_HIP + 2] ?? 0);
    writeLocal(thigh, world);

    // Calf: under the turned thigh, turn about the knee so the ankle lands on the solved ankle.
    calf.matrixWorld.multiplyMatrices(thigh.matrixWorld, calf.matrix);
    foot.matrixWorld.multiplyMatrices(calf.matrixWorld, foot.matrix);

    const kx = calf.matrixWorld.elements[12];
    const ky = calf.matrixWorld.elements[13];
    const kz = calf.matrixWorld.elements[14];

    pair[0] = foot.matrixWorld.elements[12] - kx;
    pair[1] = foot.matrixWorld.elements[13] - ky;
    pair[2] = foot.matrixWorld.elements[14] - kz;
    pair[3] = (io[IK_OUT_ANKLE] ?? 0) - kx;
    pair[4] = (io[IK_OUT_ANKLE + 1] ?? 0) - ky;
    pair[5] = (io[IK_OUT_ANKLE + 2] ?? 0) - kz;
    rotationBetween(pair, 0, 3, turns, 4);
    world.copy(calf.matrixWorld);
    turnAbout(world, 4, kx, ky, kz);
    writeLocal(calf, world);

    // Foot: its animated orientation tilted to the ground, at the solved ankle.
    turns[8] = tilts[side * 4] ?? 0;
    turns[9] = tilts[side * 4 + 1] ?? 0;
    turns[10] = tilts[side * 4 + 2] ?? 0;
    turns[11] = tilts[side * 4 + 3] ?? 1;
    scaleRotation(turns, 8, tiltScale);
    world.copy(footBefore);
    turnAbout(world, 8, ax, ay, az);
    foot.matrixWorld.multiplyMatrices(calf.matrixWorld, foot.matrix);
    world.elements[12] = foot.matrixWorld.elements[12];
    world.elements[13] = foot.matrixWorld.elements[13];
    world.elements[14] = foot.matrixWorld.elements[14];
    writeLocal(foot, world);

    return reached;
  };

  /** Moves one bot's body onto the drawn ground for this frame (and, in `ik` mode, its feet); returns the offset. */
  const update = (drop: BotGroundDrop, input: GroundDropInput) => {
    // The cost probe (debug seam only): off in play, so no clock is read per frame.
    const started = drop.timed ? performance.now() : 0;
    const pivot = input.model.parent;
    drop.draws += 1;

    const local = params.mode === 'off' ? undefined : samplesOf(drop, input);

    if (pivot === null) return 0;

    drop.samples = local;
    drop.ik[IK_STATE.solved] = 0;
    drop.ik[IK_STATE.liftL] = 0;
    drop.ik[IK_STATE.liftR] = 0;

    if (local === undefined) {
      pivot.position.y = stepGroundDrop(drop.state, 0, false, input.dt, params);

      return pivot.position.y;
    }

    const rig = params.mode === 'ik' ? footRigs.get(input.defId) : undefined;

    if (rig !== undefined && rig !== null)
      drop.chains ??= chainsOf(input.model);

    const chains =
      rig === undefined || rig === null ? null : (drop.chains ?? null);

    // The soles turn with the body; the box corners stay world-aligned. In `ik` mode the soles are where the clip puts them.
    if (rig !== undefined && rig !== null && chains !== null) {
      pivot.position.y = 0;
      updateChains(chains, pivot);
      placeCorners(drop, rig, chains, input.holder.matrixWorld.elements[13]);
    } else {
      turnSamples(local, SOLE_SAMPLES, input.yaw, input.x, input.y, drop.xy);
    }

    for (let c = SOLE_SAMPLES; c < SAMPLES; c += 1) {
      drop.xy[c * 2] = input.x + (local[c * 3] ?? 0);
      drop.xy[c * 2 + 1] = input.y + (local[c * 3 + 1] ?? 0);
    }

    cast(drop, input);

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

    if (rig === undefined || rig === null || chains === null) {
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
    }

    // T-535: each foot's planted weight from its sole height in the clip (1 while the idle root plays), eased by frame
    // time as the body's weight is (INV-PLATFORM-007).
    const ease =
      params.easeMs <= 0 ? 1 : 1 - Math.exp((-input.dt * 1000) / params.easeMs);

    for (let side = 0; side < 2; side += 1) {
      const slot = side === 0 ? IK_STATE.plantL : IK_STATE.plantR;
      const height =
        drop.ik[side === 0 ? IK_STATE.heightL : IK_STATE.heightR] ?? 0;
      const wanted = input.resting
        ? 1
        : plantWeight(height, params.plantLow, params.plantHigh);
      const now = drop.ik[slot] ?? 0;

      drop.ik[slot] = now + (wanted - now) * ease;
    }

    // The eye's distance: past `ikRange` the solve does not run and the body takes the nearer sole's drop.
    const he = input.holder.matrixWorld.elements;
    const ee = sources.eye?.matrixWorld.elements;
    const far =
      ee !== undefined &&
      Math.hypot(ee[12] - he[12], ee[13] - he[13], ee[14] - he[14]) >
        params.ikRange;

    // Crossing `ikRange` outwards snaps the solve off: at that distance the change is under a pixel, and an eased fallback
    // would leave the body on the lower foot with the legs unsolved for several frames.
    // Crossing `ikRange` inwards snaps it on again (judged below), for the same reason.
    const wasFar = drop.ik[IK_STATE.far] === 1;

    if (far) drop.ik[IK_STATE.reach] = 0;
    else if (wasFar) drop.ik[IK_STATE.reach] = 1;

    prepareFeet(drop, rig, chains);
    ikTarget(drop, chains);

    if (!far && wasFar && bodyCells[1] !== 1) {
      // The lower foot cannot be reached: start from the nearer sole's drop.
      drop.ik[IK_STATE.reach] = 0;
      ikTarget(drop, chains);
    }

    const offset = stepGroundDrop(
      drop.state,
      grounded ? (bodyCells[0] ?? 0) : 0,
      grounded,
      input.dt,
      params
    );

    pivot.position.y = offset;

    const reach = drop.ik[IK_STATE.reach] ?? 0;
    const weightL = drop.state.weight * (drop.ik[IK_STATE.plantL] ?? 0) * reach;
    const weightR = drop.state.weight * (drop.ik[IK_STATE.plantR] ?? 0) * reach;

    if (!far && (weightL > 1e-3 || weightR > 1e-3)) {
      updateChains(chains, pivot);
      // The bend direction of a straight animated leg: the body's forward (the holder's -z in scene axes).
      io[IK_POLE] = -he[8];
      io[IK_POLE + 1] = -he[9];
      io[IK_POLE + 2] = -he[10];

      const left = chains[0];
      const right = chains[1];
      const tiltScale = drop.state.weight * reach;
      const okL =
        left === undefined ||
        weightL <= 1e-3 ||
        solveLeg(drop, left, 0, weightL, tiltScale);
      const okR =
        right === undefined ||
        weightR <= 1e-3 ||
        solveLeg(drop, right, 1, weightR, tiltScale);

      drop.ik[IK_STATE.reachedL] = okL ? 1 : 0;
      drop.ik[IK_STATE.reachedR] = okR ? 1 : 0;
      drop.ik[IK_STATE.solved] = 1;
    }

    // Where the lower foot's ground is past `maxDrop` or a planted leg cannot reach its target (`ikTarget`), the solve eases
    // out and the body back to the nearer sole's drop (T-534's); it eases in again once the bot is in range and both hold.
    drop.ik[IK_STATE.reach] = far
      ? 0
      : reach + ((bodyCells[1] === 1 ? 1 : 0) - reach) * ease;
    drop.ik[IK_STATE.far] = far ? 1 : 0;
    if (drop.timed) drop.ik[IK_STATE.ms] = performance.now() - started;

    return offset;
  };

  return { update };
};

/** The drop the driver calls per bot. */
export type GroundDropDriver = ReturnType<typeof createGroundDropDriver>;
