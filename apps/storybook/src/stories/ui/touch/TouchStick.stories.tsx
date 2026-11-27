// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/touch.md#art-and-motion
import { TouchStick } from '@botzin/ui/touch';

import preview from '#storybook/preview';

/** A corner of stage with the base's centre in its middle. */
const STAGE = {
  '--touch-stick-x': '100px',
  '--touch-stick-y': '100px',
  height: '200px',
  position: 'relative',
  width: '200px'
} as const;

const meta = preview.meta({
  args: { shown: true },
  argTypes: { shown: { control: 'boolean' } },
  component: TouchStick,
  /** Draws the stick around the stage's centre. */
  render: (args) => (
    <div style={STAGE}>
      <TouchStick {...args} />
    </div>
  ),
  title: 'Touch/TouchStick'
});

/** Held by a thumb: the ring and the centred knob (the container moves the knob with the thumb). */
export const Held = meta.story({});
