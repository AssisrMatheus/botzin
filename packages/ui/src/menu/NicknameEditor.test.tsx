// spec: docs/specs/ui/classic-menu.md#local-player-profiles
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { flush, render, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, mock, test } from 'bun:test';
import { createSignal } from 'solid-js';

import { sample } from './NicknameEditor.cases.tsx';
import { NicknameEditor } from './NicknameEditor.tsx';

test('blocks invalid names and exposes a named field and cancel action', async () => {
  const view = render(() => (
    <NicknameEditor {...sample} open value="" valid={false} />
  ));
  expect(view.getByRole('textbox', { name: 'Nickname' })).toBeInTheDocument();
  expect(view.getByRole('button', { name: 'Save' })).toBeDisabled();
  expect(view.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  expect(
    await checkServerRendering(
      new URL('NicknameEditor.cases.tsx', import.meta.url)
    )
  ).toEqual(['initial']);
});

test('opens on the current name, selected so typing replaces it', async () => {
  const [open, setOpen] = createSignal(false);
  const view = render(() => <NicknameEditor {...sample} open={open()} />);
  setOpen(true);
  flush();
  const field = await view.findByRole<HTMLInputElement>('textbox', {
    name: 'Nickname'
  });
  // ui-sdk moves focus a task after the dialog mounts.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(field).toHaveFocus();
  expect([field.selectionStart, field.selectionEnd]).toEqual([
    0,
    sample.value.length
  ]);
});

test('saves on Enter and cancels on Escape', async () => {
  const onSave = mock(() => undefined);
  const onCancel = mock(() => undefined);
  const user = setupUser();
  const view = render(() => (
    <NicknameEditor {...sample} open onSave={onSave} onCancel={onCancel} />
  ));
  await user.click(view.getByRole('textbox', { name: 'Nickname' }));
  await user.keyboard('{Enter}');
  expect(onSave).toHaveBeenCalledTimes(1);
  await user.keyboard('{Escape}');
  expect(onCancel).toHaveBeenCalledTimes(1);
});

test('ties a rejected name to the field and announces it', async () => {
  const view = render(() => (
    <NicknameEditor {...sample} open error="That name is taken." />
  ));
  const field = view.getByRole('textbox', { name: 'Nickname' });
  expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(field).toHaveAccessibleDescription('That name is taken.');
  expect(view.getByRole('alert')).toHaveTextContent('That name is taken.');
  await checkAccessibility(view.getByRole('dialog'));
});

test('holds every control while the rename is in flight', async () => {
  const onCancel = mock(() => undefined);
  const user = setupUser();
  const view = render(() => (
    <NicknameEditor {...sample} open busy onCancel={onCancel} />
  ));
  expect(view.getByRole('textbox', { name: 'Nickname' })).toBeDisabled();
  expect(view.getByRole('button', { name: 'Save' })).toBeDisabled();
  expect(view.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await user.keyboard('{Escape}');
  expect(onCancel).not.toHaveBeenCalled();
});

test('offers an optional account action in the strip', async () => {
  const onClick = mock(() => undefined);
  const user = setupUser();
  const view = render(() => (
    <NicknameEditor {...sample} open account={{ label: 'Log in', onClick }} />
  ));
  await user.click(view.getByRole('button', { name: 'Log in' }));
  expect(onClick).toHaveBeenCalledTimes(1);
  const plain = render(() => <NicknameEditor {...sample} open />);
  expect(plain.queryByRole('button', { name: 'Log in' })).toBeNull();
});
