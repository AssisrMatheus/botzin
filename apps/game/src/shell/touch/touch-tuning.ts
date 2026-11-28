// spec: docs/specs/ui/touch.md#levers
// One mount's touch tuning: what the touch layer reads and the `touch` levers (`touch-levers.ts`) write. `Game.tsx`
// holds an empty slot and imports this module's types only; the lazy layer or the debug lever binding fills it, so the
// desktop page loads none of the touch code, and the layer's chunk carries no lever schema.
import { DEFAULT_RECOGNIZER, type RecognizerConfig } from './pointers.ts';
import { TOUCH_SIZES } from './touch-layout.ts';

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
  /** `touch.stick`: whether the floating move stick appears on the own turn (off: the left side always looks). */
  stick: boolean;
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
  recognizer: { ...DEFAULT_RECOGNIZER },
  stick: true
});

/** One mount's tuning, made by whichever of the touch layer and the touch levers loads first. */
export type TouchTuningSlot = { current: TouchTuning | undefined };

/**
 * The slot's tuning, made at the source defaults on first use.
 * @param slot the mount's slot
 * @returns the tuning both the layer and the levers read and write
 */
export const tuningOf = (slot: TouchTuningSlot): TouchTuning =>
  (slot.current ??= createTouchTuning());
