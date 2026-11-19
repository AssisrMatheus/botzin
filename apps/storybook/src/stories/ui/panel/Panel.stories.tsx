// spec: docs/specs/ui/storybook.md#story-files
import { Panel } from '@botzin/ui/panel';
import { Text } from '@botzin/ui/text';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: { class: 'w-60 h-30 p-4', tone: 'steel' },
  argTypes: {
    tone: { control: 'inline-radio', options: ['steel', 'scrim', 'backdrop'] }
  },
  component: Panel,
  /** Draws the panel with a label inside it. */
  render: (args) => (
    <Panel {...args}>
      <Text role="hud-label">Panel</Text>
    </Panel>
  ),
  title: 'Blocks/Panel'
});

/** The menus' brushed-steel panel with its round corners: the default surface that holds other parts. */
export const Steel = meta.story({ args: { tone: 'steel' } });

/** The see-through panel behind the leaderboard and the chat. */
export const Scrim = meta.story({ args: { tone: 'scrim' } });

/** The menus' page colour, behind every other surface. */
export const Backdrop = meta.story({ args: { tone: 'backdrop' } });
