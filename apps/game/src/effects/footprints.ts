// A bot's footprints (T-185). Stock `Player::updateActionThread` (`vendor/tge14/$HWNDPARENT/engine/game/player.cc:2062-2142`,
// read, nothing copied) runs on the client only. When the action thread passes a foot trigger (`getTriggerState(1)` the left
// foot, else `(2)` the right; the bookkeeping is `audio/footsteps.ts`), the foot is at `offset = -decalOffset` (left) or
// `+decalOffset` (right) along the bot's right axis (`mat.mulP(Point3F(offset, 0, 0))` of `getRenderTransform()`, `:2084-2086`);
// a ray from 0.01 above it to 2 below it is cast against terrain, interiors and vehicles (`:2087-2089`); only a terrain hit leaves
// a print (`:2092`, `:2138`): `addDecal(hit point, forward axis, hit normal, getScale(), decalData)`.
//
// Binary: the shipped `Player::updateActionThread` is `bin:0x4a4ff0` and equals stock where it matters here (decompiled with
// REA on a copy under `work/t-183/`): `isGhost` (`this+0x40` bit 1), the trigger states, `-decalData offset` / `+offset`
// (`PlayerData+0x3a8`, negated for the left foot), the ray from the foot to `_DAT_00727448` below, the hit object's type mask
// `& 4` (`TerrainObjectType`), `mMPMIndex != -1` then `MaterialPropertyMap` for the puff, and the decal call
// (`PlayerData+0xbdc` != 0, `bin:0x5eae00`) outside the puff's condition, then `playFootstepSound` (`bin:0x4a2a20`).
//
// **The foot puffs and the lift-off dust never play.** A puff needs a `MaterialPropertyMap` entry for the terrain's first
// material (`tBlock->mMPMIndex[0] != -1`, `:2100-2105`), which `TerrainBlock` finds by name (`terrData.cc:836`,
// `getIndexFromName`); the map is empty because no script calls `addMaterialMapping` (`grep -rn addMaterialMapping work/scripts`
// finds nothing; `world_1.ter` names `stone`, `sand`, `dirty`, `docs/research/asset-formats.md`). `footPuffEmitter`,
// `footPuffNumParts` and `footPuffRadius` are therefore read and never used; `dustEmitter` has no reader at all: stock only
// declares, packs and preloads it (`player.cc:200`, `:351-353`, `:595-597`) and the binary's only code touching `PlayerData+0xbe4`
// are the field table (`bin:0x49f0d0`), pack and unpack (`bin:0x49fc94`, `0x49fcaa`), the constructor (`bin:0x4a8d90`) and the
// preload (`bin:0x4a95b7`, `0x4a95ec`). Nothing is ported for them, by design.
//
// Presentation only (INV-STRUCTURE-005): the ray is the simulation's own terrain query, and the print is a static decal in the
// world. A cut (a new match) forgets every print (`reset`).
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { createFootstepTracker, type Foot } from '../audio/footsteps.ts';
import { hypot3 } from './hypot.ts';

/** A `DecalData` of `script:base/server/player.cs:541-555`: half sizes in metres and the texture of `data/shapes/player`. */
export type DecalBlock = {
  readonly cite: string;
  readonly sizeX: number;
  readonly sizeY: number;
  readonly texture: 'footprint' | 'footprint_g2_01' | 'footprint_g2_02';
};

/** Three numbers, mutable scratch or read-only input alike. */
type Vec3 = [number, number, number];

/** Every `DecalData` the bots name. */
export const DECAL_BLOCKS = {
  FootPrint_g2_01: {
    cite: 'script:base/server/player.cs:546-550',
    sizeX: 0.125,
    sizeY: 0.25,
    texture: 'footprint_g2_01'
  },
  FootPrint_g2_02: {
    cite: 'script:base/server/player.cs:551-555',
    sizeX: 0.25,
    sizeY: 0.25,
    texture: 'footprint_g2_02'
  },
  LightMaleFootprint: {
    cite: 'script:base/server/player.cs:541-545',
    sizeX: 0.125,
    sizeY: 0.25,
    texture: 'footprint'
  }
} as const satisfies Record<string, DecalBlock>;

/** The textures, in the order the renderer indexes them. */
export const DECAL_TEXTURES = [
  'footprint',
  'footprint_g2_01',
  'footprint_g2_02'
] as const;

/** A bot datablock's `DecalData` and `decalOffset`. */
export type FootprintShape = {
  readonly decal: keyof typeof DECAL_BLOCKS;
  readonly offset: number;
};

/** `DefaultShape` (`script:base/server/player.cs:631-632`: `DecalData = LightMaleFootprint; decalOffset = 0.25`); every `BotNNShape` inherits it. */
const DEFAULT_SHAPE = {
  decal: 'LightMaleFootprint',
  offset: 0.25
} as const satisfies FootprintShape;

/** The two G2 shapes that override the decal (`script:base/server/player.cs:847-848`, `:862-863`; the offset is the same 0.25). */
export const SHAPE_FOOTPRINTS: Readonly<Record<string, FootprintShape>> = {
  BotG201Shape: { decal: 'FootPrint_g2_01', offset: 0.25 },
  BotG202Shape: { decal: 'FootPrint_g2_02', offset: 0.25 }
};

/** The decal rules of `Player::updateActionThread` and `DecalManager::addDecal`. */
export const FOOTPRINT_RULES = {
  /** `addDecal` offsets the print along the normal, `normal * 0.008` (`decalManager.cc:272`). */
  lift: 0.008,
  /** The ray starts 0.01 above the foot and ends 2 below it (`player.cc:2087-2088`). */
  rayDown: 2,
  rayUp: 0.01,
  /** `addDecal` ignores a print whose forward axis is this close to the normal, `mDot(rot, normal) < 0.98` (`decalManager.cc:253`). */
  skewLimit: 0.98
} as const;

/** What the footprints ask of the renderer's decals. */
export type FootprintHooks = {
  /**
   * One print: its texture, and the four corners in Torque coordinates (`point[0..3]` of `DecalInstance`, 12 numbers, texture
   * coordinates `(0, 0)`, `(0, 1)`, `(1, 1)`, `(1, 0)` in that order, `DecalManager::renderDecal`).
   */
  readonly add: (
    texture: (typeof DECAL_TEXTURES)[number],
    corners: Float32Array,
    ageMs?: number
  ) => void;
};

/** The terrain query: the simulation's terrain-only ray (`botzin_sim_cast_terrain_ray`). */
export type TerrainCast = {
  /** One component of the unit normal at the hit. */
  readonly normal: (from: Vec3, to: Vec3, axis: number) => number;
  /** The fraction of the segment at the terrain, `-1` for a miss. */
  readonly t: (from: Vec3, to: Vec3) => number;
};

/**
 * `DecalManager::addDecal(pos, rot, normal, scale, data)` (`decalManager.cc:246-281`) without the queue: the four corners
 * of the print written into `out` (12 numbers), or `false` when the forward axis is too close to the normal. `vecX = rot x normal`,
 * `vecY = normal x vecX`, both normalised, scaled by `scale` and by the half sizes; the corners are `position +- vecX +- vecY`
 * in the order `(+, +)`, `(+, -)`, `(-, -)`, `(-, +)` around `position = pos + normal * 0.008`.
 */
export const decalCorners = (
  position: Readonly<Vec3>,
  forward: Readonly<Vec3>,
  normal: Readonly<Vec3>,
  scale: number,
  decal: DecalBlock,
  out: Float32Array
) => {
  const [fx, fy, fz] = forward;
  const [nx, ny, nz] = normal;

  if (fx * nx + fy * ny + fz * nz >= FOOTPRINT_RULES.skewLimit) {
    return false;
  }

  // `mCross(rot, normal, &vecX)` and `mCross(normal, vecX, &vecY)`.
  let xx = fy * nz - fz * ny;
  let xy = fz * nx - fx * nz;
  let xz = fx * ny - fy * nx;
  let yx = ny * xz - nz * xy;
  let yy = nz * xx - nx * xz;
  let yz = nx * xy - ny * xx;
  const xLength = hypot3(xx, xy, xz) || 1;
  const yLength = hypot3(yx, yy, yz) || 1;
  const xScale = (scale * decal.sizeX) / xLength;
  const yScale = (scale * decal.sizeY) / yLength;

  xx *= xScale;
  xy *= xScale;
  xz *= xScale;
  yx *= yScale;
  yy *= yScale;
  yz *= yScale;

  const normalLength = hypot3(nx, ny, nz) || 1;
  const lift = FOOTPRINT_RULES.lift / normalLength;
  const cx = position[0] + nx * lift;
  const cy = position[1] + ny * lift;
  const cz = position[2] + nz * lift;

  out[0] = cx + xx + yx;
  out[1] = cy + xy + yy;
  out[2] = cz + xz + yz;
  out[3] = cx + xx - yx;
  out[4] = cy + xy - yy;
  out[5] = cz + xz - yz;
  out[6] = cx - xx - yx;
  out[7] = cy - xy - yy;
  out[8] = cz - xz - yz;
  out[9] = cx - xx + yx;
  out[10] = cy - xy + yy;
  out[11] = cz - xz + yz;

  return true;
};

/** The footprints of every bot of the snapshot. */
export const createFootprints = ({
  cast,
  hooks
}: {
  readonly cast: TerrainCast;
  readonly hooks: FootprintHooks;
}) => {
  const tracker = createFootstepTracker();
  const corners = new Float32Array(12);
  // Scratch vectors: a step allocates nothing (written in place, read at once).
  const from: Vec3 = [0, 0, 0];
  const to: Vec3 = [0, 0, 0];
  const hit: Vec3 = [0, 0, 0];
  const normal: Vec3 = [0, 0, 1];
  const forward: Vec3 = [0, 1, 0];

  /**
   * The print at the terrain below `(x, y, z)` for a bot heading `yaw`: the ray from 0.01 above `z` to 2 below it, and the print
   * at the hit (`player.cc:2087-2142`). `getRenderTransform()` of a bot is a rotation about Z: its column 1 (the forward axis
   * `rot`) is `(-sin yaw, cos yaw, 0)`. `ageMs` is how far into its life the print is when added (0 for a live step).
   */
  const drop = (
    shape: FootprintShape,
    x: number,
    y: number,
    z: number,
    yaw: number,
    ageMs: number
  ) => {
    from[0] = x;
    from[1] = y;
    from[2] = z + FOOTPRINT_RULES.rayUp;
    to[0] = x;
    to[1] = y;
    to[2] = z - FOOTPRINT_RULES.rayDown;

    const t = cast.t(from, to);

    // Only a terrain hit leaves a print (`:2092`); the ray is the terrain's alone.
    if (t < 0) {
      return false;
    }

    for (let axis = 0; axis < 3; axis += 1) {
      normal[axis] = cast.normal(from, to, axis);
      hit[axis] = (from[axis] ?? 0) + ((to[axis] ?? 0) - (from[axis] ?? 0)) * t;
    }

    forward[0] = -Math.sin(yaw);
    forward[1] = Math.cos(yaw);
    forward[2] = 0;

    const decal = DECAL_BLOCKS[shape.decal];

    // `getScale()` of a player is (1, 1, 1).
    if (!decalCorners(hit, forward, normal, 1, decal, corners)) {
      return false;
    }

    hooks.add(decal.texture, corners, ageMs);

    return true;
  };

  /**
   * One step: the foot at `+-decalOffset` along the bot's right axis (`mat.mulP(Point3F(offset, 0, 0))`, `:2084-2086`; right is
   * `(cos yaw, sin yaw, 0)`), then the print under it.
   */
  const print = (
    foot: Foot,
    shape: FootprintShape,
    position: Readonly<Vec3>,
    yaw: number
  ) => {
    const side = foot === 'left' ? -shape.offset : shape.offset;

    drop(
      shape,
      position[0] + side * Math.cos(yaw),
      position[1] + side * Math.sin(yaw),
      position[2],
      yaw,
      0
    );
  };

  /**
   * Dev placement (T-219, `debug/decal-commands.ts`): a print of `decal`'s shape under the world point `position` (no foot
   * offset), through the same ray, corners and hook as a live step, `ageMs` into its life. False when the ray misses terrain.
   */
  const place = (
    decal: keyof typeof DECAL_BLOCKS,
    position: Readonly<Vec3>,
    yaw: number,
    ageMs: number
  ) =>
    drop(
      { decal, offset: 0 },
      position[0],
      position[1],
      position[2],
      yaw,
      ageMs
    );

  /**
   * One simulation tick: the bots whose action thread passed a foot trigger leave a print at the pose they were drawn at
   * when the tick ran (`getRenderTransform()` in `processTick` is the last frame's, the state of the previous tick: `prev`,
   * `HYPOTHESIS`; a print is static once placed).
   */
  const onTick = (snapshot: RenderSnapshot) => {
    const { entities } = snapshot;

    for (
      let botAt = 0, botCount = entities.length;
      botAt < botCount;
      botAt += 1
    ) {
      const bot = entities[botAt];

      if (bot === undefined) {
        continue;
      }

      if (bot.kind !== 'bot') {
        continue;
      }

      const foot = tracker.step(bot);

      if (foot !== undefined) {
        print(
          foot,
          Object.hasOwn(SHAPE_FOOTPRINTS, bot.defId)
            ? (SHAPE_FOOTPRINTS[bot.defId] ?? DEFAULT_SHAPE)
            : DEFAULT_SHAPE,
          bot.prev.position,
          bot.prev.yaw
        );
      }
    }

    tracker.endTick();
  };

  /** Forgets every bot's thread (a match restart). */
  const reset = () => {
    tracker.clear();
  };

  return { onTick, place, reset };
};
