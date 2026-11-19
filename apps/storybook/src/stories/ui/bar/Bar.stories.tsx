// spec: docs/specs/ui/storybook.md#story-files
import { Bar } from '@botzin/ui/bar';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: { class: 'h-40 w-160', level: 'top' },
  argTypes: {
    level: { control: 'inline-radio', options: ['top', 'bottom'] }
  },
  component: Bar,
  /** Draws the bar section. */
  render: (args) => <Bar {...args} />,
  title: 'Blocks/Bar'
});

/** A section of the 40-unit top bar: brushed steel lit at its left edge, darker to its right. */
export const Top = meta.story({ args: { level: 'top' } });

/** A section of the darker 72-unit bottom bar, under the power bar and the inventory. */
export const Bottom = meta.story({
  args: { class: 'h-72 w-160', level: 'bottom' }
});
