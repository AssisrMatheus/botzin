// The kitchen sink's still simulation (T-452): the match's own tick driver, created over a real session so the world
// and the bots are placed by the simulation's tick-0 state, but never stepped. `advanceBlock` hands back the tick-0
// snapshot every frame, so no tick runs, no turn starts and nothing the simulation owns changes; the frame still steps
// the animation, the effects, the emitters and the camera on the frame clock. The drawn wind can be overridden (the
// `weather` levers): the override is a copy of the snapshot with another HUD wind, made once per change; the session
// never sees it. Pure over the driver it wraps: Bun tests run it with a fake.
// spec: docs/specs/game/scenes/validation.md#the-kitchen-sink-scene
import type { RenderSnapshot } from '@botzin/snapshot/types';

import type { createTickDriver } from '../sim/tick-driver.ts';

/** The still driver's handle on the snapshot it draws. */
export type StillSnapshot = Readonly<{
  /** The tick-0 snapshot, once the driver exists; `undefined` before, or the failure that stopped it. */
  base: () => Error | RenderSnapshot | undefined;
  /**
   * Draws these entities on top of tick 0's (the sink's held projectile, T-463); `[]` restores it. Made once per change,
   * like the wind override.
   */
  setExtraEntities: (
    entities: readonly RenderSnapshot['entities'][number][]
  ) => void;
  /** Draws `direction` (a unit vector, Torque axes) at `speed` instead of the snapshot's wind; `undefined` restores it. */
  setWind: (
    direction: readonly [number, number, number] | undefined,
    speed: number
  ) => void;
}>;

/** The tick driver's factory, as the sim loop takes it. */
type CreateDriver = typeof createTickDriver;

/**
 * Wraps the driver factory: the driver it makes reads the tick-0 snapshot once and returns it from every `advanceBlock`
 * and `latest`, without stepping the session. Returns the factory and the handle on the drawn snapshot.
 */
// spec: docs/specs/game/scenes/validation.md#the-kitchen-sink-scene
export const stillDriverOf = (
  create: CreateDriver
): { readonly create: CreateDriver; readonly snapshot: StillSnapshot } => {
  let base: Error | RenderSnapshot | undefined;
  let drawn: Error | RenderSnapshot | undefined;
  let extra: readonly RenderSnapshot['entities'][number][] = [];
  let wind:
    | undefined
    | {
        readonly direction: readonly [number, number, number];
        readonly speed: number;
      };

  /** The drawn snapshot: tick 0 with the wind override and the extra entities. */
  const redraw = () => {
    if (base === undefined || base instanceof Error) return;

    const withWind =
      wind === undefined
        ? base
        : {
            ...base,
            hud: {
              ...base.hud,
              windDirection: [
                wind.direction[0],
                wind.direction[1],
                wind.direction[2]
              ] as [number, number, number],
              windSpeed: wind.speed
            }
          };

    drawn =
      extra.length === 0
        ? withWind
        : { ...withWind, entities: [...withWind.entities, ...extra] };
  };

  /** Makes the still driver over a real one. */
  const make: CreateDriver = (options) => {
    const driver = create(options);

    base = driver.latest();
    drawn = base;

    /** The snapshot to draw: the tick-0 one, or its copy with the overridden wind. */
    const current = () => drawn ?? driver.latest();

    return {
      ...driver,
      /** Feeds nothing to the session: the frame's time passes, no tick runs. */
      advance: () => current(),
      /** Feeds nothing to the session: the frame's time passes, no tick runs. */
      advanceBlock: () => current(),
      latest: current
    };
  };

  return {
    create: make,
    snapshot: {
      /** The tick-0 snapshot. */
      base: () => base,
      /** Draws the extra entities on top of tick 0's. */
      setExtraEntities: (entities) => {
        extra = entities;
        redraw();
      },
      /** Draws another wind, or restores the snapshot. */
      setWind: (direction, speed) => {
        wind = direction === undefined ? undefined : { direction, speed };
        redraw();
      }
    }
  };
};
