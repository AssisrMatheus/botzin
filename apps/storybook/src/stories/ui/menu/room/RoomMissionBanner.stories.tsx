// spec: docs/specs/ui/storybook.md#story-files
import {
  RoomMissionBanner,
  type RoomMissionBannerProps
} from '@botzin/ui/menu/room';

import preview from '#storybook/preview';

/** Placeholder mission banner SVG for stories (never original art). */
const BANNER =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 232 38"><rect width="232" height="38" fill="#1e3a5f"/></svg>'
  );

const meta = preview.meta({
  args: {
    alt: 'Brave River',
    src: BANNER,
    title: 'Marksmanship is essential here'
  },
  component: RoomMissionBanner,
  /** Renders the mission banner inside its 232 x 38 lobby slot. */
  render: (args: RoomMissionBannerProps) => (
    <div class="h-38 w-232">
      <RoomMissionBanner {...args} />
    </div>
  ),
  title: 'Blocks/RoomMissionBanner'
});

/** Active mission banner shown in the room lobby header. */
export const Default = meta.story({});
