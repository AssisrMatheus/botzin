// The validation scenes' own lever group (T-452), `sink`: the camera pose, and two triggers that start what the match
// would start (an explosion of the cannon's projectile, a lightning strike). A trigger is a flag that reads `false`:
// writing `true` fires once. Scene-only, so the group carries the scene's name (scene-levers.md, "Rules"). Pure data
// and calls on the injected binder: no registry module is imported (INV-LEVERS-002).
// spec: docs/specs/game/scenes/validation.md#render-levers
import { defineLevers } from '@botzin/levers/schema';

import type { EngineLevers } from '../../../engine/engine.ts';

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
    pose: {
      cite: "dev only: the camera's named pose (`scenes/match/validation/poses.ts`), or `match` for the match's own camera (T-452)",
      options: [...SINK_POSES, 'match'],
      value: SINK_POSES[0]
    },
    strike: {
      cite: "dev only: writing true starts one lightning strike at the layout's point, the map's `Lightning` (the stock one on a map without; T-203 `strikeAt`, T-452)",
      flag: false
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
    pose: {
      /** The active pose. */
      read: () => targets.describe().pose,
      /** Moves the camera to the pose. */
      write: (value) => {
        must(targets.setPose(value));
      }
    },
    strike: {
      /** A trigger reads false. */
      read: () => false,
      /** Fires one strike on `true`. */
      write: (value) => {
        if (value) must(targets.strike());
      }
    }
  });
