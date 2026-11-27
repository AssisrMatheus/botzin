// spec: docs/specs/ui/storybook.md#story-files
import { ArrowButton } from '@botzin/ui/arrow-button';

import preview from '#storybook/preview';

import { Gallery, Row } from '../../support.tsx';

const meta = preview.meta({
  args: {
    'aria-label': 'Previous',
    direction: 'left' as const,
    disabled: false
  },
  argTypes: {
    direction: {
      control: 'inline-radio',
      options: ['left', 'right', 'up', 'down', 'close']
    },
    disabled: { control: 'boolean' }
  },
  component: ArrowButton,
  /** Draws the arrow button. */
  render: (args) => <ArrowButton {...args} />,
  title: 'Blocks/ArrowButton'
});

/** The original's `dec` arrow at rest (`menu/options/dec_n.png`). */
export const Left = meta.story({});

/** The original's `inc` arrow at rest (`menu/options/inc_n.png`). */
export const Right = meta.story({
  args: { 'aria-label': 'Next', direction: 'right' as const }
});

/** Hovered, pressed or toggled on share one art (`dec_h.png` equals `dec_d.png`); shown here through `aria-pressed`. */
export const Active = meta.story({ args: { 'aria-pressed': 'true' } });

/** Inactive: the original has no `_i` art, so it keeps the rest art and ignores presses. */
export const Disabled = meta.story({ args: { disabled: true } });

/** Stretched to a 15-pixel extent, as the room and Avatar screens place it (gameLobbyGui.gui:160). */
export const Small = meta.story({ args: { class: 'size-[15px]' } });

/** The original's close X (`menu/buddylist/b03_n.png`, 15 pixels square). */
export const Close = meta.story({
  args: {
    'aria-label': 'Close',
    class: 'size-[15px]',
    direction: 'close' as const
  }
});

/** Every direction, at rest and active. */
export const Directions = meta.story({
  /** Draws each direction in both states. */
  render: () => (
    <Gallery>
      <Row label="rest">
        <ArrowButton aria-label="Left" direction="left" />
        <ArrowButton aria-label="Right" direction="right" />
        <ArrowButton aria-label="Up" direction="up" />
        <ArrowButton aria-label="Down" direction="down" />
      </Row>
      <Row label="active">
        <ArrowButton
          aria-label="Left on"
          aria-pressed="true"
          direction="left"
        />
        <ArrowButton
          aria-label="Right on"
          aria-pressed="true"
          direction="right"
        />
        <ArrowButton aria-label="Up on" aria-pressed="true" direction="up" />
        <ArrowButton
          aria-label="Down on"
          aria-pressed="true"
          direction="down"
        />
      </Row>
    </Gallery>
  )
});
