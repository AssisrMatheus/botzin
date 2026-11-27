// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/touch.md#art-and-motion
import { TOUCH_ICONS, TouchIcon, type TouchIconName } from '@botzin/ui/touch';

import preview from '#storybook/preview';

/** One icon's cell. */
const CELL = {
  color: 'var(--game-touch-ink)',
  display: 'inline-block',
  height: '96px',
  margin: '8px',
  width: '96px'
} as const;

const meta = preview.meta({
  args: { name: 'fire' as TouchIconName },
  argTypes: {
    name: { control: 'select', options: Object.keys(TOUCH_ICONS) }
  },
  component: TouchIcon,
  /** Draws one icon in the ink colour. */
  render: (args) => (
    <span style={CELL}>
      <TouchIcon {...args} />
    </span>
  ),
  title: 'Touch/TouchIcon'
});

/** FIRE's bullseye ring (Kenney lineLight46). */
export const Fire = meta.story({});

/** The stick's plain ring (lineLight09). */
export const StickBase = meta.story({ args: { name: 'stickBase' } });

/** The phone and the return arrow of the rotate hint. */
export const Rotate = meta.story({ args: { name: 'rotate' } });
