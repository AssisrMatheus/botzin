// The values the match layer feeds to the Classic HUD's lag icon and crosshair (T-180). Pure, so a Bun test states them.
import {
  lagIconVisible,
  type TrajectoryMode
} from '../../shell/hud/hud-overlays.ts';

/**
 * `MatchHud.lagging` (`shell/game-bus.ts`): the engine's `detectLag` compares the time since the last packet with
 * `$Pref::Net::LagThreshold` (400 ms, `script:base/client/defaults.cs:15`) and the script ignores a local connection
 * (`script:base/client/serverConnection.cs:16-26`). `sinceLastPacketMs` is the net link's last-received age, null for a
 * local match (no link) or before an opponent joined.
 */
export const laggingFeed = (local: boolean, sinceLastPacketMs: null | number) =>
  lagIconVisible(local, sinceLastPacketMs);

/** A bot as the aim ray sees it, in Torque coordinates. */
export type RayTarget = {
  /** `armor.boundingBox` of the bot's datablock (`PlayerData.boundingBox`, `script:base/server/player.cs:757`). */
  readonly box: readonly [number, number, number];
  readonly position: readonly [number, number, number];
  /** `1 - getDamageValue()`: the remaining health share. */
  readonly share: number;
  readonly yaw: number;
};

/** The distance along a segment at which it enters a bot's box, or null: the slab test of `player_cast::cast` (`bin:0x4a6360`). */
const boxHit = (
  target: RayTarget,
  from: readonly [number, number, number],
  to: readonly [number, number, number],
  range: number
) => {
  const sin = Math.sin(target.yaw);
  const cos = Math.cos(target.yaw);
  /** Puts a Torque point in the bot's yawed frame. */
  const local = (p: readonly [number, number, number]) => {
    const x = p[0] - target.position[0];
    const y = p[1] - target.position[1];

    return [cos * x + sin * y, -sin * x + cos * y, p[2] - target.position[2]];
  };
  const start = local(from);
  const end = local(to);
  const min = [-target.box[0] * 0.5, -target.box[1] * 0.5, 0];
  const max = [target.box[0] * 0.5, target.box[1] * 0.5, target.box[2]];
  let enter = 0;
  let leave = 1;

  for (let axis = 0; axis < 3; axis += 1) {
    const a = start[axis] ?? 0;
    const delta = (end[axis] ?? 0) - a;
    const lo = min[axis] ?? 0;
    const hi = max[axis] ?? 0;

    if (delta === 0) {
      if (a < lo || a > hi) {
        return null;
      }
    } else {
      const t1 = (lo - a) / delta;
      const t2 = (hi - a) / delta;

      enter = Math.max(enter, Math.min(t1, t2));
      leave = Math.min(leave, Math.max(t1, t2));

      if (enter > leave) {
        return null;
      }
    }
  }

  return enter * range;
};

/**
 * The remaining health share of the first named shape the camera ray meets, as stock `GuiCrossHairHud::onRender` casts it
 * (`vendor/tge14/.../game/fps/guiCrossHairHud.cc`: from the camera along its forward axis for the visible distance, over
 * terrain, interiors and shapes, the control object's collision off). `terrainT` is the session's ray cast
 * (`botzin_sim_cast_ray`: the fraction of the segment at the first terrain or static surface, `-1` for none), so terrain
 * and interiors block the ray; each bot's hit volume is its datablock `boundingBox`, as the projectile rays use it.
 */
export const aimTargetShare = (
  origin: readonly [number, number, number],
  direction: readonly [number, number, number],
  range: number,
  targets: readonly RayTarget[],
  terrainT: (
    from: readonly [number, number, number],
    to: readonly [number, number, number]
  ) => number
) => {
  const end = [
    origin[0] + direction[0] * range,
    origin[1] + direction[1] * range,
    origin[2] + direction[2] * range
  ] as const;
  const t = terrainT(origin, end);
  let nearest = t < 0 ? Infinity : t * range;
  let share: null | number = null;

  for (const target of targets) {
    const distance = boxHit(target, origin, end, range);

    if (distance !== null && distance < nearest) {
      nearest = distance;
      share = target.share;
    }
  }

  return share;
};

/** The `MatchHud.crosshair` value: the first-person flag, the `T` mode and the aimed shape's health share. */
export const crosshairFeed = (
  firstPerson: boolean,
  mode: TrajectoryMode,
  targetHealth: null | number
) => ({ firstPerson, mode, targetHealth });
