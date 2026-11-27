// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/hud.md#motdarea
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../../test-support.tsx';
import { motdAreaRecipe } from './motd-area.recipe.ts';
import { MOTDArea } from './MOTDArea.tsx';

describe('MOTDArea', () => {
  test('a polite log of the broadcast lines, oldest first', async () => {
    const view = renderGame(() => (
      <MOTDArea lines={['Welcome to Botzin - good luck', 'Second']} />
    ));
    const log = screen.getByRole('log', { name: 'Server messages' });
    expect(log).toHaveAttribute('aria-live', 'polite');
    expect(
      [...(log.firstElementChild?.children ?? [])].map(
        (line) => line.textContent
      )
    ).toEqual(['Welcome to Botzin - good luck', 'Second']);
    const root = log.parentElement;
    expect(root?.className).toBe(motdAreaRecipe({}));
    if (root !== null) expectVariantAttributes(root);
    await checkAccessibility(view.container);
  });

  test('a new line joins the bottom', () => {
    const [lines, setLines] = createSignal<readonly string[]>(['One']);
    renderGame(() => <MOTDArea lines={lines()} />);
    setLines(['One', 'Two']);
    flush();
    const log = screen.getByRole('log', { name: 'Server messages' });
    expect(log.firstElementChild?.lastElementChild).toHaveTextContent('Two');
  });

  test('renders inline colour tags so only the tagged brand name is styled', () => {
    const welcome = 'Welcome to [color=#ff0000]Botzin!!![/color] on the web.';
    const broadcast = '[color=#ff0000]Server text[/color]';
    const view = renderGame(() => (
      <MOTDArea lines={[welcome, broadcast]} welcome={welcome} />
    ));
    const log = screen.getByRole('log', { name: 'Server messages' });
    expect(log).toHaveTextContent('Welcome to Botzin!!! on the web.');
    expect(log).toHaveTextContent(broadcast);
    const colored = view.container.querySelectorAll('.chat-color');
    expect(colored).toHaveLength(1);
    expect(colored[0]).toHaveTextContent('Botzin!!!');
    expect(
      (colored[0] as HTMLElement).style.getPropertyValue('--chat-color')
    ).toBe('#ff0000');
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(new URL('MOTDArea.cases.tsx', import.meta.url))
    ).toEqual(['empty', 'lines']);
  });
});
