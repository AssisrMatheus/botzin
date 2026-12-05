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
// T-535: the soles are sampled where the animation puts them this frame, in every mode: each foot bone's sole samples,
// read once per shape from the skinned body's bind data in the foot's own frame (`sole-footprint.ts`), moved through the
// foot bone's current world matrix. Mode `ik` then drops the body to the lower planted foot's ground, then bends each leg with the
// two-bone solve (`render-kit/animation/foot-ik.ts`) and tilts the foot to the ground. It runs after the animator wrote
// the pose to the bones and before the renderer builds the world and skinning matrices, and writes bone matrices only.
//
// Allocation (T-535 attempt 3): the frame path passes numbers through `Float64Array` cells, never as arguments to or
// results of another function, and uses none of `Math.sqrt`, `Math.atan2`, `Math.min`, `Math.max`, `Number.isNaN`: V8's
// mid tier (Maglev), where this code sits for thousands of frames, boxes each of them (`foot-ik.ts` `length2`). A ground
// is missing when `!(ground <= Number.POSITIVE_INFINITY)`, false only for NaN.
import type { Object3D } from 'three/webgpu';

import { Matrix4 } from 'three/webgpu';

import type { GroundDropParams } from '../../render-kit/animation/ground-drop.ts';
import type { SoleRig } from '../../render-kit/animation/sole-footprint.ts';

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
  NORMAL_CELLS,
  NORMAL_MAX_TILT,
  NORMAL_WEIGHT,
  plantWeight,
  rotationBetween,
  scaleRotation,
  soleTiltTarget,
  solveTwoBone,
  TILT_BODY_UP,
  TILT_CELLS,
  TILT_FLAT_HIGH,
  TILT_FLAT_LOW,
  TILT_FLATTEN,
  TILT_NORMAL,
  TILT_OUT,
  TILT_SOLE_UP
} from '../../render-kit/animation/foot-ik.ts';
import {
  createGroundDropState,
  DROP_CELLS,
  DROP_DT,
  DROP_ORIGIN_Z,
  DROP_TARGET,
  dropTarget,
  GROUND_DROP_PIVOT,
  stepGroundDrop,
  touchesGround
} from '../../render-kit/animation/ground-drop.ts';
import {
  FOOT_BONES,
  readSoleRig,
  SOLE_CORNERS,
  SOLE_SAMPLES,
  soleRigHash
} from '../../render-kit/animation/sole-footprint.ts';

/** What the drop reads of the match. */
export type GroundDropSources = Readonly<{
  /** A bot definition's `boundingBox` half extents in x and y (`PlayerData.boundingBox`), or undefined. */
  box: (defId: string) => readonly [number, number] | undefined;
  /**
   * The drawn terrain's height under `count` Torque points (`x y` pairs in `xy`) into `out` (`NaN` where it draws none or
   * has no level of detail): `TerrainMesh.drawnHeights`, one call per frame (T-535).
   */
  drawnTerrain?: (xy: Float64Array, out: Float64Array, count: number) => void;
  /** The eye the frame is drawn from (its world matrix); the leg solve skips bots past `ikRange` of it (T-535). */
  eye?: Object3D;
  /** The simulation's ray over terrain, statics and interiors: fraction of `from -> to`, `-1` for none. */
  rayT: (from: Point, to: Point) => number;
  /** The simulation's terrain-only ray: fraction of `from -> to`, `-1` for none. */
  terrainT: (from: Point, to: Point) => number;
  /** Whether a Torque point is in a `WaterBlock` (asked again only when the origin moved, `MOVED`). */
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
/** `ikTarget`'s bounds cells: the nearer sole's drop, the lower foot's, and the legs' lower and upper bounds. */
const NEAR = 0;
const LOW = 1;
const LO = 2;
const HI = 3;
/** The deepest body offset `ik` takes for this bot (`update` writes it from the box, T-536). */
const DEEPEST = 4;
/** A bound no body offset reaches, metres (`ikTarget`'s running bounds start here). */
const UNBOUNDED = 1e9;
/** Two grounds closer than this are the same surface, metres. */
const SAME = 0.002;
/** Box samples: its four world-aligned corners and its centre (the box never turns, `player_move.rs` `scaled_box`). */
const BOX_SAMPLES = 5;
/** Every sample: the soles, then the box. */
const SAMPLES = SOLE_SAMPLES + BOX_SAMPLES;
/** Samples per sole (`sole-footprint.ts`). */
const CORNERS = SOLE_CORNERS;
/** The samples `groundNormal` reads as a sole's four corners, in order around it: the diagonal directions (45 degrees on). */
const QUAD = [1, 3, 5, 7] as const;
/** The leg bones of a Bip01 rig, per side: thigh, calf, foot (the converted Bot01 shapes' node names). */
const LEG_BONES = [
  /L[ _]Thigh$/i,
  /L[ _]Calf$/i,
  FOOT_BONES[0],
  /R[ _]Thigh$/i,
  /R[ _]Calf$/i,
  FOOT_BONES[1]
] as const;
/** Slots of a bot's `ik` cells (debug seam and state). */
export const IK_STATE = {
  calfL: 15,
  calfR: 17,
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
  /** 0 to 1: eases to 0 where the solve is not seen or the leg-bounded offset is past `maxDrop` (the body takes T-534's drop). */
  reach: 0,
  /** 1 when each leg reached its target this frame. */
  reachedL: 8,
  reachedR: 9,
  /** 1 when the solve ran this frame (in range, grounded), else 0. */
  solved: 7,
  /** Each leg's hip-to-ankle span as animated this frame (before the solve), metres (left, right). */
  spanL: 12,
  spanR: 13,
  /** Each leg's thigh and calf lengths, read from the rig's posed bones, metres (left thigh, left calf, right ...). */
  thighL: 14,
  thighR: 16
} as const;
/** Cells of a bot's `ik` state. */
const IK_STATE_CELLS = 18;

/** One bot's drop: its state and its cached collision grounds. */
export type BotGroundDrop = {
  /** Each foot's node chain from the model down to the foot bone (left, right), `null` without both, undefined until looked up. */
  chains: null | readonly (readonly Object3D[])[] | undefined;
  /** Collision ground under each sample, `NaN` for none. */
  readonly collision: Float64Array;
  /** The sole samples where the animation puts them this frame, scene axes, body offset 0. */
  readonly corners: Float64Array;
  /** The drawn terrain under each sample this frame (`NaN` where none). */
  readonly drawn: Float64Array;
  /** This frame's grounded inputs, for the debug seam: alive, in water, touching the ground (1 or 0). */
  readonly flags: Uint8Array;
  /** Ground under each sample used this frame (the drawn terrain where the collision ground is terrain). */
  readonly grounds: Float64Array;
  /** The leg solve's state (`IK_STATE` slots). */
  readonly ik: Float64Array;
  /** Where each sample's collision ray was cast: x, y per sample, then the origin's z. */
  readonly last: Float64Array;
  /** Whether each chain ends in a Bip01 thigh, calf and foot (the leg solve runs only then; else the body takes the drop). */
  legs: boolean;
  /** The shape's sole rig hash (`soleRigHash`), for the debug seam; undefined until the rig is read. */
  rigHash: string | undefined;
  /** The shape's sole samples in each foot bone's frame, for the debug seam; undefined until known. */
  samples: Float64Array | undefined;
  readonly state: ReturnType<typeof createGroundDropState>;
  /** 1 where the collision ground under a sample is terrain. */
  readonly terrain: Uint8Array;
  /** Times each `ik` update into the `ms` cell (set through the debug seam; off in play). */
  timed: boolean;
  /** Where the water was last asked (x, y, z) and its answer (1 or 0); `NaN` until asked. */
  readonly wet: Float64Array;
  /** World x y of each sample. */
  readonly xy: Float64Array;
};

/** A fresh per-bot record, made with the bot's object. */
export const createBotGroundDrop = (): BotGroundDrop => ({
  chains: undefined,
  collision: new Float64Array(SAMPLES),
  corners: new Float64Array(SOLE_SAMPLES * 3),
  drawn: new Float64Array(SAMPLES),
  flags: new Uint8Array(3),
  grounds: new Float64Array(SAMPLES),
  ik: new Float64Array(IK_STATE_CELLS).fill(1, 0, 3),
  last: new Float64Array(SAMPLES * 2 + 1).fill(Number.NaN),
  legs: false,
  rigHash: undefined,
  samples: undefined,
  state: createGroundDropState(),
  terrain: new Uint8Array(SAMPLES),
  timed: false,
  wet: new Float64Array(4).fill(Number.NaN),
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
  /** The bot's action thread plays its idle root with its transition finished (both feet count as planted; T-535). */
  resting: boolean;
  x: number;
  y: number;
  yaw: number;
  z: number;
};

/**
 * Builds the drop over the match's ground sources. `update` writes the body pivot's height under the holder (the offset,
 * metres, negative lowers; also in the bot's `state.offset`); it allocates nothing after a shape's sole rig and a bot's leg
 * chains are read.
 */
export const createGroundDropDriver = (
  sources: GroundDropSources,
  params: GroundDropParams
) => {
  /** Each shape's sole rig and its hash, read once from bind data (`null`: no skinned mesh with both foot bones). */
  const rigs = new Map<string, null | { hash: string; rig: SoleRig }>();
  /** Body-local box samples per shape (x y z each; the soles' slots are filled each frame from the posed feet). */
  const samples = new Map<string, Float64Array>();
  const from: Point = [0, 0, 0];
  const to: Point = [0, 0, 0];
  // Scratch of the leg solve, made once (no allocation per frame).
  const io = new Float64Array(IK_CELLS);
  /** Vectors for `rotationBetween`: a at 0, b at 3. */
  const pair = new Float64Array(6);
  /** Rotation quaternions: the thigh's at 0, the calf's at 4, the foot's tilt at 8. */
  const turns = new Float64Array(12);
  /** One sole's corners (x, ground, z) for `groundNormal`, then its limit and weight (`NORMAL_*`). */
  const plane = new Float64Array(NORMAL_CELLS);
  /** The limited ground normal `groundNormal` writes. */
  const normal = new Float64Array(3);
  /** One sole's corner offsets from the ankle after the tilt. */
  const rel = new Float64Array(CORNERS * 3);
  /** The posed soles' heights for `dropTarget` (z at each sample's third slot, scene y; origin 0). */
  const heights = new Float64Array(SOLE_SAMPLES * 3);
  /** Grounds under both soles' corners. */
  const soleGrounds = new Float64Array(SOLE_SAMPLES);
  /** Per foot: the tilt quaternion (`prepareFeet`), the ankle height it needs, and the ankle's height at offset 0. */
  const tilts = new Float64Array(8);
  const need = new Float64Array(2);
  const ankles = new Float64Array(2);
  /** `soleTiltTarget`'s record: where a planted sole's up is turned (flat, or its idle pitch kept on the ground). */
  const tiltCells = new Float64Array(TILT_CELLS);
  /** The ground's unlimited normal under the sole `prepareFeet` is on. */
  const slope = new Float64Array(3);
  /** The body's up in scene axes (the holder's y column), then 1 while the idle root plays (`input.resting`), else 0. */
  const holderUp = new Float64Array(4);
  /** `ikTarget`'s running bounds (`NEAR`, `LOW`, `LO`, `HI`). */
  const bounds = new Float64Array(5);
  /** `ikTarget`'s result: the body target, and 1 when the lower foot's drop fits the clamp. */
  const bodyCells = new Float64Array(2);
  /** The drop rule's number cells (`DROP_*`). */
  const dropCells = new Float64Array(DROP_CELLS);
  /** `plantWeight`'s cells: a sole height, then its weight. */
  const plantCells = new Float64Array(2);
  /** `turnAbout`'s pivot point, x y z. */
  const pivotPoint = new Float64Array(3);
  /** `solveLeg`'s weights: the ankle's (0), the foot tilt's (1). */
  const legWeights = new Float64Array(2);
  const turn = new Matrix4();
  const inverse = new Matrix4();
  const footBefore = new Matrix4();
  const world = new Matrix4();

  /**
   * Each foot's chain of nodes from the model down to its foot bone, or null without both feet; `legs` is whether each foot
   * hangs off a calf that hangs off a thigh (a Bip01 leg the two-bone solve can bend).
   */
  const chainsOf = (model: Object3D) => {
    const found: (Object3D | undefined)[] = LEG_BONES.map(() => undefined);

    model.traverse((node) => {
      LEG_BONES.forEach((pattern, index) => {
        if (found[index] === undefined && pattern.test(node.name))
          found[index] = node;
      });
    });

    const chains: Object3D[][] = [];
    let legs = true;

    for (let side = 0; side < 2; side += 1) {
      const thigh = found[side * 3];
      const calf = found[side * 3 + 1];
      const foot = found[side * 3 + 2];

      if (foot === undefined) return { chains: null, legs: false };
      if (
        thigh === undefined ||
        calf === undefined ||
        foot.parent !== calf ||
        calf.parent !== thigh
      )
        legs = false;

      const chain: Object3D[] = [];

      for (
        let node: null | Object3D = foot;
        node !== null;
        node = node.parent
      ) {
        chain.unshift(node);
        if (node === model) break;
      }

      if (chain[0] !== model) return { chains: null, legs: false };
      chains.push(chain);
    }

    return { chains, legs };
  };

  /** Brings each chain node's world matrix up to date from its parent's (the pivot and holder first). */
  const updateChains = (
    chains: readonly (readonly Object3D[])[],
    pivot: Object3D
  ) => {
    pivot.updateWorldMatrix(true, false);
    // Indexed loops: a `for...of` here allocated its iterators every frame in V8's mid tier (545 B a call of two chains,
    // Node 24 `--no-turbofan`, T-535 attempt 3).
    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- for...of allocates iterators per frame in V8's mid tier (T-535)
    for (let c = 0; c < chains.length; c += 1) {
      const chain = chains[c] ?? [];

      // eslint-disable-next-line @typescript-eslint/prefer-for-of -- for...of allocates iterators per frame in V8's mid tier (T-535)
      for (let n = 0; n < chain.length; n += 1) {
        const node = chain[n];

        if (node === undefined) continue;
        if (node.matrixAutoUpdate) node.updateMatrix();
        if (node.parent !== null)
          node.matrixWorld.multiplyMatrices(
            node.parent.matrixWorld,
            node.matrix
          );
      }
    }
  };

  /** Writes the rotation matrix of the quaternion `q[at..at+4]` (`x y z w`, unit) into `turn` (as three.js composes it). */
  const turnOf = (q: Float64Array, at: number) => {
    const x = q[at] ?? 0;
    const y = q[at + 1] ?? 0;
    const z = q[at + 2] ?? 0;
    const w = q[at + 3] ?? 1;
    const x2 = x + x;
    const y2 = y + y;
    const z2 = z + z;
    const xx = x * x2;
    const xy = x * y2;
    const xz = x * z2;
    const yy = y * y2;
    const yz = y * z2;
    const zz = z * z2;
    const wx = w * x2;
    const wy = w * y2;
    const wz = w * z2;
    const te = turn.elements;

    te[0] = 1 - (yy + zz);
    te[1] = xy + wz;
    te[2] = xz - wy;
    te[3] = 0;
    te[4] = xy - wz;
    te[5] = 1 - (xx + zz);
    te[6] = yz + wx;
    te[7] = 0;
    te[8] = xz + wy;
    te[9] = yz - wx;
    te[10] = 1 - (xx + yy);
    te[11] = 0;
    te[12] = 0;
    te[13] = 0;
    te[14] = 0;
    te[15] = 1;
  };

  /** The shape's sole rig, read once from bind data (`null`: none), and its body-local box samples. */
  const rigOf = (drop: BotGroundDrop, input: GroundDropInput) => {
    let known = rigs.get(input.defId);

    if (known === undefined) {
      const rig = readSoleRig(input.model);

      known = rig === undefined ? null : { hash: soleRigHash(rig), rig };
      rigs.set(input.defId, known);
    }

    drop.samples = known?.rig.corners;
    drop.rigHash = known?.hash;

    return known?.rig;
  };

  /** The shape's body-local samples: the soles' slots (filled per frame) then the box, or undefined without a box. */
  const samplesOf = (input: GroundDropInput) => {
    const known = samples.get(input.defId);

    if (known !== undefined) return known;

    const box = sources.box(input.defId);

    if (box === undefined) return undefined;

    const all = new Float64Array(SAMPLES * 3);
    const [hx, hy] = box;
    const corners = [-hx, -hy, hx, -hy, hx, hy, -hx, hy, 0, 0];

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
    rig: SoleRig,
    chains: readonly (readonly Object3D[])[],
    holder: Object3D
  ) => {
    const originY = holder.matrixWorld.elements[13];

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
    rig: SoleRig,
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
        const ground = drop.grounds[side * CORNERS + c] ?? Number.NaN;

        soleGrounds[side * CORNERS + c] = ground;
        if (ground <= Number.POSITIVE_INFINITY) grounded += 1;
      }

      // The ground plane under the sole from its four diagonal samples (in order around it).
      for (let q = 0; q < QUAD.length; q += 1) {
        const i = side * CORNERS + (QUAD[q] ?? 0);
        const ground = drop.grounds[i] ?? Number.NaN;

        plane[q * 3] = drop.corners[i * 3] ?? 0;
        plane[q * 3 + 1] = !(ground <= Number.POSITIVE_INFINITY)
          ? (drop.corners[i * 3 + 1] ?? 0)
          : ground;
        plane[q * 3 + 2] = drop.corners[i * 3 + 2] ?? 0;
      }

      if (grounded === 0) continue;

      // The tilt: the sole's up direction now onto the ground's normal (limited), a planted-weight part of the way.
      plane[NORMAL_WEIGHT] = 1;
      plane[NORMAL_MAX_TILT] = (params.maxTilt * Math.PI) / 180;
      groundNormal(plane, normal, 0);
      // The ground's own (unlimited) normal, to follow its height where the tilt moves a corner.
      plane[NORMAL_MAX_TILT] = Math.PI / 2;
      groundNormal(plane, slope, 0);

      const nx = rig.normals[side * 3] ?? 0;
      const ny = rig.normals[side * 3 + 1] ?? 1;
      const nz = rig.normals[side * 3 + 2] ?? 0;

      pair[0] = fe[0] * nx + fe[4] * ny + fe[8] * nz;
      pair[1] = fe[1] * nx + fe[5] * ny + fe[9] * nz;
      pair[2] = fe[2] * nx + fe[6] * ny + fe[10] * nz;
      // Where the sole's up goes: onto the normal (flat), except while the idle root plays, where a sole the clip pitches
      // keeps that pitch on the ground (Bot01's foot knock: the heel lifts off the planted toe; owner, 2026-12-04).
      tiltCells[TILT_SOLE_UP] = pair[0];
      tiltCells[TILT_SOLE_UP + 1] = pair[1];
      tiltCells[TILT_SOLE_UP + 2] = pair[2];
      tiltCells[TILT_BODY_UP] = holderUp[0] ?? 0;
      tiltCells[TILT_BODY_UP + 1] = holderUp[1] ?? 1;
      tiltCells[TILT_BODY_UP + 2] = holderUp[2] ?? 0;
      tiltCells[TILT_NORMAL] = normal[0] ?? 0;
      tiltCells[TILT_NORMAL + 1] = normal[1] ?? 1;
      tiltCells[TILT_NORMAL + 2] = normal[2] ?? 0;
      tiltCells[TILT_FLAT_LOW] = (params.flatLow * Math.PI) / 180;
      tiltCells[TILT_FLAT_HIGH] = (params.flatHigh * Math.PI) / 180;
      tiltCells[TILT_FLATTEN] = holderUp[3] === 1 ? 0 : 1;
      soleTiltTarget(tiltCells);
      pair[3] = tiltCells[TILT_OUT] ?? 0;
      pair[4] = tiltCells[TILT_OUT + 1] ?? 1;
      pair[5] = tiltCells[TILT_OUT + 2] ?? 0;
      rotationBetween(pair, 0, 3, tilts, side * 4);
      scaleRotation(
        tilts,
        side * 4,
        drop.ik,
        side === 0 ? IK_STATE.plantL : IK_STATE.plantR
      );

      // Corner offsets from the ankle after the tilt; the ankle height that rests the lowest on its ground.
      turnOf(tilts, side * 4);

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

      ankleHeight(
        rel,
        soleGrounds,
        side * CORNERS,
        CORNERS,
        params,
        need,
        side
      );
    }
  };

  /**
   * The `ik` body target. `near` is the drop that rests the nearer untilted sole at the clearance (T-534's, what is drawn
   * where the solve does not run); `low` the one that rests the lower planted foot's tilted sole (each foot's offset
   * blended towards `near` by `1 - planted weight`, so a swinging foot does not pull the body down). The target is
   * `near + (low - near) * reach`, clamped to `[-deepest, maxLift]` (`maxDrop`, or deeper for a wide box: `update`). Writes into `bodyCells` the target (0) and whether
   * `low` fits the clamp (1).
   */
  const ikTarget = (
    drop: BotGroundDrop,
    chains: readonly (readonly Object3D[])[]
  ) => {
    const deepest = bounds[DEEPEST] ?? params.maxDrop;
    // The running bounds live in `bounds` cells, not in loop variables: V8's mid tier kept such doubles boxed, one heap
    // number per change (about 0.1 KB a frame, `work/t-531/after-ik/a3/`).
    bounds[NEAR] = -UNBOUNDED;

    for (let i = 0; i < SOLE_SAMPLES; i += 1) {
      const ground = drop.grounds[i] ?? Number.NaN;

      if (!(ground <= Number.POSITIVE_INFINITY)) continue;

      const offset =
        params.clearance - ((drop.corners[i * 3 + 1] ?? 0) - ground);

      if (offset > bounds[NEAR]) bounds[NEAR] = offset;
    }

    const near = bounds[NEAR];

    if (near === -UNBOUNDED) {
      bodyCells[0] = 0;
      bodyCells[1] = 0;

      return;
    }

    bounds[LOW] = UNBOUNDED;

    for (let side = 0; side < 2; side += 1) {
      const wanted = need[side] ?? Number.NaN;
      const plant =
        drop.ik[side === 0 ? IK_STATE.plantL : IK_STATE.plantR] ?? 0;
      const offset = !(wanted <= Number.POSITIVE_INFINITY)
        ? near
        : plant * (wanted - (ankles[side] ?? 0)) + (1 - plant) * near;

      if (offset < bounds[LOW]) bounds[LOW] = offset;
    }

    // Each planted leg bounds the body offset: with its hip lowered by the offset, its ankle target must lie between the
    // leg's fold (|thigh - calf| plus the solve's margin) and `IK_REACH` of its length, measured on this frame's pose at
    // full weight. Where the lower foot's drop folds the other leg past its limit, the body drops only as far as that
    // bent leg allows: the uphill foot plants and the downhill leg reaches as far as it straightens (the reach limit).
    bounds[LO] = -UNBOUNDED;
    bounds[HI] = UNBOUNDED;

    for (let side = 0; side < 2; side += 1) {
      const chain = chains[side];
      const wanted = need[side] ?? Number.NaN;
      const plant =
        drop.ik[side === 0 ? IK_STATE.plantL : IK_STATE.plantR] ?? 0;

      if (
        chain === undefined ||
        !(wanted <= Number.POSITIVE_INFINITY) ||
        plant <= 1e-3
      )
        continue;

      const he = chain.at(-3)?.matrixWorld.elements;
      const ke = chain.at(-2)?.matrixWorld.elements;
      const fe = chain.at(-1)?.matrixWorld.elements;

      if (he === undefined || ke === undefined || fe === undefined) continue;

      const tx = ke[12] - he[12];
      const ty = ke[13] - he[13];
      const tz = ke[14] - he[14];
      const cx = fe[12] - ke[12];
      const cy = fe[13] - ke[13];
      const cz = fe[14] - ke[14];
      const sx = fe[12] - he[12];
      const sy = fe[13] - he[13];
      const sz = fe[14] - he[14];
      const thigh = (tx * tx + ty * ty + tz * tz) ** 0.5;
      const calf = (cx * cx + cy * cy + cz * cz) ** 0.5;
      // A leg reaches whatever is within the span its pose already has: the idle legs stand nearly straight, past
      // `IK_REACH` on some frames, and the lower foot's target is its own ankle.
      const now = (sx * sx + sy * sy + sz * sz) ** 0.5;
      const full = (thigh + calf) * IK_REACH;
      const longest = full > now ? full : now;
      const folded = Math.abs(thigh - calf) + (thigh + calf) * (1 - IK_REACH);
      const shortest = folded < now ? folded : now;
      // The target keeps the ankle's x and z: only the hip-to-target height moves with the offset.
      const across2 = sx * sx + sz * sz;
      const down = wanted - he[13];
      const foldSquared = shortest * shortest - across2;
      const stretchSquared = longest * longest - across2;
      const fold = foldSquared > 0 ? foldSquared ** 0.5 : 0;
      const stretch = stretchSquared > 0 ? stretchSquared ** 0.5 : 0;

      // The hip at `he[13] + offset` stands `fold` to `stretch` over the target.
      if (down + fold > bounds[LO]) bounds[LO] = down + fold;
      if (down + stretch < bounds[HI]) bounds[HI] = down + stretch;
    }

    const low = bounds[LOW];
    const lo = bounds[LO];
    const hi = bounds[HI];
    // The fold bound wins over the stretch bound: a sole never sinks to let the other one reach.
    let limited = low > hi ? hi : low;

    if (limited < lo) limited = lo;

    const target = near + (limited - near) * (drop.ik[IK_STATE.reach] ?? 0);

    bodyCells[0] =
      target < -deepest
        ? -deepest
        : target > params.maxLift
          ? params.maxLift
          : target;
    bodyCells[1] = limited >= -deepest && limited <= params.maxLift ? 1 : 0;
  };

  /** Rotates `m` by the quaternion at `turns[at]` about the world point in `pivotPoint`, in place. */
  const turnAbout = (m: Matrix4, at: number) => {
    const x = pivotPoint[0] ?? 0;
    const y = pivotPoint[1] ?? 0;
    const z = pivotPoint[2] ?? 0;

    turnOf(turns, at);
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
   * height `prepareFeet` found, `legWeights[0]` of the way, bends thigh and calf with `solveTwoBone`, tilts the foot by
   * its tilt scaled by `legWeights[1]`, and writes the three bones' matrices. Returns whether the leg reached its target.
   */
  const solveLeg = (
    drop: BotGroundDrop,
    chain: readonly Object3D[],
    side: number
  ) => {
    const weight = legWeights[0] ?? 0;
    const foot = chain.at(-1);
    const calf = chain.at(-2);
    const thigh = chain.at(-3);
    const height = need[side] ?? Number.NaN;

    if (
      foot === undefined ||
      calf === undefined ||
      thigh === undefined ||
      !(height <= Number.POSITIVE_INFINITY)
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
    pivotPoint[0] = io[IK_HIP];
    pivotPoint[1] = io[IK_HIP + 1] ?? 0;
    pivotPoint[2] = io[IK_HIP + 2] ?? 0;
    turnAbout(world, 0);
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
    pivotPoint[0] = kx;
    pivotPoint[1] = ky;
    pivotPoint[2] = kz;
    turnAbout(world, 4);
    writeLocal(calf, world);

    // Foot: its animated orientation tilted to the ground, at the solved ankle.
    turns[8] = tilts[side * 4] ?? 0;
    turns[9] = tilts[side * 4 + 1] ?? 0;
    turns[10] = tilts[side * 4 + 2] ?? 0;
    turns[11] = tilts[side * 4 + 3] ?? 1;
    scaleRotation(turns, 8, legWeights, 1);
    world.copy(footBefore);
    pivotPoint[0] = ax;
    pivotPoint[1] = ay;
    pivotPoint[2] = az;
    turnAbout(world, 8);
    foot.matrixWorld.multiplyMatrices(calf.matrixWorld, foot.matrix);
    world.elements[12] = foot.matrixWorld.elements[12];
    world.elements[13] = foot.matrixWorld.elements[13];
    world.elements[14] = foot.matrixWorld.elements[14];
    writeLocal(foot, world);

    return reached;
  };

  /** Moves one bot's body onto the drawn ground for this frame (and, in `ik` mode, its feet); the offset is `state.offset`. */
  const update = (drop: BotGroundDrop, input: GroundDropInput) => {
    // The cost probe (debug seam only): off in play, so no clock is read per frame.
    const started = drop.timed ? performance.now() : 0;
    const pivot = input.model.parent;

    if (pivot === null) return;

    // The light probe takes this pivot's offset out (`GROUND_DROP_PIVOT`); set once per pivot.
    if (pivot.userData[GROUND_DROP_PIVOT] !== true)
      pivot.userData[GROUND_DROP_PIVOT] = true;

    drop.ik[IK_STATE.solved] = 0;
    drop.ik[IK_STATE.liftL] = 0;
    drop.ik[IK_STATE.liftR] = 0;
    dropCells[DROP_DT] = input.dt;
    dropCells[DROP_ORIGIN_Z] = input.z;

    const rig = params.mode === 'off' ? undefined : rigOf(drop, input);
    const local = rig === undefined ? undefined : samplesOf(input);

    if (rig !== undefined && drop.chains === undefined) {
      const found = chainsOf(input.model);

      drop.chains = found.chains;
      drop.legs = found.legs;
    }

    const chains = drop.chains ?? null;

    if (rig === undefined || local === undefined || chains === null) {
      dropCells[DROP_TARGET] = 0;
      stepGroundDrop(drop.state, dropCells, false, params);
      pivot.position.y = drop.state.offset;

      return;
    }

    // The soles where the clip puts them this frame (body offset 0); the box corners stay world-aligned.
    pivot.position.y = 0;
    updateChains(chains, pivot);
    placeCorners(drop, rig, chains, input.holder);

    for (let c = SOLE_SAMPLES; c < SAMPLES; c += 1) {
      drop.xy[c * 2] = input.x + (local[c * 3] ?? 0);
      drop.xy[c * 2 + 1] = input.y + (local[c * 3 + 1] ?? 0);
    }

    cast(drop, input);

    if (sources.drawnTerrain === undefined) drop.drawn.fill(Number.NaN);
    else sources.drawnTerrain(drop.xy, drop.drawn, SAMPLES);

    for (let i = 0; i < SAMPLES; i += 1) {
      const drawn =
        drop.terrain[i] === 1 ? (drop.drawn[i] ?? Number.NaN) : Number.NaN;

      drop.grounds[i] = !(drawn <= Number.POSITIVE_INFINITY)
        ? (drop.collision[i] ?? Number.NaN)
        : drawn;
    }

    // The water is asked again only when the origin moved (the same `MOVED` as the rays): a standing bot asks nothing.
    const { wet } = drop;

    if (!(
      Math.abs((wet[0] ?? 0) - input.x) <= MOVED &&
      Math.abs((wet[1] ?? 0) - input.y) <= MOVED &&
      Math.abs((wet[2] ?? 0) - input.z) <= MOVED
    )) {
      wet[0] = input.x;
      wet[1] = input.y;
      wet[2] = input.z;
      wet[3] = sources.water?.(input.x, input.y, input.z) === true ? 1 : 0;
    }

    const inWater = wet[3] === 1;
    const touches = touchesGround(dropCells, drop.collision, SAMPLES, params);
    const grounded = input.alive && !inWater && touches;

    drop.flags[0] = input.alive ? 1 : 0;
    drop.flags[1] = inWater ? 1 : 0;
    drop.flags[2] = touches ? 1 : 0;

    // Each leg's animated span and bone lengths (debug seam: the harness's reach classification reads them).
    if (drop.legs) {
      for (let side = 0; side < 2; side += 1) {
        const chain = chains[side];
        const he = chain?.at(-3)?.matrixWorld.elements;
        const ke = chain?.at(-2)?.matrixWorld.elements;
        const fe = chain?.at(-1)?.matrixWorld.elements;

        if (he === undefined || ke === undefined || fe === undefined) continue;

        const sx = fe[12] - he[12];
        const sy = fe[13] - he[13];
        const sz = fe[14] - he[14];
        const tx = ke[12] - he[12];
        const ty = ke[13] - he[13];
        const tz = ke[14] - he[14];
        const cx = fe[12] - ke[12];
        const cy = fe[13] - ke[13];
        const cz = fe[14] - ke[14];

        drop.ik[side === 0 ? IK_STATE.spanL : IK_STATE.spanR] =
          (sx * sx + sy * sy + sz * sz) ** 0.5;
        drop.ik[side === 0 ? IK_STATE.thighL : IK_STATE.thighR] =
          (tx * tx + ty * ty + tz * tz) ** 0.5;
        drop.ik[side === 0 ? IK_STATE.calfL : IK_STATE.calfR] =
          (cx * cx + cy * cy + cz * cz) ** 0.5;
      }
    }

    // `drop` mode, or a rig without a Bip01 leg: the nearer posed sole sample rests at the clearance (T-534's rule).
    if (params.mode !== 'ik' || !drop.legs) {
      for (let i = 0; i < SOLE_SAMPLES; i += 1)
        heights[i * 3 + 2] = drop.corners[i * 3 + 1] ?? 0;

      dropCells[DROP_ORIGIN_Z] = 0;
      if (grounded)
        dropTarget(dropCells, heights, drop.grounds, SOLE_SAMPLES, params);
      else dropCells[DROP_TARGET] = 0;
      stepGroundDrop(drop.state, dropCells, grounded, params);
      pivot.position.y = drop.state.offset;
      if (drop.timed) drop.ik[IK_STATE.ms] = performance.now() - started;

      return;
    }

    // T-535: each foot's planted weight from its sole height in the clip (1 while the idle root plays), eased by frame
    // time as the body's weight is (INV-PLATFORM-007).
    const ease =
      params.easeMs <= 0 ? 1 : 1 - Math.exp((-input.dt * 1000) / params.easeMs);

    for (let side = 0; side < 2; side += 1) {
      const slot = side === 0 ? IK_STATE.plantL : IK_STATE.plantR;

      plantCells[0] =
        drop.ik[side === 0 ? IK_STATE.heightL : IK_STATE.heightR] ?? 0;
      plantWeight(plantCells, 0, params);

      const wanted = input.resting ? 1 : (plantCells[1] ?? 0);
      const now = drop.ik[slot] ?? 0;

      drop.ik[slot] = now + (wanted - now) * ease;
    }

    // The eye's distance: past `ikRange` the solve does not run and the body takes the nearer sole's drop.
    const he = input.holder.matrixWorld.elements;
    const ee = sources.eye?.matrixWorld.elements;
    const ex = ee === undefined ? 0 : ee[12] - he[12];
    const ey = ee === undefined ? 0 : ee[13] - he[13];
    const ez = ee === undefined ? 0 : ee[14] - he[14];
    const far =
      ee !== undefined &&
      ex * ex + ey * ey + ez * ez > params.ikRange * params.ikRange;

    // Crossing `ikRange` outwards snaps the solve off: at that distance the change is under a pixel, and an eased fallback
    // would leave the body on the lower foot with the legs unsolved for several frames.
    // Crossing `ikRange` inwards snaps it on again (judged below), for the same reason.
    const wasFar = drop.ik[IK_STATE.far] === 1;

    if (far) drop.ik[IK_STATE.reach] = 0;
    else if (wasFar) drop.ik[IK_STATE.reach] = 1;

    // T-536: the deepest offset is the lever's, or deeper for a bot whose box is wide: the simulation rests the
    // world-aligned box on its uphill corner, which on a slope of `maxTilt` (the steepest a sole is turned to) holds the
    // origin up to the box's horizontal half-diagonal times its tangent over the ground under the centre. From each bot's
    // datablock `boundingBox` (the box samples), never a per-bot value: BotG202's 2.068 x 1.328 m box needs 0.6 m on
    // swamp-steep-1 (28.6 deg), past the 0.5 m lever, and its solve eased out to a level sole on its toe.
    const hx = local[SOLE_SAMPLES * 3] ?? 0;
    const hy = local[SOLE_SAMPLES * 3 + 1] ?? 0;
    const boxDrop =
      (hx * hx + hy * hy) ** 0.5 * Math.tan((params.maxTilt * Math.PI) / 180);

    bounds[DEEPEST] = boxDrop > params.maxDrop ? boxDrop : params.maxDrop;
    const hl = (he[4] * he[4] + he[5] * he[5] + he[6] * he[6]) ** 0.5;

    holderUp[0] = hl > 0 ? he[4] / hl : 0;
    holderUp[1] = hl > 0 ? he[5] / hl : 1;
    holderUp[2] = hl > 0 ? he[6] / hl : 0;
    holderUp[3] = input.resting ? 1 : 0;
    prepareFeet(drop, rig, chains);
    ikTarget(drop, chains);

    if (!far && wasFar && bodyCells[1] !== 1) {
      // The lower foot cannot be reached: start from the nearer sole's drop.
      drop.ik[IK_STATE.reach] = 0;
      ikTarget(drop, chains);
    }

    dropCells[DROP_TARGET] = grounded ? (bodyCells[0] ?? 0) : 0;
    stepGroundDrop(drop.state, dropCells, grounded, params);
    pivot.position.y = drop.state.offset;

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

      legWeights[1] = drop.state.weight * reach;
      legWeights[0] = weightL;

      const okL =
        left === undefined || weightL <= 1e-3 || solveLeg(drop, left, 0);

      legWeights[0] = weightR;

      const okR =
        right === undefined || weightR <= 1e-3 || solveLeg(drop, right, 1);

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
  };

  return { update };
};

/** The drop the driver calls per bot. */
export type GroundDropDriver = ReturnType<typeof createGroundDropDriver>;
