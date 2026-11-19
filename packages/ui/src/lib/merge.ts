// spec: docs/specs/ui/components.md#class-names-cva-and-tailwind-merge
// tailwind-merge taught the design system's theme names (`@botzin/design-system/theme.css`, ADR 0036). Out of the box it
// reads `text-game-hud-label` (a font size) and `text-game-score-team-1-fg` (a colour) as the same group and drops
// one of them; these validators sort every `game-` name into its group, and `typo-<role>` (a whole typography bundle)
// into a group that overrides the font utilities it sets.
import { extendTailwindMerge } from 'tailwind-merge';

import { isTypographyRole, TYPOGRAPHY_ROLES } from './typography.ts';

const GAME = 'game-';

/**
 * Whether a theme value is a `game-` typography role (`game-hud-label`).
 * @param value the value after the utility prefix
 * @returns true for a role
 */
const isGameRole = (value: string): boolean =>
  value.startsWith(GAME) && isTypographyRole(value.slice(GAME.length));

/**
 * Whether a theme value is a `game-` name that is not a typography role: the colours, shadows, radii and eases.
 * @param value the value after the utility prefix
 * @returns true for a non-role `game-` name
 */
const isGameName = (value: string): boolean =>
  value.startsWith(GAME) && !isGameRole(value);

/**
 * Whether a theme value is one of the owner's `--ease-pui-*` curves.
 * @param value the value after `ease-`
 * @returns true for `pui-<curve>`
 */
const isPuiEase = (value: string): boolean => value.startsWith('pui-');

/** `cn`'s merger: tailwind-merge with the `game` theme. */
// spec: docs/specs/ui/components.md#class-names-cva-and-tailwind-merge
export const mergeGameClasses = extendTailwindMerge<'game-typo'>({
  extend: {
    classGroups: {
      'game-typo': [{ typo: [...TYPOGRAPHY_ROLES] }]
    },
    conflictingClassGroups: {
      'game-typo': [
        'font-family',
        'font-size',
        'font-style',
        'font-weight',
        'leading',
        'tracking'
      ]
    },
    theme: {
      color: [isGameName],
      ease: [isGameName, isPuiEase],
      font: [isGameRole],
      radius: [isGameName],
      shadow: [isGameName],
      text: [isGameRole]
    }
  }
});
