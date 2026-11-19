// spec: docs/specs/ui/storybook.md#story-files
import { Frame } from '@botzin/ui/frame';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: { chamfer: true, class: 'h-60 w-120', foot: true },
  argTypes: {
    chamfer: { control: 'boolean' },
    foot: { control: 'boolean' }
  },
  component: Frame,
  /** Draws the frame. */
  render: (args) => <Frame {...args} />,
  title: 'Blocks/Frame'
});

/** The player list's hairline frame: the dark foot along the bottom and the bottom-right corner cut at 45 degrees. */
export const Default = meta.story({});

/** Without the chamfer, for a frame whose corner meets another part. */
export const NoChamfer = meta.story({ args: { chamfer: false } });

/** Without the foot, for a frame that does not stand on the bar. */
export const NoFoot = meta.story({ args: { foot: false } });

/** The hairline alone. */
export const Plain = meta.story({ args: { chamfer: false, foot: false } });
