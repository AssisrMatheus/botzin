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
    flatHigh: {
      cite: "Owner 2026-12-04 (Bot01's idle foot knock with foot IK on): while the idle root plays, a planted sole pitched this far from the body's up in the clip, degrees, keeps its animated pitch on the ground instead of being laid flat. Bot01's root lifts the left heel off the planted toe up to 20 deg every 0.67 s; every other bot's idle stands its soles at their bind pitch, 0 deg (`player.glb` root clips, `work/idle-tap/`)",
      number: [8, 0, 90, 0.5]
    },
    flatLow: {
      cite: 'Owner 2026-12-04: while the idle root plays, a planted sole within this of the body’s up in the clip, degrees, is laid flat on the ground (T-535’s rule); between `flatLow` and `flatHigh` the two blend',
      number: [2, 0, 90, 0.5]
    },
    ikRange: {
      cite: 'T-535: the leg solve runs only for a bot within this of the eye, metres; past it the soles are a few pixels and only the body drop applies. At 40 m a 0.03 m step is under 1 px at 800x600 and 90 degrees horizontal (400 px per unit tangent: 0.03 / 40 * 400 = 0.3 px)',
      number: [40, 0, 400, 5]
    },
    maxDrop: {
      cite: 'T-534: most the body is lowered. The widest nearer-sole clearance measured is 0.189 m (deadcolony-steep-1, 30 deg, `work/t-531/port-findings.md`). T-535: `ik` drops to the lower foot, which needs 0.436 m on world_1-steep-2 (27 deg, the box resting on a steeper neighbouring cell: `work/t-531/after-ik/oracle.log` before this value, DROP line); past this the solve falls back to the nearer sole',
      number: [0.5, 0, 1, 0.01]
    },
    maxLift: {
      cite: 'T-534: most the body is raised, where a coarse terrain level of detail is drawn over the collision ground (up to +0.187 m measured with the eye 80 m away, cause 4)',
      number: [0.25, 0, 1, 0.01]
    },
    maxTilt: {
      cite: 'T-535: most a planted foot tilts to the ground normal, degrees (the ankle of a Bip01 rig; the steepest measured spot is 35 deg, `work/t-531/spots.json`)',
      number: [35, 0, 60, 1]
    },
    mode: {
      cite: 'T-534: `off` draws the body at the simulation position as the original does (`Player::setRenderPosition` `bin:0x4a5be0`); `drop` lowers or raises the whole body so the nearer sole rests on the drawn ground; `ik` (T-535, default) drops the body to the lower foot’s ground and bends each leg with a two-bone solve so both soles meet the drawn ground (`foot-ik.ts`)',
      options: ['off', 'drop', 'ik'],
      value: 'ik'
    },
    plantHigh: {
      cite: "T-535: a sole this high over the origin in the clip is swinging (IK weight 0), metres. The run clip on world_1-steep-2 puts the planted foot's lowest sole corner at -0.02 to 0.02 m and lifts the swinging one to 0.06-0.11 m (`work/t-531/after-ik/run-trace-plant-0.03-0.1.log`, RUN lines)",
      number: [0.04, 0.01, 0.5, 0.005]
    },
    plantLow: {
      cite: "T-535: a sole at or under this height over the origin in the clip is planted (IK weight 1), metres. The idle root stands the soles 0.002-0.003 m over the origin (`work/t-531/port-findings.md` cause 3); the run clip's planted foot is under 0.02 m (`work/t-531/after-ik/run-trace-plant-0.03-0.1.log`)",
      number: [0.01, 0, 0.3, 0.005]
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

/** The `groundDrop.mode` values. */
export type GroundDropMode = GroundDropLeverParams['mode'];

/**
 * T-537: the player's Foot IK setting and the lever's explicit mode. The setting is in every build; the lever only in
 * development and debug builds, where a mode set through it wins until the page reloads.
 */
const modeSource: { footIk: boolean; lever: GroundDropMode | undefined } = {
  footIk: true,
  lever: undefined
};

/** Writes the mode the driver reads: the explicit lever mode, else `ik` with Foot IK on and `drop` with it off. */
const resolveMode = () => {
  groundDropParams.mode =
    modeSource.lever ?? (modeSource.footIk ? 'ik' : 'drop');
};

/** T-537: applies the player's Foot IK setting (Options), at once, mid-match too. */
// spec: docs/specs/game/engine/animation.md#foot-ik-setting
export const setFootIkSetting = (on: boolean) => {
  modeSource.footIk = on;
  resolveMode();
};

/** Drops the lever's explicit mode and the setting, as a page reload does (tests share this module's state). */
export const resetGroundDropMode = () => {
  modeSource.footIk = true;
  modeSource.lever = undefined;
  resolveMode();
};

/** T-537: the lever binding of `groundDrop.mode` (debug builds): reads the mode in use, and a write overrides the setting. */
// spec: docs/specs/game/engine/animation.md#foot-ik-setting
export const groundDropModeCell = {
  /** The mode the driver reads. */
  read: () => groundDropParams.mode,
  /** Sets the mode explicitly; the setting no longer changes it. */
  write: (mode: GroundDropMode) => {
    modeSource.lever = mode;
    resolveMode();
  }
};
