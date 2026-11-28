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
  /** Renders the share icon button inside a positioned header frame. */
  render: (args: RoomShareButtonProps) => (
    <div class="relative h-200 w-320">
      <RoomShareButton {...args} />
    </div>
  ),
  title: 'Blocks/RoomShareButton'
});

/** Share icon button at the right end of the room name. */
export const Default = meta.story({});

/** Share icon button while a request runs. */
export const Disabled = meta.story({ args: { disabled: true } });
