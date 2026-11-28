// spec: docs/specs/ui/classic-menu.md#control-layout
import { render, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, mock, test } from 'bun:test';

import { sample } from './MenuNotice.cases.tsx';
import { MenuNotice } from './MenuNotice.tsx';

test('renders the MenuNotice and its supplied content on both client and server', async () => {
  const view = render(() => <MenuNotice {...sample} />);
  expect(view.getByRole('dialog', { name: 'Leave room?' })).toBeInTheDocument();
  expect(
    await checkServerRendering(new URL('MenuNotice.cases.tsx', import.meta.url))
  ).toEqual(['initial']);
});

test('scrim={false} leaves the dialog root without the dimming scrim', () => {
  const dimmed = render(() => <MenuNotice {...sample} />);
  expect(dimmed.getByRole('dialog').className).toContain('bg-game-bg-scrim/35');
  dimmed.unmount();
  const clear = render(() => <MenuNotice {...sample} scrim={false} />);
  expect(clear.getByRole('dialog').className).not.toContain(
    'bg-game-bg-scrim/35'
  );
});

test('the close mark and Escape cancel without accepting', async () => {
  const onAccept = mock(() => undefined);
  const onCancel = mock(() => undefined);
  const view = render(() => (
    <MenuNotice {...sample} onAccept={onAccept} onCancel={onCancel} />
  ));
  const user = setupUser();
  const primary = view.getByRole('button', { name: 'Leave' });
  const close = view.getByRole('button', { name: 'Close' });
  expect(primary).toHaveFocus();
  await user.keyboard('{Shift>}{Tab}{/Shift}');
  expect(close).toHaveFocus();
  await user.keyboard('{Tab}');
  expect(primary).toHaveFocus();
  await user.click(close);
  await user.keyboard('{Escape}');
  expect(onCancel).toHaveBeenCalledTimes(2);
  expect(onAccept).not.toHaveBeenCalled();
});
