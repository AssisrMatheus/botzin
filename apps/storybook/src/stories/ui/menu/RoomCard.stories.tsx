import { RoomCard, type RoomCardProps } from '@botzin/ui/menu';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    bots: 1,
    count: 1,
    map: 'Brave River',
    name: 'Training room',
    turnSeconds: 15
  } as const,
  component: RoomCard,
  /** The original channel reserves a fixed slot for the portrait. */
  render: (args: RoomCardProps) => <RoomCard {...args} />,
  title: 'Blocks/RoomCard'
});
/** Default presentation. */
export const Default = meta.story({});
/** An alternative state of the same control. */
export const Sandbox = meta.story({
  args: { modeLabel: 'Sandbox mode', sandboxLabel: 'Sandbox', selected: true }
});
