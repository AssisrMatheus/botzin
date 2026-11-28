import { GuestIcon, type GuestIconProps } from '@botzin/ui/menu';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';

const meta = preview.meta({
  args: { class: 'size-36 text-game-fg-default', label: 'Guest' },
  component: GuestIcon,
  /** The glyph at a visible size on the menu's text colour. */
  render: (args: GuestIconProps) => <GuestIcon {...args} />,
  title: 'Blocks/GuestIcon'
});

/** The dot-matrix person bust on the Share glyph's grid. */
export const Default = meta.story({});

/** Without a label the glyph is decorative. */
export const Decorative = meta.story({ args: { label: undefined } });
