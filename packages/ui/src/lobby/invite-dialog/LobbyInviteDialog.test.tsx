// spec: docs/specs/ui/pre-match.md#checks
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { renderGame } from '../../test-support.tsx';
import { LobbyInviteDialog } from './LobbyInviteDialog.tsx';

describe('LobbyInviteDialog', () => {
  test('invites by nickname and from the online player list', async () => {
    const byNick: string[] = [];
    const byId: string[] = [];
    const view = renderGame(() => (
      <LobbyInviteDialog
        onInviteByNickname={(nick) => byNick.push(nick)}
        onInvitePlayer={(id) => byId.push(id)}
        onlinePlayers={[
          { id: 'u1', nickname: 'Volt', status: 'online' },
          { id: 'u2', nickname: 'Rex', status: 'in-match' }
        ]}
        open
      />
    ));

    const user = setupUser();
    const input = screen.getByLabelText('Nickname');
    await user.type(input, 'Spark');
    expect(input).toHaveValue('Spark');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(byNick).toEqual(['Spark']);

    const inviteButtons = screen.getAllByRole('button', { name: 'Invite' });
    const first = inviteButtons[0];
    expect(first).toBeDefined();
    expect(first).toBeEnabled();
    expect(inviteButtons[1]).toBeDisabled();
    if (first !== undefined) await user.click(first);
    expect(byId).toEqual(['u1']);
    await checkAccessibility(view.container);
  });

  test('renders clean empty state when no players are online', () => {
    renderGame(() => <LobbyInviteDialog onlinePlayers={[]} open />);
    expect(screen.getByText('No players online.')).toBeInTheDocument();
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('LobbyInviteDialog.cases.tsx', import.meta.url)
      )
    ).toEqual(['closed']);
  });
});
