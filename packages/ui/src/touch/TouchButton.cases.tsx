// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `TouchButton` (`TouchButton.test.tsx`).
import { TouchButton } from './TouchButton.tsx';

export default {
  /** CANCEL, shown while FIRE is held. */
  cancel: () => <TouchButton kind="cancel" />,
  /** FIRE, shown. */
  fire: () => <TouchButton kind="fire" />,
  /** FIRE out of turn: hidden. */
  hidden: () => <TouchButton kind="fire" shown={false} />,
  /** MENU with a label override and every variant set. */
  menu: () => (
    <TouchButton kind="menu" label="Menu" preset="classic" theme="original" />
  )
};
