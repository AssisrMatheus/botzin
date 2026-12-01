// T-534: the ground drop's tunable values as one lever group (INV-LEVERS-001). Presentation only: they shape where the
// bot's body is drawn, never what the simulation reads. Bound in debug builds only (`scenes/match/match-params.ts`); a
// production build keeps the plain object with these defaults (INV-LEVERS-002). Pure data: `@botzin/levers/schema` is
// allowed in production.
import { defineLevers } from '@botzin/levers/schema';

/** The `groundDrop` group: whether and how far the drawn body is moved onto the drawn ground (`ground-drop.ts`). */
export const groundDropLevers = defineLevers(
  'groundDrop',
  {
    clearance: {
      cite: 'Not in the original (T-534, owner 2026-12-01): the nearest sole sample keeps this over the drawn ground. 0.01 is the simulation rest offset on flat ground (`FACE_DISTANCE`, `packages/sim/src/player_move.rs:18`), so a bot on flat ground is drawn where it was',
      number: [0.01, -0.05, 0.1, 0.005]
    },
    contact: {
      cite: 'T-534: grounded while the collision ground under a sample is within this of the origin. Over the 0.01 rest offset with room for a box resting on a ridge between its samples (`work/t-531/port-findings.md` cause 2, model misses up to 0.098 m). HYPOTHESIS: the snapshot carries no contact flag',
      number: [0.12, 0.02, 0.5, 0.01]
    },
    easeMs: {
      cite: 'T-534: time constant of the ease in on landing and out on leaving the ground, by frame time (INV-PLATFORM-007). 0 snaps',
      number: [80, 0, 500, 5]
    },
    maxDrop: {
      cite: 'T-534: most the body is lowered. The widest sole clearance measured is 0.189 m (deadcolony-steep-1, 30 deg, `work/t-531/port-findings.md`); a 35 deg slope gives about 0.25 m',
      number: [0.35, 0, 1, 0.01]
    },
    maxLift: {
      cite: 'T-534: most the body is raised, where a coarse terrain level of detail is drawn over the collision ground (up to +0.187 m measured with the eye 80 m away, cause 4)',
      number: [0.25, 0, 1, 0.01]
    },
    mode: {
      cite: 'T-534: `off` draws the body at the simulation position as the original does (`Player::setRenderPosition` `bin:0x4a5be0`); `drop` lowers or raises the whole body so the nearer sole rests on the drawn ground. `ik` (planted legs) is T-535',
      options: ['off', 'drop'],
      value: 'drop'
    },
    rate: {
      cite: 'T-534: fastest the target moves, metres per second, so a sample stepping onto a ledge or a level-of-detail pop under the bot slides the body in a few frames instead of snapping',
      number: [4, 0.25, 20, 0.25]
    }
  },
  {
    scope: 'presentation',
    source: 'apps/game/src/render-kit/animation/ground-drop-params.ts'
  }
);

/** The live values the ground drop reads each frame; the lever group writes into it (debug builds). */
export type GroundDropLeverParams = {
  -readonly [
    K in keyof typeof groundDropLevers.defaults
  ]: (typeof groundDropLevers.defaults)[K];
};

/** The values the match driver reads. */
export const groundDropParams: GroundDropLeverParams = {
  ...groundDropLevers.defaults
};
