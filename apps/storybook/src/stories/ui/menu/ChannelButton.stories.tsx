import { ChannelButton, type ChannelButtonProps } from '@botzin/ui/menu';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';

const meta = preview.meta({
  args: { label: 'Novice', level: 'Level' } as const,
  component: ChannelButton,
  /** The original channel reserves a fixed slot for the portrait. */
  render: (args: ChannelButtonProps) => (
    <div class="h-422 w-191">
      <ChannelButton {...args} />
    </div>
  ),
  title: 'Blocks/ChannelButton'
});
/** Default presentation. */
export const Default = meta.story({});
/** An alternative state of the same control. */
export const Disabled = meta.story({ args: { disabled: true } });
