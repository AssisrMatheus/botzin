// spec: docs/specs/ui/storybook.md#story-files
import { RoomModeFlag, type RoomModeFlagProps } from '@botzin/ui/menu/room';

import preview from '#storybook/preview';

const meta = preview.meta({
  args: {
    label: 'Sandbox mode',
    mode: 'sandbox' as const
  },
  component: RoomModeFlag,
  /** Renders the room mode status badge inside a positioned header frame. */
  render: (args: RoomModeFlagProps) => (
    <div class="relative h-200 w-320">
      <RoomModeFlag {...args} />
    </div>
  ),
  title: 'Blocks/RoomModeFlag'
});

/** Sandbox mode badge shown in the classic room lobby header. */
export const Sandbox = meta.story({});
