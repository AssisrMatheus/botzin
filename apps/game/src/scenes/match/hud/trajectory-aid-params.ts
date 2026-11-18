// The trajectory aid's tunable values as one lever group (T-156, INV-LEVERS-001). Each default is the original's value
// with its evidence; the group is bound in debug builds only (`debug/levers.ts`), a production build keeps the plain
// object. Pure data: `@botzin/levers/schema` is allowed in production.
import { defineLevers } from '@botzin/levers/schema';

/** The aid's group: the dot size, its opacity, whether it draws, and a ceiling override for sweeps. */
export const trajectoryAidLevers = defineLevers(
  'trajectoryAid',
  {
    ceilingOverride: {
      cite: 'script:base/client/game.cs:74 "TrajectoryHud.maxpercent = %traj"; -1 keeps the room\'s ceiling, 0..1 replaces it (a sweep aid, not in the original)',
      number: [-1, -1, 1, 0.05]
    },
    halfSize: {
      cite: 'bin:0x4e7310 (half-extent argument 1.0, pushed at bin:0x4e8441): each dot is a quad of 2 x 2 world units',
      number: [1, 0.25, 4, 0.25]
    },
    opacity: {
      cite: 'bin:0x4e7310 (glColor4f(1, 1, 1, 1) at the start of the dot routine)',
      number: [1, 0, 1, 0.05]
    },
    show: {
      cite: 'script:base/client/default.bind.cs:344-360 (`T` cycles `$pref::TrajectoryMode`; this lever is the dev switch on top)',
      flag: true
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/scenes/match/hud/trajectory-aid-params.ts'
  }
);

/** The live values the aid reads each frame; the lever group writes into it (debug builds). */
export const trajectoryAidParams: {
  -readonly [
    K in keyof typeof trajectoryAidLevers.defaults
  ]: (typeof trajectoryAidLevers.defaults)[K];
} = { ...trajectoryAidLevers.defaults };
