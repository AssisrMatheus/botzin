// The rules of the client's `Debris` object (T-150), over `DEBRIS` of `datablocks.ts`. Stock Torque
// `vendor/tge14/$HWNDPARENT/engine/game/debris.cc` (read for how each field is used, no code copied; the binary's field
// names equal stock, `HYPOTHESIS` that the bodies do):
//
// - `launch` is `Explosion::launchDebris`'s `init(pos, velocity)` and `onAdd` (`:439`): the velocity is renormalised to
//   `velocity +- velocityVariance`, the life is `lifetime` plus a draw of the variance, the bounce count `numBounces` plus
//   a draw of `bounceVariance`, and the spin rates are drawn between `minSpinSpeed` and `maxSpinSpeed` (the z rate scaled by
//   0.1 to 0.5). `useRadiusMass` raises the radius to `baseRadius` and scales elasticity, friction and spin by the ratio.
// - `advance` is `advanceTime` (`:596`): life runs down; a live debris spins, falls (`computeNewState`: gravity
//   `-9.81 * gravModifier`, a speed cap at `terminalVelocity`), is cast against the world for a bounce (`bounce`: the
//   reflection, friction on the tangent, elasticity on the speed), and its emitters emit from the last position to this one.
//   A bounce that exhausts the count explodes it (`explodeOnMaxBounce`, the debris explosion at its position along +z) and
//   ends it.
// Presentation only (INV-STRUCTURE-005). A CPU loop with a reason: the bounce needs the world's ray cast, which is a call
// into the simulation's WebAssembly, and the pool is at most 32 bodies.
import type { DebrisBlock, Vector } from './effect-blocks.ts';
import type { Random } from './random.ts';

import { hypotInto } from './hypot.ts';

/** What debris asks of the world. */
export type DebrisHooks = {
  /** Creates a new emitter of the datablock; its slot, or -1. */
  readonly begin: (emitter: string) => number;
  /** The world cast of `bounce` (`csmStaticCollisionMask`): true with `hit` filled when the segment meets a surface. */
  readonly cast: (from: Vector, to: Vector, hit: Hit) => boolean;
  /** `emitParticles(lastPos, pos, axis, velocity, ms)` of one emitter. */
  readonly emit: (
    emitter: string,
    slot: number,
    from: Vector,
    to: Vector,
    axis: Vector,
    velocity: Vector,
    ms: number
  ) => void;
  /** `Debris::explode`: the datablock's explosion at the position, normal (0, 0, 1), fade 1. */
  readonly explode: (name: string, position: Vector) => void;
};

/** A ray cast result: the fraction along the segment and the hit surface's normal. */
export type Hit = { normal: Vector; t: number };

/** What a visitor sees of a live body. */
export type Visible = {
  readonly index: number;
  readonly life: number;
  readonly orientation: readonly number[];
  readonly position: Vector;
};

/** One debris body. */
type Body = {
  active: boolean;
  bounces: number;
  elasticity: number;
  friction: number;
  lastPosition: Vector;
  life: number;
  /** The orientation, row-major 3x3 in Torque axes (`mObjToWorld`). */
  orientation: number[];
  position: Vector;
  radius: number;
  rotation: Vector;
  settled: boolean;
  slots: number[];
  tickPosition: Vector;
  velocity: Vector;
};

const RAD = Math.PI / 180;

/** `DebrisData::mRadius` before `useRadiusMass`: no shape part, so the constructor's 0.2 (`debris.cc:370`). */
const START_RADIUS = 0.2;

/** Gravity (`computeNewState`, `-9.81`). */
const GRAVITY = 9.81;

/** The stock `m_matF_set_euler` rotation `Rz * Rx * Ry` as a row-major 3x3 (`mMath_C.cc:203`, `HYPOTHESIS` for the order). */
const eulerMatrix = (
  rotation: readonly number[],
  dt: Float64Array,
  out: number[]
) => {
  // The angles `rotation[i] * dt * RAD` (the same products as the caller made, in the same order) are formed here, so no
  // number crosses a call: a double argument is boxed when the callee is not inlined (T-328).
  const x = (rotation[0] ?? 0) * (dt[0] ?? 0) * RAD;
  const y = (rotation[1] ?? 0) * (dt[0] ?? 0) * RAD;
  const z = (rotation[2] ?? 0) * (dt[0] ?? 0) * RAD;
  const sx = Math.sin(x);
  const cx = Math.cos(x);
  const sy = Math.sin(y);
  const cy = Math.cos(y);
  const sz = Math.sin(z);
  const cz = Math.cos(z);

  out[0] = cy * cz - sx * sy * sz;
  out[1] = cz * sx * sy + cy * sz;
  out[2] = -cx * sy;
  out[3] = -cx * sz;
  out[4] = cx * cz;
  out[5] = sx;
  out[6] = cz * sy + cy * sx * sz;
  out[7] = sy * sz - cy * cz * sx;
  out[8] = cx * cy;
};

/** Creates the debris pool of `capacity` bodies. */
export const createDebris = ({
  block,
  capacity,
  hooks,
  random
}: {
  readonly block: DebrisBlock['data'];
  readonly capacity: number;
  readonly hooks: DebrisHooks;
  readonly random: Random;
}) => {
  const pool: Body[] = Array.from({ length: capacity }, () => ({
    active: false,
    bounces: 0,
    elasticity: 0,
    friction: 0,
    lastPosition: [0, 0, 0],
    life: 0,
    orientation: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    position: [0, 0, 0],
    radius: START_RADIUS,
    rotation: [0, 0, 0],
    settled: false,
    slots: Array.from({ length: block.emitters.length }, () => -1),
    tickPosition: [0, 0, 0],
    velocity: [0, 0, 0]
  }));
  const hit: Hit = { normal: [0, 0, 1], t: 0 };
  const next: Vector = [0, 0, 0];
  const extent: Vector = [0, 0, 0];
  const direction: Vector = [0, 0, 0];
  const axis: Vector = [0, 0, 1];
  const spin: number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const product: number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  /** The one record `visit` hands out, rewritten per body (no object per body per frame). */
  const seen: { -readonly [K in keyof Visible]: Visible[K] } = {
    index: 0,
    life: 0,
    orientation: pool[0]?.orientation ?? [],
    position: [0, 0, 0]
  };
  /** The step's seconds, read by `bounce` (a cell: a number argument to a call that is not inlined is boxed). */
  const step = new Float64Array(1);
  /** The result cell of `hypotInto` (a returned double is boxed when the callee is not inlined, T-328). */
  const lengthCell = new Float64Array(1);
  /** `extent - position` of `bounce`. */
  const span: Vector = [0, 0, 0];
  let launched = 0;

  /** `Debris::init` and `onAdd`: a body leaves `position` with `velocity`. */
  const launch = (
    position: Vector,
    velocity: Vector,
    radius = START_RADIUS,
    yaw = 0
  ) => {
    const body = pool.find((candidate) => !candidate.active);

    if (body === undefined) {
      return false;
    }

    body.active = true;
    body.tickPosition[0] = position[0];
    body.tickPosition[1] = position[1];
    body.tickPosition[2] = position[2];
    body.position[0] = position[0];
    body.position[1] = position[1];
    body.position[2] = position[2];
    body.lastPosition[0] = position[0];
    body.lastPosition[1] = position[1];
    body.lastPosition[2] = position[2];
    for (let index = 0; index < 9; index += 1) {
      body.orientation[index] = index % 4 === 0 ? 1 : 0;
    }
    body.settled = false;
    if (yaw !== 0) {
      body.orientation[0] = body.orientation[4] = Math.cos(yaw);
      body.orientation[3] = Math.sin(yaw);
      body.orientation[1] = -body.orientation[3];
    }
    body.radius = radius;
    launched += 1;

    // `lifeVar = (variance * 2 * randF(-1, 1)) - variance`, which the engine adds to the lifetime (`:447`).
    body.life =
      block.lifetime +
      (block.lifetimeVariance * 2 * random.randRange(-1, 1) -
        block.lifetimeVariance);
    body.bounces =
      block.numBounces +
      random.randIn(-block.bounceVariance, block.bounceVariance);

    let xSpin = random.randRange(block.minSpinSpeed, block.maxSpinSpeed);
    let zSpin = random.randRange(block.minSpinSpeed, block.maxSpinSpeed);

    zSpin *= random.randRange(0.1, 0.5);
    body.elasticity = block.elasticity;
    body.friction = block.friction;

    // The velocity keeps its direction and takes the datablock's speed (`:520`).
    hypotInto(velocity, lengthCell);

    const length = lengthCell[0] ?? 0;
    const speed =
      block.velocity !== 0
        ? block.velocity +
          random.randRange(-block.velocityVariance, block.velocityVariance)
        : length;
    const scale = length > 0 && block.velocity !== 0 ? speed / length : 1;

    body.velocity[0] = velocity[0] * scale;
    body.velocity[1] = velocity[1] * scale;
    body.velocity[2] = velocity[2] * scale;

    if (block.useRadiusMass) {
      body.radius = Math.max(body.radius, block.baseRadius);

      const factor = block.baseRadius / body.radius;

      body.elasticity *= factor;
      body.friction *= factor;
      xSpin *= factor;
      zSpin *= factor;
    }

    body.rotation[0] = xSpin;
    body.rotation[1] = 0;
    body.rotation[2] = zSpin;
    for (let index = 0; index < block.emitters.length; index += 1) {
      body.slots[index] = hooks.begin(block.emitters[index] ?? '');
    }

    return true;
  };

  /** `Debris::bounce` (`:675`): true, and the body moved, when the segment to `next` meets a surface. */
  const bounce = (body: Body) => {
    const dt = step[0] ?? 0;

    direction[0] = next[0] - body.position[0];
    direction[1] = next[1] - body.position[1];
    direction[2] = next[2] - body.position[2];

    hypotInto(direction, lengthCell);

    const moveDist = lengthCell[0] ?? 0;

    if (moveDist === 0) {
      return false;
    }

    direction[0] /= moveDist;
    direction[1] /= moveDist;
    direction[2] /= moveDist;
    extent[0] = next[0] + direction[0] * body.radius;
    extent[1] = next[1] + direction[1] * body.radius;
    extent[2] = next[2] + direction[2] * body.radius;

    span[0] = extent[0] - body.position[0];
    span[1] = extent[1] - body.position[1];
    span[2] = extent[2] - body.position[2];
    hypotInto(span, lengthCell);

    const totalDist = lengthCell[0] ?? 0;
    const movePercent = moveDist / totalDist;

    if (!hooks.cast(body.position, extent, hit)) {
      return false;
    }

    // The segment's length is `totalDist`; the engine's `rayInfo.t` is a fraction of it and is then multiplied by the
    // move fraction again (`:711`), which this keeps.
    const nx = hit.normal[0];
    const ny = hit.normal[1];
    const nz = hit.normal[2];
    const vx = body.velocity[0];
    const vy = body.velocity[1];
    const vz = body.velocity[2];
    const reflect = (vx * nx + vy * ny + vz * nz) * 2;
    const rx = vx - nx * reflect;
    const ry = vy - ny * reflect;
    const rz = vz - nz * reflect;
    const tangent = rx * nx + ry * ny + rz * nz;
    let ux = rx - (rx - nx * tangent) * body.friction;
    let uy = ry - (ry - ny * tangent) * body.friction;
    let uz = rz - (rz - nz * tangent) * body.friction;

    ux *= body.elasticity;
    uy *= body.elasticity;
    uz *= body.elasticity;
    body.velocity[0] = ux;
    body.velocity[1] = uy;
    body.velocity[2] = uz;

    const along = hit.t * movePercent;

    body.position[0] += direction[0] * along + ux * dt;
    body.position[1] += direction[1] * along + uy * dt;
    body.position[2] += direction[2] * along + uz * dt;
    body.rotation[0] *= body.elasticity;
    body.rotation[1] *= body.elasticity;
    body.rotation[2] *= body.elasticity;

    return true;
  };

  /**
   * `Debris::advanceTime(dt)` for every body, `dt` being `ms / 1000`: `ms` is the whole milliseconds the emitters get. The
   * seconds are formed here, so the caller passes no derived double to a call that is not inlined (T-328).
   */
  const advance = (ms: number) => {
    const dt = ms / 1000;

    step[0] = dt;

    for (
      let bodyAt = 0, bodyCount = pool.length;
      bodyAt < bodyCount;
      bodyAt += 1
    ) {
      const body = pool[bodyAt];

      if (body === undefined) {
        continue;
      }

      if (!body.active) {
        continue;
      }

      body.life -= dt;

      if (body.life <= 0) {
        body.life = 0;
        body.active = false;
        continue;
      }

      if (body.settled) continue;
      body.lastPosition[0] = body.position[0];
      body.lastPosition[1] = body.position[1];
      body.lastPosition[2] = body.position[2];

      // `rotate`: the orientation turns by the Euler angles of this step.
      eulerMatrix(body.rotation, step, spin);
      for (let row = 0; row < 3; row += 1) {
        for (let column = 0; column < 3; column += 1) {
          product[row * 3 + column] =
            (body.orientation[row * 3] ?? 0) * (spin[column] ?? 0) +
            (body.orientation[row * 3 + 1] ?? 0) * (spin[3 + column] ?? 0) +
            (body.orientation[row * 3 + 2] ?? 0) * (spin[6 + column] ?? 0);
        }
      }
      for (let index = 0; index < 9; index += 1) {
        body.orientation[index] = product[index] ?? 0;
      }

      // `computeNewState`: gravity, or the speed cap, then the step.
      next[0] = body.position[0];
      next[1] = body.position[1];
      next[2] = body.position[2];

      hypotInto(body.velocity, lengthCell);

      const speed = lengthCell[0] ?? 0;

      if (block.terminalVelocity > 0.0001 && speed > block.terminalVelocity) {
        const factor = block.terminalVelocity / speed;

        body.velocity[0] *= factor;
        body.velocity[1] *= factor;
        body.velocity[2] *= factor;
      } else {
        body.velocity[2] -= GRAVITY * block.gravModifier * dt;
      }

      next[0] += body.velocity[0] * dt;
      next[1] += body.velocity[1] * dt;
      next[2] += body.velocity[2] * dt;

      if (bounce(body)) {
        body.bounces -= 1;

        if (body.bounces <= 0) {
          if (block.explodeOnMaxBounce) {
            hooks.explode(block.explosion, body.position);
            body.life = 0;
            body.active = false;
            continue;
          }

          if (block.snapOnMaxBounce) {
            // Debris::advanceTime (debris.cc:641-653): flatten the forward column, rebuild its right and up axes.
            const forwardX = body.orientation[1] ?? 0;
            const forwardY = body.orientation[4] ?? 0;
            const length = Math.hypot(forwardX, forwardY);
            body.orientation[0] = length > 0 ? forwardY / length : 0;
            body.orientation[3] = length > 0 ? -forwardX / length : -1;
            body.orientation[1] = forwardX;
            body.orientation[4] = forwardY;
            body.orientation[2] =
              body.orientation[5] =
              body.orientation[6] =
              body.orientation[7] =
                0;
            body.orientation[8] = length;
            body.position[0] = body.tickPosition[0];
            body.position[1] = body.tickPosition[1];
            body.position[2] = body.tickPosition[2] + 0.1;
          }

          if (block.staticOnMaxBounce) {
            body.settled = true;
            body.velocity[0] = body.velocity[1] = body.velocity[2] = 0;
            body.rotation[0] = body.rotation[1] = body.rotation[2] = 0;
          }
        }
      } else {
        body.position[0] = next[0];
        body.position[1] = next[1];
        body.position[2] = next[2];
      }

      // `updateEmitters`: emit from the last position to this one, the axis opposite to the velocity.
      axis[0] = -body.velocity[0];
      axis[1] = -body.velocity[1];
      axis[2] = -body.velocity[2];

      hypotInto(axis, lengthCell);

      const length = lengthCell[0] ?? 0;

      if (length === 0) {
        axis[0] = 0;
        axis[1] = 0;
        axis[2] = 1;
      } else {
        axis[0] /= length;
        axis[1] /= length;
        axis[2] /= length;
      }

      for (let index = 0; index < block.emitters.length; index += 1) {
        const slot = body.slots[index] ?? -1;

        if (slot >= 0) {
          hooks.emit(
            block.emitters[index] ?? '',
            slot,
            body.lastPosition,
            body.position,
            axis,
            body.velocity,
            ms
          );
        }
      }
    }
  };

  /** Calls `visit` for every live body. */
  const visit = (visitor: (body: Visible) => void) => {
    for (let index = 0; index < pool.length; index += 1) {
      const body = pool[index];

      if (body?.active) {
        seen.index = index;
        seen.life = body.life;
        seen.orientation = body.orientation;
        seen.position = body.position;
        visitor(seen);
      }
    }
  };

  /** Removes every body (a match restart). */
  const clear = () => {
    for (
      let bodyAt = 0, bodyCount = pool.length;
      bodyAt < bodyCount;
      bodyAt += 1
    ) {
      const body = pool[bodyAt];

      if (body === undefined) {
        continue;
      }

      body.active = false;
    }
  };

  /** How many bodies were launched since the pool was made. */
  const launchedCount = () => launched;

  /** How many bodies are live. */
  const live = () => pool.filter((body) => body.active).length;

  return {
    advance,
    clear,
    launch /**
     *
     */,
    launched: launchedCount,
    live,
    /** Debris::processTick copies the render transform used by snapOnMaxBounce (debris.cc:599,651). */
    processTick() {
      for (const body of pool) {
        if (!body.active) continue;
        body.tickPosition[0] = body.position[0];
        body.tickPosition[1] = body.position[1];
        body.tickPosition[2] = body.position[2];
      }
    },
    visit
  };
};
