// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/touch.md#art-and-motion
import { TouchButton } from '@botzin/ui/touch';

import preview from '#storybook/preview';

/** Room for the button. */
const STAGE = {
  height: '120px',
  position: 'relative',
  width: '120px'
} as const;

const meta = preview.meta({
  args: { kind: 'fire' as const, shown: true },
  argTypes: {
    kind: { control: 'inline-radio', options: ['cancel', 'fire', 'menu'] },
    shown: { control: 'boolean' }
  },
  component: TouchButton,
  /** Draws the button in the middle of a small stage. */
  render: (args) => (
    <div style={STAGE}>
      <TouchButton {...args} style={{ left: '24px', top: '24px' }} />
    </div>
  ),
  title: 'Touch/TouchButton'
});

/** FIRE at rest: the bullseye ring at idle opacity, shown on this client's own active turn. */
export const Fire = meta.story({});

/** CANCEL: the ring with a cross, shown on the left while FIRE is held; a press drops the charge. */
export const Cancel = meta.story({ args: { kind: 'cancel' } });

/** MENU: the three-bar square, always shown in a match. */
export const Menu = meta.story({ args: { kind: 'menu' } });
