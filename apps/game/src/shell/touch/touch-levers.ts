// spec: docs/specs/ui/touch.md#levers
// The `touch` lever group (INV-LEVERS-001, INV-LEVERS-002, design section 8): the gesture thresholds, the stick's radius
// and dead zone, the look gain, the buttons' opacities and FIRE's size, and `force`, which turns the touch layer on or
// off on any device. The schema is data; the binding takes the page's lever binder, which only a debug session has
// (`Game.tsx` binds it behind the same gate as every lever group). Every lever writes the mount's tuning object, which
// the recogniser and the layer read on their next event, so a sweep needs no reload.
import { defineLevers } from '@botzin/levers/schema';

import type { EngineLevers } from '../../engine/engine.ts';

import { DEFAULT_RECOGNIZER, type RecognizerConfig } from './pointers.ts';
import { TOUCH_SIZES } from './touch-layout.ts';

/** The group: `[default, min, max, step]` per number. */
export const touchLevers = defineLevers(
  'touch',
  {
    activeOpacity: [0.9, 0.6, 1, 0.05],
    deadZone: [DEFAULT_RECOGNIZER.deadZone, 0, 0.4, 0.01],
    doubleTapMs: [DEFAULT_RECOGNIZER.doubleTapMs, 200, 400, 10],
    fireSize: [TOUCH_SIZES.fire, 56, 88, 4],
    force: { options: ['device', 'on', 'off'], value: 'device' },
    idleOpacity: [0.35, 0.1, 0.6, 0.05],
    lookGain: [DEFAULT_RECOGNIZER.lookGain, 0.2, 1.5, 0.05],
    pinchStep: [DEFAULT_RECOGNIZER.pinchStep, 1.1, 1.6, 0.05],
    stickRadius: [DEFAULT_RECOGNIZER.stickRadius, 36, 80, 2]
  },
  { source: 'apps/game/src/shell/touch/touch-levers.ts' }
);

/** What the touch layer of one mount reads, and the levers write. */
export type TouchTuning = {
  /** The buttons' pressed opacity (`--game-touch-opacity-active`). */
  activeOpacity: number;
  /** FIRE's drawn size in px (its hit square keeps 16 px more). */
  fireSize: number;
  /** `touch.force`: the device decides, or the layer is forced on or off. */
  force: 'device' | 'off' | 'on';
  /** The buttons' resting opacity (`--game-touch-opacity-idle`). */
  idleOpacity: number;
  /** Called after a lever wrote a value; the layer sets it while mounted. */
  onChange: (() => void) | undefined;
  /** The recogniser's thresholds, read on every event. */
  readonly recognizer: RecognizerConfig;
};

/**
 * Creates one mount's tuning at the source defaults.
 * @returns the tuning
 */
export const createTouchTuning = (): TouchTuning => ({
  activeOpacity: 0.9,
  fireSize: TOUCH_SIZES.fire,
  force: 'device',
  idleOpacity: 0.35,
  onChange: undefined,
  recognizer: { ...DEFAULT_RECOGNIZER }
});

/**
 * A lever binding over one field of an object.
 * @param read reads the value
 * @param write writes the value
 * @param changed called after a write
 * @returns the binding
 */
const field = <T>(
  read: () => T,
  write: (value: T) => void,
  changed: () => void
) => ({
  read,
  /**
   * Writes and tells the layer.
   * @param value the new value
   */
  write: (value: T) => {
    write(value);
    changed();
  }
});

/**
 * Binds the group to a mount's tuning.
 * @param bind the page's lever binder
 * @param tuning the mount's tuning
 * @param force applies `touch.force` (`createTouchOnly`'s `setOverride`)
 * @returns the function that unbinds it
 */
export const bindTouchLevers = (
  bind: EngineLevers['bind'],
  tuning: TouchTuning,
  force: (override: boolean | undefined) => void
) => {
  const config = tuning.recognizer;
  /** Tells the mounted layer a value changed. */
  const changed = () => tuning.onChange?.();
  return bind(touchLevers, {
    activeOpacity: field(
      () => tuning.activeOpacity,
      (value) => {
        tuning.activeOpacity = value;
      },
      changed
    ),
    deadZone: field(
      () => config.deadZone,
      (value) => {
        config.deadZone = value;
      },
      changed
    ),
    doubleTapMs: field(
      () => config.doubleTapMs,
      (value) => {
        config.doubleTapMs = value;
      },
      changed
    ),
    fireSize: field(
      () => tuning.fireSize,
      (value) => {
        tuning.fireSize = value;
      },
      changed
    ),
    force: field<string>(
      () => tuning.force,
      (value) => {
        tuning.force = value === 'on' || value === 'off' ? value : 'device';
        force(tuning.force === 'device' ? undefined : tuning.force === 'on');
      },
      changed
    ),
    idleOpacity: field(
      () => tuning.idleOpacity,
      (value) => {
        tuning.idleOpacity = value;
      },
      changed
    ),
    lookGain: field(
      () => config.lookGain,
      (value) => {
        config.lookGain = value;
      },
      changed
    ),
    pinchStep: field(
      () => config.pinchStep,
      (value) => {
        config.pinchStep = value;
      },
      changed
    ),
    stickRadius: field(
      () => config.stickRadius,
      (value) => {
        config.stickRadius = value;
      },
      changed
    )
  });
};
