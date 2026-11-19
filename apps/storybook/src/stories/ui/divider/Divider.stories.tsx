// spec: docs/specs/ui/storybook.md#story-files
import { Bar } from '@botzin/ui/bar';
import { Divider } from '@botzin/ui/divider';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: { orientation: 'vertical', tone: 'divider' },
  argTypes: {
    orientation: {
      control: 'inline-radio',
      options: ['horizontal', 'vertical']
    },
    tone: { control: 'inline-radio', options: ['divider', 'rule'] }
  },
  component: Divider,
  /** Draws the divider standing in a top bar section. */
  render: (args) => (
    <Bar class="flex h-40 w-120 items-stretch justify-center">
      <Divider {...args} />
    </Bar>
  ),
  title: 'Blocks/Divider'
});

/** The dark grey 1-unit line between the top bar's sections. */
export const Vertical = meta.story({});

/** The black line of the bottom bar. */
export const Rule = meta.story({ args: { tone: 'rule' } });

/** A horizontal line across a section. */
export const Horizontal = meta.story({
  args: { orientation: 'horizontal' },
  /** Draws the divider lying across a top bar section. */
  render: (args) => (
    <Bar class="flex h-40 w-120 flex-col justify-center">
      <Divider {...args} />
    </Bar>
  )
});
