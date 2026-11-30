// spec: docs/specs/ui/storybook.md#story-files
import { RoomAddCpu, type RoomAddCpuProps } from '@botzin/ui/menu/room';

import preview from '#storybook/preview';

/** Encodes a deterministic SVG placeholder for stories (never original art). */
const svgData = (markup: string) =>
  `data:image/svg+xml,${encodeURIComponent(markup)}`;

const CARD_ART = svgData(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 163 42"><rect width="163" height="42" fill="#c94f4f"/></svg>'
);

/** Ignores the chosen difficulty. */
const noop = () => undefined;

const meta = preview.meta({
  args: {
    cardArtSrc: CARD_ART,
    label: 'Add CPU',
    onSelect: noop,
    options: [
      { label: 'Novice', value: 'novice' },
      { label: 'Advanced', value: 'advanced' },
      { label: 'Pro', value: 'pro' }
    ]
  },
  component: RoomAddCpu,
  /** Renders the Add CPU card the size of one player card. */
  render: (args: RoomAddCpuProps) => (
    <div class="h-42 w-163">
      <RoomAddCpu {...args} />
    </div>
  ),
  title: 'Blocks/RoomAddCpu'
});

/** The empty-slot card the host sees under a team's players; a click turns it into the difficulty rows. */
export const Default = meta.story({});

/** The same card after the click: Novice, Advanced and Pro as three rows inside its rectangle. */
export const Open = meta.story({ args: { defaultOpen: true } });
