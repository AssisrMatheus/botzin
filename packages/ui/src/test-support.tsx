// spec: docs/specs/ui/testing.md#the-game-wrapper
// The package's rendering tests share this frame: `@botzin/ui-testing`'s game wrapper with this package's `GameRoot`
// and `MessagesContext` and the scale layer of `@botzin/ui-behaviours`, the same order as the story frame. Test-only:
// no entry exports it.
import { scaleAttrs, uiScale } from '@botzin/ui-behaviours/scale';
import { createGameRender } from '@botzin/ui-testing/game';
import { expect } from 'bun:test';

import { MessagesContext } from './lib/messages.ts';
import { GameRoot } from './root/GameRoot.tsx';

/** `render(ui, { locale, scale, preset, theme, noMessages })` inside the game frame. */
export const renderGame = createGameRender({
  GameRoot,
  MessagesContext,
  /**
   * The scale layer's attributes for a user multiplier on a base of 1.
   * @param user the multiplier
   * @returns the attributes
   */
  scaleAttrs: (user) => scaleAttrs(uiScale({ base: 1, user }), user)
});

/**
 * Checks the variant attributes a block writes: `data-game-preset` and `data-game-theme` only when its caller set them,
 * so an unset variant inherits the nearest root (docs/specs/ui/components.md#anatomy-of-a-component).
 * @param element the block's element
 * @param preset the preset the caller passed, if any
 * @param theme the theme the caller passed, if any
 */
export const expectVariantAttributes = (
  element: Element,
  preset?: string,
  theme?: string
): void => {
  expect(element.getAttribute('data-game-preset')).toBe(preset ?? null);
  expect(element.getAttribute('data-game-theme')).toBe(theme ?? null);
};
