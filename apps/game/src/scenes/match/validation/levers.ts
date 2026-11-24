// The validation scenes' own lever group (T-452), `sink`: the camera pose, and two triggers that start what the match
// would start (an explosion of the cannon's projectile, a lightning strike). A trigger is a flag that reads `false`:
// writing `true` fires once. Scene-only, so the group carries the scene's name (scene-levers.md, "Rules"). Pure data
// and calls on the injected binder: no registry module is imported (INV-LEVERS-002).
// spec: docs/specs/game/scenes/validation.md#render-levers
import { defineLevers } from '@botzin/levers/schema';

import type { EngineLevers } from '../../../engine/engine.ts';
import type { SinkFxState } from './sink-fx.ts';

import { WEAPONS_WITH_PROJECTILES } from '../../../render-kit/stack/features/emissive/emissive-decisions.ts';
import { SINK_POSES } from './poses.ts';

/** The `sink` group. */
// spec: docs/specs/game/scenes/validation.md#render-levers
export const sinkLevers = defineLevers(
  'sink',
  {
    explode: {
      cite: "dev only: writing true starts one explosion of the cannon's projectile datablock at the layout's point, as a tick's `explosion` event would (T-452)",
      flag: false
    },
    explosion: {
      cite: 'dev only: the static explosion beside the held projectile replays on a loop (T-463, owner 2026-11-20; `sink-fx.ts`)',
      flag: true
    },
    explosionPeriod: {
      cite: 'dev only: seconds per loop of the static explosion (T-463)',
      number: [3, 0.5, 20, 0.5]
    },
    explosionPhase: {
      cite: 'dev only: -1 runs the loop; 0 to 1 holds the static explosion (and every effect) at that share of its period, for a capture (T-463)',
      number: [-1, -1, 1, 0.05]
    },
    pose: {
      cite: "dev only: the camera's named pose (`scenes/match/validation/poses.ts`), or `match` for the match's own camera (T-452)",
      options: [...SINK_POSES, 'match'],
      value: SINK_POSES[0]
    },
    projectile: {
      cite: 'dev only: a projectile held in space beside the bot, its shape, trail and light running as in flight (T-463, owner 2026-11-20; `sink-fx.ts`)',
      flag: true
    },
    strike: {
      cite: "dev only: writing true starts one lightning strike at the layout's point, the map's `Lightning` (the stock one on a map without; T-203 `strikeAt`, T-452)",
      flag: false
    },
    weapon: {
      cite: "dev only: the weapon whose projectile and explosion the static effects show (every weapon of the original's datablocks; the bot's mounted weapon by default, T-463)",
      options: [...WEAPONS_WITH_PROJECTILES],
      value: 'SingleCannon'
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/scenes/match/validation/levers.ts'
  }
);

/** What the group drives. */
export type SinkTargets = Readonly<{
  describe: () => { readonly pose: string };
  explode: () => null | string;
  /** The static effects (T-463): their levers' values and the write. */
  fx: Readonly<{
    describe: () => Readonly<SinkFxState>;
    set: <K extends keyof SinkFxState>(
      key: K,
      value: SinkFxState[K]
    ) => null | string;
  }>;
  setPose: (name: string) => null | string;
  strike: () => null | string;
}>;

/** Throws the refusal, so the registry rolls the write back. */
const must = (refusal: null | string) => {
  if (refusal !== null) throw new Error(refusal);
};

/** Binds the `sink` group over the scene's targets; returns the unbinder. */
// spec: docs/specs/game/scenes/validation.md#render-levers
export const bindSinkLevers = (binder: EngineLevers, targets: SinkTargets) =>
  binder.bind(sinkLevers, {
    explode: {
      /** A trigger reads false. */
      read: () => false,
      /** Fires one explosion on `true`. */
      write: (value) => {
        if (value) must(targets.explode());
      }
    },
    explosion: {
      /** On or off. */
      read: () => targets.fx.describe().explosion,
      /** Turns the loop on or off. */
      write: (value) => {
        must(targets.fx.set('explosion', value));
      }
    },
    explosionPeriod: {
      /** Seconds per loop. */
      read: () => targets.fx.describe().explosionPeriod,
      /** Sets the period. */
      write: (value) => {
        must(targets.fx.set('explosionPeriod', value));
      }
    },
    explosionPhase: {
      /** The held phase, or -1. */
      read: () => targets.fx.describe().explosionPhase,
      /** Holds at a phase, or runs (-1). */
      write: (value) => {
        must(targets.fx.set('explosionPhase', value));
      }
    },
    pose: {
      /** The active pose. */
      read: () => targets.describe().pose,
      /** Moves the camera to the pose. */
      write: (value) => {
        must(targets.setPose(value));
      }
    },
    projectile: {
      /** On or off. */
      read: () => targets.fx.describe().projectile,
      /** Shows or hides the held projectile. */
      write: (value) => {
        must(targets.fx.set('projectile', value));
      }
    },
    strike: {
      /** A trigger reads false. */
      read: () => false,
      /** Fires one strike on `true`. */
      write: (value) => {
        if (value) must(targets.strike());
      }
    },
    weapon: {
      /** The weapon shown. */
      read: () => targets.fx.describe().weapon,
      /** Picks the weapon. */
      write: (value) => {
        must(targets.fx.set('weapon', value));
      }
    }
  });
