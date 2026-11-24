// The kitchen sink's static weapon effects (T-463, owner 2026-11-20: "for sink scenes, also add a static projectile and a
// static explosion emitter, static as in it doesn't move but animates on loop, for validation"): a projectile held in
// space beside the bot, its shape, trail and light running as in flight, and an explosion on the ground beside it,
// replayed every `explosionPeriod` seconds. Both go through the match's own paths, never a look-alike: the projectile
// is one more entity of the still snapshot (the driver draws its shape or ball and submits its light; the effects'
// triggers start and feed its trail from the snapshots they are handed every 32 ms of render time), and the explosion
// is the tick event a projectile's impact raises (SingleCannon's drawn explosion, another weapon's light,
// `explosion-flashes.ts`). Nothing ticks the simulation: the render clock drives both. `explosionPhase` at 0 to 1 holds
// the explosion at that share of its period: it is replayed from its start, the effects are stepped to the phase in
// 32 ms steps, and the effects' frame clock is held until the phase is released. Pure over its injected seams.
// spec: docs/specs/game/scenes/validation.md#the-kitchen-sink-scene
import type { EntityView, RenderSnapshot } from '@botzin/snapshot/types';

/** What the sink hands the effects. */
export type SinkFxSeams = Readonly<{
  /** Steps the effects by `ms` (the effects' debug advance). */
  advanceEffects: (ms: number) => void;
  /** The still snapshot (tick 0), the projectile entity's template and the snapshot the effects are handed. */
  base: () => RenderSnapshot | undefined;
  /** Hands the effects one tick: its events and its snapshot (`effects.onTick`). */
  onTick: (snapshot: RenderSnapshot, events: RenderSnapshot['events']) => void;
  /** Replaces the entities the still snapshot draws on top of tick 0's. */
  setExtraEntities: (entities: readonly EntityView[]) => void;
  /** Holds (or releases) the effects' frame clock. */
  setHeld: (held: boolean) => void;
}>;

/** The sink effects' state, the `sink` levers' values. */
export type SinkFxState = {
  explosion: boolean;
  /** Seconds per explosion loop. */
  explosionPeriod: number;
  /** -1: the loop runs; 0 to 1: held at that share of the period. */
  explosionPhase: number;
  projectile: boolean;
  weapon: string;
};

/** A point in Torque axes. */
type Point = readonly [number, number, number];

/** The tick the effects' triggers expect between snapshots (`TickMs`, 32 ms). */
const TICK_MS = 32;

/** The held projectile's id: out of the simulation's range. */
const PROJECTILE_ID = 9_000_001;

/** The held projectile's apparent speed along the layout's `flight`, metres per second: low, so its trail stays short. */
const SPEED = 10;

/** Creates the static effects over the sink's layout points. */
// spec: docs/specs/game/scenes/validation.md#the-kitchen-sink-scene
export const createSinkFx = (
  points: Readonly<{ explosion: Point; flight: Point; projectile: Point }>,
  seams: SinkFxSeams,
  initial: SinkFxState
) => {
  const state: SinkFxState = { ...initial };
  let tickClock = 0;
  let loopClock = Number.POSITIVE_INFINITY;
  let held = false;
  let projectileEntity: EntityView | undefined;
  let drawn: RenderSnapshot | undefined;
  let explosionEvent: RenderSnapshot['events'] = [];
  const NO_EVENTS: RenderSnapshot['events'] = [];

  /** The projectile entity of the current weapon, made from tick 0's first bot (once per weapon change). */
  const rebuildProjectile = () => {
    const base = seams.base();
    const template = base?.entities.find((entity) => entity.kind === 'bot');

    if (base === undefined || template === undefined || !state.projectile) {
      projectileEntity = undefined;
      drawn = base;
      seams.setExtraEntities([]);

      return;
    }

    const [x, y, z] = points.projectile;
    const dt = TICK_MS / 1000;

    projectileEntity = {
      ...template,
      bodySequence: null,
      curr: { pitch: 0, position: [x, y, z], yaw: 0 },
      defId: state.weapon,
      health: 0,
      id: PROJECTILE_ID,
      imageState: null,
      kind: 'projectile',
      life: 'alive',
      maxHealth: 0,
      mountedWeapon: null,
      name: '',
      opacity: 1,
      prev: {
        pitch: 0,
        position: [
          x - points.flight[0] * SPEED * dt,
          y - points.flight[1] * SPEED * dt,
          z - points.flight[2] * SPEED * dt
        ],
        yaw: 0
      },
      team: null
    };
    seams.setExtraEntities([projectileEntity]);
    drawn = { ...base, entities: [...base.entities, projectileEntity] };
  };

  /** The explosion event of the current weapon at the layout's point. */
  const rebuildExplosion = () => {
    explosionEvent = [
      {
        confirmed: true,
        event: {
          kind: 'explosion',
          normal: [0, 0, 1],
          position: [
            points.explosion[0],
            points.explosion[1],
            points.explosion[2]
          ],
          weaponId: state.weapon
        },
        id: 0,
        tick: 0
      }
    ] as unknown as RenderSnapshot['events'];
  };

  /** Starts one explosion now. */
  const explode = () => {
    if (drawn !== undefined) seams.onTick(drawn, explosionEvent);
  };

  /** Replays the explosion from its start and steps the effects to the held phase, then holds the clock. */
  const hold = () => {
    seams.setHeld(false);
    held = false;
    explode();

    const target = state.explosionPhase * state.explosionPeriod * 1000;

    for (let ms = 0; ms < target; ms += TICK_MS) {
      if (drawn !== undefined && state.projectile)
        seams.onTick(drawn, NO_EVENTS);
      seams.advanceEffects(Math.min(TICK_MS, target - ms));
    }

    seams.setHeld(true);
    held = true;
  };

  rebuildProjectile();
  rebuildExplosion();

  return {
    /** The levers' values. */
    describe: (): Readonly<SinkFxState> & { readonly held: boolean } => ({
      ...state,
      held
    }),
    /** Runs on the render clock: the projectile's ticks every 32 ms and the explosion loop, unless held. */
    frame: (deltaS: number) => {
      if (held) return;

      tickClock += deltaS * 1000;
      while (tickClock >= TICK_MS) {
        tickClock -= TICK_MS;
        if (state.projectile && drawn !== undefined)
          seams.onTick(drawn, NO_EVENTS);
      }

      if (!state.explosion) return;

      loopClock += deltaS;
      if (loopClock >= state.explosionPeriod) {
        loopClock = 0;
        explode();
      }
    },
    /** Sets one lever's value; returns why it was refused, or null. */
    set: <K extends keyof SinkFxState>(key: K, value: SinkFxState[K]) => {
      state[key] = value;

      if (key === 'weapon' || key === 'projectile') rebuildProjectile();
      if (key === 'weapon') rebuildExplosion();
      if (
        key === 'explosionPhase' ||
        (state.explosionPhase >= 0 && key === 'weapon')
      ) {
        if (state.explosionPhase >= 0) {
          hold();
        } else {
          held = false;
          seams.setHeld(false);
          loopClock = Number.POSITIVE_INFINITY;
        }
      }

      return null;
    }
  };
};

/** The sink's static effects: the value of {@link createSinkFx}. */
export type SinkFx = ReturnType<typeof createSinkFx>;
