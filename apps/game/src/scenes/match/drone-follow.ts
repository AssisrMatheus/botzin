// The follow motion of a bot's drone (`bin` of the unpacked `botzin.gll`, `work/bin/botzin.patch.exe`; the per-frame
// update of the player, `0x4b0b30`, for each of the four `droneOffset` slots at `0x4b0bf2..0x4b0dd6`). Pure arithmetic over
// numbers in Torque axes (x right, y forward, z up), so a test pins it without a scene.
//
// What the original does for one slot, every frame, with `dt` in seconds:
//   1. target = the player's render transform times the slot's `droneOffset` (`0x4b0bd9..0x4b0c2b`, `MatrixF::mulP`);
//   2. a slot whose position is still at the origin (every component squared at most 0.0001) takes the target and the
//      player's orientation at once (`0x4b0c30..0x4b0c82`); a ghost's slot is never at the origin there, because
//      `Player::unpackUpdate` puts it at the player's own position first (`snapTo`, `0x4ab852..0x4ab88d`);
//   3. delta = target - position; when its length is over 0.1 the position moves by `delta * (2 * dt)` and the desired
//      orientation faces the horizontal delta (`0x4b0c86..0x4b0d81`, delta.z set to 0); otherwise the position stays and the
//      desired orientation is the player's (`0x4b0d9d`);
//   4. the slot's orientation is interpolated toward the desired one by `2 * dt` (`QuatF::interpolate`, `0x4b0d81..0x4b0dc8`).
// Both orientations are turns about the vertical, so the interpolation is the shortest arc between two headings.

/** The rate of the position and orientation easing, per second (the constant `2.0` at `0x71c6c0`). */
export const DRONE_FOLLOW_RATE = 2;
/** A position component squared at or below this counts as the origin (the constant `0.0001` at `0x71c7c0`). */
export const DRONE_ORIGIN_EPSILON = 0.0001;
/** The distance to the target above which the drone moves and turns to face its way (the constant `0.1` at `0x71c590`). */
export const DRONE_MOVE_THRESHOLD = 0.1;

const TAU = Math.PI * 2;

/**
 * The heading, in the Torque yaw convention (forward `(-sin yaw, cos yaw)`), that faces the horizontal vector `(x, y)`.
 * @param x the vector's Torque x
 * @param y the vector's Torque y
 * @returns the yaw in radians
 */
export const yawFacing = (x: number, y: number) => Math.atan2(-x, y);

/**
 * Where a point at `offset` from a bot is in the world: the bot's transform (a turn by `yaw` about z, then its position)
 * times the offset.
 * @param out three numbers, written: the world x, y and z
 * @param bot the bot's Torque position and yaw (`x`, `y`, `z`, `yaw`), the cells of a transform column
 * @param offset the offset in the bot's own axes
 */
export const mountWorldInto = (
  out: Float64Array,
  bot: Float64Array,
  offset: readonly [number, number, number]
) => {
  const yaw = bot[3] ?? 0;
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);

  out[0] = (bot[0] ?? 0) + offset[0] * cos - offset[1] * sin;
  out[1] = (bot[1] ?? 0) + offset[0] * sin + offset[1] * cos;
  out[2] = (bot[2] ?? 0) + offset[2];
};

/** The state of one drone slot: its position and heading, the fields of the original's 0x28-byte slot record. */
export class DroneFollow {
  /** Torque x. */
  x = 0;
  /** Torque y. */
  y = 0;
  /** The heading, radians (the slot's quaternion about the vertical). */
  yaw = 0;
  /** Torque z. */
  z = 0;

  /**
   * Puts the drone at the bot's own position, with the bot's heading, offset not applied. `Player::unpackUpdate`
   * does this to every slot with a shape whenever the server sets the player's position without a warp (the flag
   * read at `bin:0x4ab979` is clear, or the player is not yet properly added, `bin:0x4ab9a3..0x4ab9ac`): the first
   * update of a new ghost, and `setTransform` / `setPosition` (`bin:0x4ab777..0x4ab88d`, `bin:0x4ab852` the slot loop:
   * position at `+0x93c`, orientation `QuatF::set(mObjToWorld)` at `+0x948`). The follow step then eases the drone out
   * to its offset (`step`), so a drone deploys from its bot instead of appearing at its mount.
   * @param x the bot's Torque x
   * @param y the bot's Torque y
   * @param z the bot's Torque z
   * @param yaw the bot's heading
   */
  snapTo(x: number, y: number, z: number, yaw: number) {
    this.x = x;
    this.y = y;
    this.z = z;
    this.yaw = yaw;
  }

  /**
   * Moves the drone one frame toward its target.
   * @param tx the target's Torque x (the bot's transform times the slot's offset)
   * @param ty the target's Torque y
   * @param tz the target's Torque z
   * @param botYaw the bot's heading
   * @param dt the frame's seconds
   */
  step(tx: number, ty: number, tz: number, botYaw: number, dt: number) {
    if (
      this.x * this.x <= DRONE_ORIGIN_EPSILON &&
      this.y * this.y <= DRONE_ORIGIN_EPSILON &&
      this.z * this.z <= DRONE_ORIGIN_EPSILON
    ) {
      this.x = tx;
      this.y = ty;
      this.z = tz;
      this.yaw = botYaw;
    }

    const dx = tx - this.x;
    const dy = ty - this.y;
    const dz = tz - this.z;
    let wanted = botYaw;

    if (Math.sqrt(dx * dx + dy * dy + dz * dz) > DRONE_MOVE_THRESHOLD) {
      const move = DRONE_FOLLOW_RATE * dt;

      this.x += dx * move;
      this.y += dy * move;
      this.z += dz * move;
      wanted = yawFacing(dx, dy);
    }

    const turn = wanted - this.yaw;

    this.yaw +=
      (turn - TAU * Math.round(turn / TAU)) * (DRONE_FOLLOW_RATE * dt);
  }
}
