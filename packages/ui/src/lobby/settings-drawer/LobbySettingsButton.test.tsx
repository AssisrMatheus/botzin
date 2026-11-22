// spec: docs/specs/ui/pre-match.md#checks
import { screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { renderGame } from '../../test-support.tsx';
import { LobbySettingsButton } from './LobbySettingsButton.tsx';

test('opens Settings from a named compact dialog trigger', async () => {
  let opened = 0;
  renderGame(() => (
    <LobbySettingsButton
      class=""
      compact
      onOpen={() => {
        opened += 1;
      }}
    />
  ));

  const trigger = screen.getByRole('button', { name: 'Settings' });
  expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
  await setupUser().click(trigger);
  expect(opened).toBe(1);
  expect(trigger).toHaveFocus();
});

test('renders the compact trigger on the server', async () => {
  expect(
    await checkServerRendering(
      new URL('LobbySettingsButton.cases.tsx', import.meta.url)
    )
  ).toEqual(['compact']);
});
