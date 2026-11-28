// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/touch.md#art-and-motion
// INV-UI-001: the fades run between two known states, read while running and at their end.
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import {
  advanceTweens,
  runningTweens,
  settleTweens
} from '@botzin/ui-testing/time';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { touchButtonParts, touchButtonRecipe } from './touch.recipe.ts';
import { TouchButton } from './TouchButton.tsx';

describe('TouchButton', () => {
  test('FIRE and MENU are native buttons named from the locale, with their art', async () => {
    const view = renderGame(() => (
      <div>
        <TouchButton kind="fire" />
        <TouchButton kind="menu" />
      </div>
    ));
    const fire = screen.getByRole('button', { name: 'Fire' });
    const menu = screen.getByRole('button', { name: 'Menu' });
    expect(fire.getAttribute('type')).toBe('button');
    expect(fire.className).toBe(touchButtonParts.button);
    expect(fire.querySelector('[data-touch-icon="fire"]')).not.toBeNull();
    expect(menu.querySelector('[data-touch-icon="menu"]')).not.toBeNull();
    expect(fire.parentElement?.className).toBe(
      touchButtonRecipe({ kind: 'fire' })
    );
    expectVariantAttributes(fire.parentElement ?? document.body);
    await checkAccessibility(view.container);
  });

  test('the press look is CSS on data-pressed: active opacity and the press scale, idle otherwise', () => {
    for (const name of [
      'opacity-(--game-touch-opacity-idle)',
      'data-pressed:opacity-(--game-touch-opacity-active)',
      'data-pressed:scale-(--game-touch-press-scale)',
      'duration-(--game-touch-duration-press)'
    ])
      expect(touchButtonParts.button.split(' ')).toContain(name);
  });

  test('MENU acts on its click; Portuguese names come from the locale', async () => {
    let clicks = 0;
    renderGame(
      () => (
        <TouchButton
          kind="menu"
          onClick={() => {
            clicks += 1;
          }}
        />
      ),
      { locale: 'pt-BR' }
    );
    await setupUser().click(screen.getByRole('button', { name: 'Menu' }));
    expect(clicks).toBe(1);
  });

  test('shown fades in over 160 ms; hidden leaves the accessibility tree at once and fades out over 130 ms', () => {
    const [shown, setShown] = createSignal(false);
    let button: HTMLButtonElement | undefined;
    const view = renderGame(() => (
      <TouchButton
        buttonRef={(element) => {
          button = element;
        }}
        kind="fire"
        shown={shown()}
      />
    ));
    const wrapper = view.container.querySelector<HTMLElement>(
      '[data-touch-button="fire"]'
    );
    expect(screen.queryByRole('button', { name: 'Fire' })).toBeNull();
    expect(wrapper?.hasAttribute('data-hidden')).toBe(true);
    setShown(true);
    flush();
    expect(screen.getByRole('button', { name: 'Fire' }) === button).toBe(true);
    advanceTweens(140);
    expect(runningTweens()).toBeGreaterThan(0);
    advanceTweens(40);
    expect(runningTweens()).toBe(0);
    expect(wrapper?.style.opacity).toBe('1');
    setShown(false);
    flush();
    expect(screen.queryByRole('button', { name: 'Fire' })).toBeNull();
    advanceTweens(110);
    expect(runningTweens()).toBeGreaterThan(0);
    advanceTweens(40);
    expect(runningTweens()).toBe(0);
    expect(wrapper?.style.opacity).toBe('0');
    settleTweens();
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('TouchButton.cases.tsx', import.meta.url)
      )
    ).toEqual(['cancel', 'fire', 'hidden', 'menu']);
  });
});
