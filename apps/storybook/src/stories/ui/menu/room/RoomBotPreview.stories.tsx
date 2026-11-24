// spec: docs/specs/ui/storybook.md#story-files
import { RoomBotPreview, type RoomBotPreviewProps } from '@botzin/ui/menu/room';

import preview from '#storybook/preview';

/** Placeholder portrait SVG for stories (never original art). */
const PORTRAIT =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 112"><rect width="112" height="112" fill="#111827"/><circle cx="56" cy="56" r="36" fill="#4f8cc9"/></svg>'
  );

const meta = preview.meta({
  args: {
    alt: 'G1 BABYBOY',
    ready: false,
    src: PORTRAIT
  },
  component: RoomBotPreview,
  /** Renders the bot preview frame inside an authored `GuiObjectView` box. */
  render: (args: RoomBotPreviewProps) => (
    <div class="h-140 w-140">
      <RoomBotPreview {...args} />
    </div>
  ),
  title: 'Blocks/RoomBotPreview'
});

/** Portrait fallback visible while the interactive 3D orbit canvas loads. */
export const LoadingPortrait = meta.story({});
