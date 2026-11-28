// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `TouchIcon` (`TouchIcon.test.tsx`): one per icon.
import { TouchIcon } from './TouchIcon.tsx';

export default {
  /** CANCEL: the ring with a cross. */
  cancel: () => (
    <TouchIcon class="size-(--game-touch-cancel-size)" name="cancel" />
  ),
  /** The FIRE ring with a bullseye. */
  fire: () => <TouchIcon class="size-(--game-touch-fire-size)" name="fire" />,
  /** The MENU square with three bars. */
  menu: () => <TouchIcon class="size-(--game-touch-menu-size)" name="menu" />,
  /** The phone and the return arrow. */
  rotate: () => <TouchIcon name="rotate" />,
  /** The stick's plain ring. */
  stickBase: () => <TouchIcon name="stickBase" />,
  /** The stick's knob, a ring with four dots. */
  stickKnob: () => <TouchIcon name="stickKnob" />
};
