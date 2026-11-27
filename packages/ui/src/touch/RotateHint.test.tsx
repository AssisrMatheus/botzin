// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/touch.md#the-rotate-hint
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { RotateHint } from './RotateHint.tsx';
import { rotateHintRecipe } from './touch.recipe.ts';

describe('RotateHint', () => {
  test('a polite status with the rotate icon, the title and the line, in the locale', async () => {
    const view = renderGame(() => <RotateHint />);
    const hint = screen.getByRole('status');
    expect(hint).toHaveAttribute('aria-live', 'polite');
    expect(hint).toHaveTextContent('Rotate your device');
    expect(hint).toHaveTextContent('The match keeps running.');
    expect(hint.className).toBe(rotateHintRecipe({}));
    expect(
      hint
        .querySelector('[data-touch-icon="rotate"]')
        ?.getAttribute('aria-hidden')
    ).toBe('true');
    expectVariantAttributes(hint);
    await checkAccessibility(view.container);
  });

  test('Portuguese strings come from the locale messages', () => {
    renderGame(() => <RotateHint />, { locale: 'pt-BR' });
    const hint = screen.getByRole('status');
    expect(hint).toHaveTextContent('Gire o aparelho');
    expect(hint).toHaveTextContent('A partida continua.');
  });

  test('text props override the messages; variants reach the attributes', () => {
    renderGame(() => (
      <RotateHint body="b" preset="modern" theme="original" title="t" />
    ));
    const hint = screen.getByRole('status');
    expect(hint).toHaveTextContent('tb');
    expectVariantAttributes(hint, 'modern', 'original');
  });

  test('server-renders every case to the markup the client mounts', async () => {
    expect(
      await checkServerRendering(
        new URL('RotateHint.cases.tsx', import.meta.url)
      )
    ).toEqual(['default', 'overridden']);
  });
});
