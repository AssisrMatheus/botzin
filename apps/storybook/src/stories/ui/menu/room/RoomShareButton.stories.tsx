// spec: docs/specs/ui/storybook.md#story-files
import {
  RoomShareButton,
  type RoomShareButtonProps
} from '@botzin/ui/menu/room';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    label: 'Share',
    /** Ignores activation in the story. */
    onClick: () => undefined
  },
  component: RoomShareButton,
  /** Renders the share icon button beside a room name. */
  render: (args: RoomShareButtonProps) => (
    <div class="flex h-18 w-320 items-center gap-4">
      <span class="font-game-menu-value text-[14px]">Room name</span>
      <RoomShareButton {...args} />
    </div>
  ),
  title: 'Blocks/RoomShareButton'
});

/** Share icon button next to the room name. */
export const Default = meta.story({});

/** Share icon button while a request runs. */
export const Disabled = meta.story({ args: { disabled: true } });
