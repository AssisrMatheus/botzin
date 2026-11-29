// The rollback correction smoothing's tunable values as one lever group (T-516, INV-LEVERS-001). Presentation only:
// the values shape how a correction is drawn, never what the simulation reads. Bound in debug builds only
// (`match-params.ts`); a production build keeps the plain object. Pure data: `@botzin/levers/schema` is allowed in
// production.
import { defineLevers } from '@botzin/levers/schema';

/** The `netSmoothing` group: how long a correction takes to fade and the size past which it snaps. */
export const netSmoothingLevers = defineLevers(
  'netSmoothing',
  {
    snapDistance: {
      cite: 'Not in the original (Torque is client-server and corrects its control object over up to 3 ticks, stock `player.cc`): a correction larger than this many world units (a respawn or teleport a rollback moved) snaps; a bot walks under 4 units in the 8-tick rollback window',
      number: [5, 0, 50, 0.5]
    },
    tauMs: {
      cite: 'ADR 0006 "Render interpolation": the offset decays over about 100 ms. 0 snaps every correction (the drawing before T-516)',
      number: [100, 0, 500, 5]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/scenes/match/correction-params.ts'
  }
);

/** The live values the correction smoothing reads each frame; the lever group writes into it (debug builds). */
export type NetSmoothingParams = {
  -readonly [
    K in keyof typeof netSmoothingLevers.defaults
  ]: (typeof netSmoothingLevers.defaults)[K];
};

/** The values the match driver reads. */
export const netSmoothingParams: NetSmoothingParams = {
  ...netSmoothingLevers.defaults
};
