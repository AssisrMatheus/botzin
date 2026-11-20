import type { Rect } from '@botzin/design-system/atlases';

// spec: docs/specs/ui/components.md#glyph-text
// ADR 0036
import { createMemo, For, omit, Show } from 'solid-js';

import { units } from '../hud/geometry.ts';
import {
  type GlyphFont,
  type GlyphJustify,
  placeGlyphs
} from './glyph-font.ts';
import { glyphTextParts } from './glyph-text.recipe.ts';
import { Text, type TextProps } from './Text.tsx';

/** Props of `GlyphText`. */
export type GlyphTextProps = Omit<TextProps, 'children'> & {
  /**
   * The original's bitmap font, loaded (development only, T-422). Without it the text draws in its vector typography
   * role, as `Text` does: the production path and every committed story.
   */
  readonly font?: GlyphFont | undefined;
  /** The control's justification in its box (the design system's value `justify`). */
  readonly justify: GlyphJustify;
  /** The control's text box in frame units (`[x, y, width, height]`; only the size is read). */
  readonly rect: Rect;
  /** The string. */
  readonly text: string;
};

/**
 * A text control's string, drawn from the original's bitmap font when one is given, else as `Text`. With a font, the
 * string stays in the element as real text for assistive technology and tests (visually hidden), and each inked glyph
 * is one `aria-hidden` span placed in layer units as `dglDrawText` places it, painted in the element's colour (the
 * sheet is the mask, the token colour the paint). Nothing runs per frame: the glyphs change only when the text or the
 * font does.
 * @param props the text's props
 * @returns the text element
 */
export function GlyphText(props: GlyphTextProps) {
  const rest = omit(props, 'font', 'justify', 'rect', 'text');
  const glyphs = createMemo(() => {
    const font = props.font;
    return font === undefined
      ? []
      : placeGlyphs(
          font,
          props.text,
          { height: props.rect[3], width: props.rect[2] },
          props.justify
        );
  });
  return (
    <Text {...rest} data-glyphs={props.font === undefined ? undefined : ''}>
      <Show fallback={props.text} when={props.font}>
        <span class={glyphTextParts.plain}>{props.text}</span>
        <For each={glyphs()}>
          {(placed) => (
            <span
              aria-hidden="true"
              class={glyphTextParts.glyph}
              style={{
                height: units(placed.glyph.height),
                left: units(placed.left),
                'mask-image': `url(${placed.sheet.url})`,
                'mask-position': `${units(-placed.glyph.x)} ${units(-placed.glyph.y)}`,
                'mask-size': `${units(placed.sheet.width)} ${units(placed.sheet.height)}`,
                top: units(placed.top),
                width: units(placed.glyph.width)
              }}
            />
          )}
        </For>
      </Show>
    </Text>
  );
}
