// spec: docs/specs/ui/storybook.md#story-files
// spec: docs/specs/ui/components.md#glyph-text
// spec: docs/specs/ui/storybook.md#original-glyphs
import type { JSX } from '@solidjs/web';

import { Display } from '@botzin/ui/display';
import { SCORE_DIGIT_FONT } from '@botzin/ui/hud/score';
import { GlyphText } from '@botzin/ui/text';

import preview from '#storybook/preview';

import { PLACEHOLDER_GLYPH_FONT } from '../../../fixtures/placeholder-glyph-font.ts';
import {
  digitFontLoader,
  loadedDigitFont
} from '../../../preview/glyph-fonts.ts';

/** The vector text's justification, as the elements' recipes place their values (the glyphs place themselves). */
const JUSTIFY = {
  center: 'justify-center',
  left: 'justify-start',
  right: 'justify-end'
} as const;

/**
 * The control's box on a display face, its content placed in it.
 * @param props the box and its content
 * @param props.rect the control's rectangle, in game units
 * @param props.children the text
 * @returns the face
 */
const Face = (props: {
  readonly children: JSX.Element;
  readonly rect: readonly [number, number, number, number];
}) => (
  <Display
    style={{
      height: `calc(${String(props.rect[3])} * var(--game-space-unit))`,
      position: 'relative',
      width: `calc(${String(props.rect[2])} * var(--game-space-unit))`
    }}
  >
    {props.children}
  </Display>
);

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
    <Face rect={args.rect}>
      <GlyphText
        class={`absolute inset-0 flex items-center ${JUSTIFY[args.justify]}`}
        {...args}
      />
    </Face>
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

/**
 * The original's `Ozone_24` (the Score's digits, T-427): by default the glyph atlas the app's `public/assets/` holds
 * (`asset-pack push`), vector text on a host without it or with the `glyphs` global at `vector`.
 */
export const OriginalFont = meta.story({
  loaders: [digitFontLoader(SCORE_DIGIT_FONT)],
  /** Draws the control with the font the loader handed the story. */
  render: (args, context) => (
    <Face rect={args.rect}>
      <GlyphText
        class={`absolute inset-0 flex items-center ${JUSTIFY[args.justify]}`}
        {...args}
        font={loadedDigitFont(context.loaded)}
      />
    </Face>
  )
});
