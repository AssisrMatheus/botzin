// spec: docs/specs/ui/storybook.md#story-files
import { Text } from '@botzin/ui/text';
import { Trough } from '@botzin/ui/trough';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: { class: 'flex h-16 w-240 items-center px-2' },
  component: Trough,
  /** Draws the trough with a line of chat in it. */
  render: (args) => (
    <Trough {...args}>
      <Text role="chat" tone="chat">
        hello
      </Text>
    </Trough>
  ),
  title: 'Blocks/Trough'
});

/** The chat input's grey strip, recessed by a shadow on its left and bottom only. */
export const Default = meta.story({});
