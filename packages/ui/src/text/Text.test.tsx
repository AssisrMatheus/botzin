// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/design-system.md#labels
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { TYPOGRAPHY_ROLES } from '../lib/typography.ts';
import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { textRecipe } from './text.recipe.ts';
import { Text } from './Text.tsx';

describe('Text', () => {
  test('a span in the body role by default, showing its children', async () => {
    const view = renderGame(() => <Text>Team balance</Text>);
    const text = screen.getByText('Team balance');
    expect(text.tagName).toBe('SPAN');
    expect(text.className).toBe(textRecipe({}));
    expect(text).toHaveClass('typo-body');
    expectVariantAttributes(text);
    await checkAccessibility(view.container);
  });

  test('the typography role is a class, never the ARIA role attribute', () => {
    for (const role of TYPOGRAPHY_ROLES) {
      const view = renderGame(() => <Text role={role}>label</Text>);
      const text = screen.getByText('label');
      expect(text).not.toHaveAttribute('role');
      expect(text.className).toBe(textRecipe({ role }));
      expect(text).toHaveClass(`typo-${role}`);
      view.unmount();
    }
  });

  test('as, effect, tone, trim, the variants and a caller class reach the element', () => {
    renderGame(() => (
      <Text
        as="p"
        class="mt-2"
        effect="emboss"
        preset="modern"
        theme="original"
        tone="team-1"
        trim
      >
        Red team
      </Text>
    ));
    const text = screen.getByText('Red team');
    expect(text.tagName).toBe('P');
    expect(text.className).toBe(
      textRecipe({
        class: 'mt-2',
        effect: 'emboss',
        preset: 'modern',
        theme: 'original',
        tone: 'team-1',
        trim: true
      })
    );
    expect(text).toHaveClass(
      'text-game-team-1',
      '[text-shadow:var(--game-text-shadow-emboss)]'
    );
    expectVariantAttributes(text, 'modern', 'original');
  });

  test('the element follows `as`, keeping the text', () => {
    const [tag, setTag] = createSignal<'div' | 'p' | 'span'>('span');
    renderGame(() => <Text as={tag()}>Score</Text>);
    expect(screen.getByText('Score').tagName).toBe('SPAN');
    setTag('div');
    flush();
    expect(screen.getByText('Score').tagName).toBe('DIV');
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('Text.cases.tsx', import.meta.url))
    ).toEqual(['body', 'heading']);
  });
});
