// spec: docs/specs/ui/pre-match.md#checks
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { renderGame } from '../../test-support.tsx';
import { LobbyInviteBanner } from './LobbyInviteBanner.tsx';

describe('LobbyInviteBanner', () => {
  test('renders nothing when there are no invites', () => {
    const view = renderGame(() => <LobbyInviteBanner invites={[]} />);
    expect(view.container.querySelector('article')).toBeNull();
  });

  test('fires accept and decline with the invite id', async () => {
    const accepted: string[] = [];
    const declined: string[] = [];
    const view = renderGame(() => (
      <LobbyInviteBanner
        invites={[
          {
            fromNickname: 'Volt',
            id: 'inv-42',
            maxPartySize: 3,
            modeLabel: '3x3',
            partySize: 2
          }
        ]}
        onAccept={(id) => accepted.push(id)}
        onDecline={(id) => declined.push(id)}
      />
    ));

    expect(screen.getByText('Volt invited you')).toBeInTheDocument();
    const user = setupUser();
    await user.click(screen.getByRole('button', { name: 'Accept' }));
    await user.click(screen.getByRole('button', { name: 'Decline' }));
    expect(accepted).toEqual(['inv-42']);
    expect(declined).toEqual(['inv-42']);
    await checkAccessibility(view.container);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('LobbyInviteBanner.cases.tsx', import.meta.url)
      )
    ).toEqual(['empty', 'oneInvite']);
  });
});
