// spec: docs/specs/ui/design-system.md#labels
import { dynamic } from '@solidjs/web';
import { omit } from 'solid-js';

import type { ElementProps } from '../lib/props.ts';
import type { TypographyRole } from '../lib/typography.ts';
import type { PresetThemeProps } from '../lib/variants.ts';

import { textRecipe } from './text.recipe.ts';

/**
 * Props of `Text`. The element's own ARIA `role` is left out: `role` here is the typography role, which the component
 * never writes to the DOM (T-411: intersected with the ARIA attribute's type, it only accepted `heading`).
 */
export type TextProps = Omit<ElementProps<'span'>, 'role'> &
  PresetThemeProps & {
    /** The element: `span` (default), `p` or `div`. */
    readonly as?: 'div' | 'p' | 'span';
    /** `none` (default), `drop` (1-unit black shadow) or `emboss` (the engraved labels on metal). */
    readonly effect?: 'drop' | 'emboss' | 'none';
    /** The typography role (default `body`). */
    readonly role?: TypographyRole;
    /** The foreground colour (default: inherited). */
    readonly tone?: TextTone;
    /** Trim the line box to the ink, to place the text by its measured ink box (default false). */
    readonly trim?: boolean;
  };

/** A foreground tone of the design system, or `inherit` (default). */
export type TextTone =
  | 'accent'
  | 'accent-strong'
  | 'chat'
  | 'default'
  | 'display'
  | 'display-dim'
  | 'inherit'
  | 'inverse'
  | 'label'
  | 'message'
  | 'muted'
  | 'team-1'
  | 'team-2';

/**
 * Live, localized text in a typography role. Its children are the text: a message, never a literal.
 * @param props the text's props
 * @returns the text element
 */
export function Text(props: TextProps) {
  const rest = omit(
    props,
    'as',
    'class',
    'effect',
    'preset',
    'role',
    'theme',
    'tone',
    'trim'
  );
  const Tag = dynamic(() => props.as ?? 'span');
  return (
    <Tag
      {...rest}
      class={textRecipe({
        class: props.class,
        effect: props.effect,
        preset: props.preset,
        role: props.role,
        theme: props.theme,
        tone: props.tone,
        trim: props.trim
      })}
      data-game-preset={props.preset}
      data-game-theme={props.theme}
    />
  );
}
