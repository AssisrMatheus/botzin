// Deterministic two-team, multi-weapon combat script for `?benchmarkScene=1`: both teams alternate turns, cycle through
// distinct weapons via sim tray inputs, switch between their bots, aim at the live enemy and fire repeatedly. Self-
// contained (imports none of the debug-only scripted test modules, T-392 Q17) so it works identically in development
// and production builds. It holds no game rule: every phase, turn order, weapon mount and projectile comes out of the
// Rust/WASM simulation (INV-STRUCTURE-005).
import type { EntityView, RenderSnapshot, Vec3 } from '@botzin/snapshot/types';

import { tabPlayersSlot } from '../controls.ts';
import { PATH_MAX_SAMPLES, PATH_SAMPLE_FLOATS } from './sim-wasm.ts';

/** Bots per team in the benchmark match (2 bots per team = 4 bots in combat). */
export const BENCHMARK_BOTS_PER_PLAYER = 2;

/** Distinct gen-1 projectile weapons cycled by both teams in tray order (`AssaultRifle` has 999 ammo as fallback). */
export const BENCHMARK_ITEMS: readonly string[] = [
  'SingleCannon',
  'DualCannon',
  'LightRocketLauncher',
  'GrenadeLauncher',
  'MachineGun',
  'AssaultRifle'
];

/** Fixed deterministic match seed for every benchmark run. */
export const BENCHMARK_SEED: readonly [number, number] = [2, 3];

/** Turn clock used by the benchmark match, in milliseconds. */
export const BENCHMARK_TURN_TIME_MS = 15_000;

/** Per-team tray-slot rotation so the two teams fire different weapons on consecutive turns. */
const TEAM_SLOT_ORDERS: readonly (readonly number[])[] = [
  [0, 2, 4, 1, 3, 5],
  [1, 3, 5, 2, 4, 0]
];

/** Cap charge duration in ticks so benchmark turns fire briskly without stalling. */
const MAX_BENCHMARK_HOLD_TICKS = 22;

/** Aim offset above a bot's feet (the bot's box is 1.5 m high). */
const BODY_HEIGHT = 1;

/** Launch elevation aimed toward the enemy, radians above the horizon (~35 deg). */
const AIM_ELEVATION_RAD = 0.61;

/** Fallback charge ticks when no trajectory aid callback is supplied (unit tests). */
const FALLBACK_HOLD_TICKS = [10, 14, 18] as const;

/** Remaining turn clock below which the script releases immediately, ms. */
const CLOCK_RESERVE_MS = 1_500;

/** Ticks to wait for a sent yaw/pitch delta to appear in the snapshot. */
const TURN_WAIT_TICKS = 3;

/** Normalises an angle in radians to `[-pi, pi]`. */
const wrapAngle = (radians: number) => {
  let wrapped = (radians + Math.PI) % (2 * Math.PI);

  if (wrapped < 0) wrapped += 2 * Math.PI;

  return wrapped - Math.PI;
};

/** Computes Torque Move yaw/pitch deltas from `shooter` toward `target` at a lofted artillery elevation. */
const benchmarkAimDelta = (
  shooter: {
    readonly pitch: number;
    readonly position: Vec3;
    readonly yaw: number;
  },
  target: Vec3
) => {
  const dx = target[0] - shooter.position[0];
  const dy = target[1] - shooter.position[1];
  // Torque yaw is clockwise from +Y (`atan2(dx, dy)`).
  const desiredYaw = Math.atan2(dx, dy);
  // Torque Move pitch is positive downwards, so aiming upwards is negative.
  const desiredPitch = -AIM_ELEVATION_RAD;

  return {
    pitch: wrapAngle(desiredPitch - shooter.pitch),
    yaw: wrapAngle(desiredYaw - shooter.yaw)
  };
};

/** Finds the active turn's shooter and the nearest/lowest-health live enemy bot; `null` if either is missing. */
const pickTurnBots = (snapshot: RenderSnapshot) => {
  const turnClient = snapshot.hud.turnClient;

  if (turnClient === null) return null;

  const team = turnClient + 1;
  const bots = snapshot.entities.filter(
    (entity) => entity.kind === 'bot' && entity.life === 'alive'
  );
  const followed = bots.find(
    (bot) => bot.id === snapshot.camera.follow && bot.team === team
  );
  const shooter = followed ?? bots.find((bot) => bot.team === team);

  if (shooter === undefined) return null;

  /** Ranks live enemies by remaining health, then horizontal distance, then id. */
  const rank = (a: EntityView, b: EntityView) =>
    a.health - b.health ||
    Math.hypot(
      a.curr.position[0] - shooter.curr.position[0],
      a.curr.position[1] - shooter.curr.position[1]
    ) -
      Math.hypot(
        b.curr.position[0] - shooter.curr.position[0],
        b.curr.position[1] - shooter.curr.position[1]
      ) ||
    a.id - b.id;
  const target = bots.filter((bot) => bot.team !== team).toSorted(rank)[0];

  return target === undefined ? null : { shooter, target };
};

/** Reads the last sample of the trajectory aid path, or `null` when empty. */
const aidEndPoint = (path: Float32Array, count: number): null | Vec3 => {
  if (count <= 0) return null;
  const base = (count - 1) * PATH_SAMPLE_FLOATS;

  return [path[base] ?? 0, path[base + 1] ?? 0, path[base + 2] ?? 0];
};

/** Whether the page query explicitly requests the local benchmark scene (`?benchmarkScene=1`). */
export const isBenchmarkScene = (search: string | undefined) =>
  new URLSearchParams(search ?? '').get('benchmarkScene') === '1';

/**
 * Creates a deterministic sim-input script for two teams shooting different weapons repeatedly. Works in all builds
 * (including production) so the benchmark iframe runs the same workload everywhere.
 */
export const createBenchmarkScript = ({
  trajectory
}: {
  /** Optional trajectory-aid sampler (`botzin_sim_trajectory`) for timing release near the enemy distance. */
  readonly trajectory?: (target: Float32Array) => number;
} = {}) => {
  const clientTurns = new Map<number, number>();
  const path =
    trajectory === undefined
      ? undefined
      : new Float32Array(PATH_MAX_SAMPLES * PATH_SAMPLE_FLOATS);

  let equippedTurn = -1;
  let pendingSlot: null | number = null;
  let activeTurn = -1;
  let held = 0;
  let released = false;
  let targetPos: null | Vec3 = null;
  let shooterPos: null | Vec3 = null;
  let lookOut = { pitch: 0, yaw: 0 };
  let turnSent: null | { pitch: number; yaw: number } = null;
  let turnWait = 0;
  let aimedTurn = -1;

  /** Chooses the next tray slot for `turnClient` on its `turnIndex`-th turn. */
  const slotFor = (turnClient: number, turnIndex: number) => {
    const order = TEAM_SLOT_ORDERS[
      Math.abs(turnClient) % TEAM_SLOT_ORDERS.length
    ] ??
      TEAM_SLOT_ORDERS[0] ?? [0];

    return order[turnIndex % order.length] ?? 0;
  };

  /** Resets per-turn firing state whenever a new turn begins. */
  const syncTurn = (turnNum: number) => {
    if (turnNum !== activeTurn) {
      activeTurn = turnNum;
      held = 0;
      released = false;
      targetPos = null;
      shooterPos = null;
      turnSent = null;
      turnWait = 0;
    }
  };

  /** One tick of aid-guided aiming and charging; returns whether to keep holding the trigger. */
  const aidHold = (snapshot: RenderSnapshot) => {
    const bots = pickTurnBots(snapshot);

    if (bots === null || path === undefined || trajectory === undefined) {
      return false;
    }

    const { shooter, target } = bots;

    if (held === 1) {
      targetPos = [
        target.curr.position[0],
        target.curr.position[1],
        target.curr.position[2] + BODY_HEIGHT
      ];
      shooterPos = [...shooter.curr.position] as Vec3;
      lookOut = benchmarkAimDelta(shooter.curr, targetPos);
      turnSent = { pitch: shooter.curr.pitch, yaw: shooter.curr.yaw };
      turnWait = 0;

      return true;
    }

    if (
      targetPos === null ||
      shooterPos === null ||
      held >= MAX_BENCHMARK_HOLD_TICKS
    ) {
      return false;
    }

    const clock = snapshot.hud.clockRemainingMs;

    if (clock !== null && clock < CLOCK_RESERVE_MS) return false;

    if (turnSent !== null) {
      turnWait += 1;
      if (
        shooter.curr.yaw === turnSent.yaw &&
        shooter.curr.pitch === turnSent.pitch &&
        turnWait < TURN_WAIT_TICKS
      ) {
        return true;
      }
      turnSent = null;
    }

    const count = trajectory(path);
    const landing = aidEndPoint(path, count);

    if (landing === null) return true;

    const targetDist = Math.hypot(
      targetPos[0] - shooterPos[0],
      targetPos[1] - shooterPos[1]
    );
    const landingDist = Math.hypot(
      landing[0] - shooterPos[0],
      landing[1] - shooterPos[1]
    );

    return landingDist < targetDist;
  };

  /** Equips the next weapon in the active team's rotation at each turn start, alternating bots with Tab. */
  const equip = (snapshot: RenderSnapshot) => {
    if (snapshot.hud.phase !== 'starting') return null;

    const turnClient = snapshot.hud.turnClient;

    if (turnClient === null) return null;

    if (snapshot.hud.turnNum !== equippedTurn) {
      equippedTurn = snapshot.hud.turnNum;
      const turnIndex = clientTurns.get(turnClient) ?? 0;

      clientTurns.set(turnClient, turnIndex + 1);
      const chosenSlot = slotFor(turnClient, turnIndex);
      const mine = snapshot.entities.filter(
        (entity) =>
          entity.kind === 'bot' &&
          entity.life === 'alive' &&
          entity.team === turnClient + 1
      );

      if (turnIndex >= 1 && mine.length >= 2) {
        pendingSlot = chosenSlot;

        return tabPlayersSlot;
      }

      pendingSlot = null;

      return chosenSlot;
    }

    if (pendingSlot !== null) {
      const slot = pendingSlot;

      pendingSlot = null;

      return slot;
    }

    return null;
  };

  /** Advances trigger state for the next tick; fires once per active turn, indefinitely across both teams. */
  const next = (snapshot: RenderSnapshot) => {
    syncTurn(snapshot.hud.turnNum);

    if (snapshot.hud.phase !== 'active') {
      held = 0;
      released = false;

      return false;
    }

    if (released) return false;

    if (path !== undefined) {
      held += 1;
      if (aidHold(snapshot)) return true;
    } else {
      const turnClient = snapshot.hud.turnClient ?? 0;
      const turnIndex = Math.max(0, (clientTurns.get(turnClient) ?? 1) - 1);
      const targetHold =
        FALLBACK_HOLD_TICKS[turnIndex % FALLBACK_HOLD_TICKS.length] ?? 12;

      if (held < targetHold) {
        held += 1;

        return true;
      }
    }

    held = 0;
    released = true;

    return false;
  };

  /** Returns the yaw and pitch deltas for the next tick. */
  const look = (snapshot: RenderSnapshot) => {
    syncTurn(snapshot.hud.turnNum);

    const zero = { pitch: 0, yaw: 0 };

    if (path !== undefined) {
      const out = lookOut;

      lookOut = zero;

      return out;
    }

    if (
      snapshot.hud.phase !== 'active' ||
      released ||
      aimedTurn === snapshot.hud.turnNum
    ) {
      return zero;
    }

    const bots = pickTurnBots(snapshot);

    if (bots === null) return zero;
    aimedTurn = snapshot.hud.turnNum;

    return benchmarkAimDelta(bots.shooter.curr, [
      bots.target.curr.position[0],
      bots.target.curr.position[1],
      bots.target.curr.position[2] + BODY_HEIGHT
    ]);
  };

  return { equip, look, next };
};
