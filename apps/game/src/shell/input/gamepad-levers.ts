// spec: docs/specs/ui/gamepad.md#levers
// The `gamepad` lever group (INV-LEVERS-001, INV-LEVERS-002, design section 6): the dead zones, the aim speed, curve
// and boost, the trigger and stick-direction hysteresis, the repeat timings, the menu scroll speed and the rumble. Every
// lever writes the page's pad tuning, which the reader, the match mapping and the menu navigation read on their next
// poll, so a sweep needs no reload. `Game.tsx` binds it behind the same gate as every lever group.
import { defineLevers } from '@botzin/levers/schema';

import type { EngineLevers } from '../../engine/engine.ts';

import { DEFAULT_PAD_TUNING, type PadTuning } from './pad-state.ts';

const d = DEFAULT_PAD_TUNING;

/** The group: `[default, min, max, step]` per number. */
export const gamepadLevers = defineLevers(
  'gamepad',
  {
    aimBoost: [d.aimBoost, 1, 3, 0.1],
    aimBoostDelayMs: [d.aimBoostDelayMs, 0, 1000, 50],
    aimBoostRampMs: [d.aimBoostRampMs, 0, 1500, 50],
    aimCurve: [d.aimCurve, 1, 3, 0.1],
    aimDeadZone: [d.aimDeadZone, 0, 0.4, 0.01],
    aimPitchRatio: [d.aimPitchRatio, 0.3, 1, 0.05],
    aimSpeed: [d.aimSpeed, 120, 900, 20],
    fineAimDelayMs: [d.fineAimDelayMs, 200, 800, 10],
    fineAimMs: [d.fineAimMs, 20, 200, 10],
    moveDeadZone: [d.moveDeadZone, 0, 0.4, 0.01],
    navEnter: [d.navEnter, 0.3, 0.9, 0.05],
    navExit: [d.navExit, 0.1, 0.8, 0.05],
    repeatDelayMs: [d.repeatDelayMs, 200, 800, 10],
    repeatMs: [d.repeatMs, 50, 300, 10],
    rumble: d.rumble,
    rumbleMs: [d.rumbleMs, 20, 200, 10],
    scrollSpeed: [d.scrollSpeed, 200, 1500, 50],
    triggerPress: [d.triggerPress, 0.1, 0.9, 0.05],
    triggerRelease: [d.triggerRelease, 0.05, 0.8, 0.05]
  },
  { source: 'apps/game/src/shell/input/gamepad-levers.ts' }
);

/** The tuning keys the group writes. */
type Key = keyof typeof gamepadLevers.defaults;

/**
 * Binds the group to the page's tuning.
 * @param bind the page's lever binder
 * @param tuning the page's pad tuning
 * @returns the function that unbinds it
 */
export const bindGamepadLevers = (
  bind: EngineLevers['bind'],
  tuning: PadTuning
) => {
  /**
   * A lever binding over one tuning field.
   * @param key the field
   * @returns the binding
   */
  const field = <K extends Key>(key: K) => ({
    /** Reads the field. */
    read: () => tuning[key],
    /**
     * Writes the field.
     * @param value the new value
     */
    write: (value: PadTuning[K]) => {
      tuning[key] = value;
    }
  });
  return bind(gamepadLevers, {
    aimBoost: field('aimBoost'),
    aimBoostDelayMs: field('aimBoostDelayMs'),
    aimBoostRampMs: field('aimBoostRampMs'),
    aimCurve: field('aimCurve'),
    aimDeadZone: field('aimDeadZone'),
    aimPitchRatio: field('aimPitchRatio'),
    aimSpeed: field('aimSpeed'),
    fineAimDelayMs: field('fineAimDelayMs'),
    fineAimMs: field('fineAimMs'),
    moveDeadZone: field('moveDeadZone'),
    navEnter: field('navEnter'),
    navExit: field('navExit'),
    repeatDelayMs: field('repeatDelayMs'),
    repeatMs: field('repeatMs'),
    rumble: field('rumble'),
    rumbleMs: field('rumbleMs'),
    scrollSpeed: field('scrollSpeed'),
    triggerPress: field('triggerPress'),
    triggerRelease: field('triggerRelease')
  });
};
