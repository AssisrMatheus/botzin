// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/components.md#glyph-text
import { Display } from '@botzin/ui/display';
import { GlyphText } from '@botzin/ui/text';

import preview from '#storybook/preview';

import { PLACEHOLDER_GLYPH_FONT } from '../../../fixtures/placeholder-glyph-font.ts';

/** The vector text's justification, as the elements' recipes place their values (the glyphs place themselves). */
const JUSTIFY = {
  center: 'justify-center',
  left: 'justify-start',
  right: 'justify-end'
} as const;

const meta = preview.meta({
  args: {
    justify: 'center',
    rect: [0, 0, 53, 28],
    role: 'hud-score',
    text: '12',
    tone: 'display'
  } as const,
  argTypes: {
    justify: { control: 'inline-radio', options: ['left', 'center', 'right'] },
    text: { control: 'text' }
  },
  component: GlyphText,
  /** Draws the control's box on a display face, its text placed in it. */
  render: (args) => (
    <Display
      style={{
        height: `calc(${String(args.rect[3])} * var(--game-space-unit))`,
        position: 'relative',
        width: `calc(${String(args.rect[2])} * var(--game-space-unit))`
      }}
    >
      <GlyphText
        class={`absolute inset-0 flex items-center ${JUSTIFY[args.justify]}`}
        {...args}
      />
    </Display>
  ),
  title: 'Blocks/GlyphText'
});

/** No font: the vector typography role, as every committed story and the production build draw HUD digits. */
export const Vector = meta.story({});

/** A placeholder bitmap font (never original art): the glyphs placed as `dglDrawText` places them, the text kept. */
export const PlaceholderFont = meta.story({
  args: { font: PLACEHOLDER_GLYPH_FONT }
});

/** Right-justified, as the turn clock's control. */
export const RightJustified = meta.story({
  args: { font: PLACEHOLDER_GLYPH_FONT, justify: 'right', text: '05' }
});
