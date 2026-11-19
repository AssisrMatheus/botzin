// spec: docs/specs/ui/storybook.md#story-files
import { ScaleControlExample } from '@botzin/ui/example';
import { fn } from 'storybook/test';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    defaultValue: 1,
    duration: 0,
    max: 2,
    min: 0.5,
    onValueChange: fn(),
    step: 0.25
  },
  argTypes: {
    duration: { control: { max: 1000, min: 0, step: 50, type: 'range' } }
  },
  component: ScaleControlExample,
  /** Draws the example. */
  render: (args) => <ScaleControlExample {...args} />,
  title: 'Examples/ScaleControlExample'
});

/**
 * The stack end to end: a steel panel, a display holding a striped gauge, a divider and two buttons that step the
 * value. Its strings are messages, so the Locale toolbar switches them; its value is uncontrolled.
 */
export const Default = meta.story({});

/** The gauge tweens between the old and new value (never past them) when `duration` is above 0. */
export const Tweened = meta.story({ args: { duration: 300 } });

/** At the lower bound the smaller button is inactive. */
export const AtMinimum = meta.story({ args: { defaultValue: 0.5 } });
