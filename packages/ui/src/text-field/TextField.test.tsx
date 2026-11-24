// spec: docs/specs/ui/testing.md#rendering-tests
// spec: docs/specs/ui/design-system.md#shared-surfaces
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';
import { createSignal, untrack } from 'solid-js';

import { expectVariantAttributes, renderGame } from '../test-support.tsx';
import { textFieldRecipe } from './text-field.recipe.ts';
import { TextField } from './TextField.tsx';

describe('TextField', () => {
  test('is a native input named by aria-label, styled by the recipe and accessible', async () => {
    const view = renderGame(() => (
      <TextField aria-label="Room name" defaultValue="Alpha" />
    ));
    const input = screen.getByRole('textbox', { name: 'Room name' });
    expect(input.tagName).toBe('INPUT');
    expect(input).toHaveAttribute('data-slot', 'input');
    expect(input).toHaveValue('Alpha');
    expect(input.className).toBe(textFieldRecipe({}));
    expectVariantAttributes(input);
    await checkAccessibility(view.container);
  });

  test('surface, profile, size, preset, theme and caller class reach the recipe', () => {
    renderGame(() => (
      <TextField
        aria-label="Chat"
        class="px-4"
        preset="modern"
        profile="chat"
        size="fill"
        surface="embedded"
        theme="original"
      />
    ));
    const input = screen.getByRole('textbox', { name: 'Chat' });
    expect(input.className).toBe(
      textFieldRecipe({
        class: 'px-4',
        preset: 'modern',
        profile: 'chat',
        size: 'fill',
        surface: 'embedded',
        theme: 'original'
      })
    );
    expect(input).toHaveClass('px-4');
    expect(input).not.toHaveClass('px-1');
    expectVariantAttributes(input, 'modern', 'original');
  });

  test('supports uncontrolled typing, controlled updates and native FormData submission', async () => {
    const user = setupUser();
    const [controlled, setControlled] = createSignal('Init');
    const submitted: (FormDataEntryValue | null)[] = [];
    renderGame(() => (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submitted.push(new FormData(event.currentTarget).get('nick'));
        }}
      >
        <TextField
          aria-label="Nickname"
          name="nick"
          value={controlled()}
          onValueChange={(next) => setControlled(next)}
        />
        <button type="submit">Save</button>
      </form>
    ));
    const input = screen.getByRole('textbox', { name: 'Nickname' });
    await user.clear(input);
    await user.type(input, 'Botzin');
    flush();
    expect(untrack(controlled)).toBe('Botzin');
    expect(input).toHaveValue('Botzin');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(submitted).toEqual(['Botzin']);
  });

  test('disabled and readOnly set data attributes and respect keyboard focus', async () => {
    const user = setupUser();
    renderGame(() => (
      <>
        <TextField aria-label="Disabled field" defaultValue="No" disabled />
        <TextField aria-label="Readonly field" defaultValue="Fixed" readonly />
      </>
    ));
    const disabled = screen.getByRole('textbox', { name: 'Disabled field' });
    const readonly = screen.getByRole('textbox', { name: 'Readonly field' });
    expect(disabled).toBeDisabled();
    expect(disabled).toHaveAttribute('data-disabled', '');
    expect(readonly).toHaveAttribute('data-readonly', '');
    await user.tab();
    expect(readonly).toHaveFocus();
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('TextField.cases.tsx', import.meta.url)
      )
    ).toEqual(['default', 'digital', 'disabled', 'embeddedChat', 'password']);
  });
});
