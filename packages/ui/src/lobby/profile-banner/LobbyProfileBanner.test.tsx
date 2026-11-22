// spec: docs/specs/ui/pre-match.md#checks
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { renderGame } from '../../test-support.tsx';
import { LobbyProfileBanner } from './LobbyProfileBanner.tsx';

describe('LobbyProfileBanner', () => {
  test('shows nickname, points, world rank and triggers customization and invite', async () => {
    let openedCustom = 0;
    let openedInvite = 0;
    let leftParty = 0;
    const view = renderGame(() => (
      <LobbyProfileBanner
        onLeaveParty={() => {
          leftParty += 1;
        }}
        onOpenCustomization={() => {
          openedCustom += 1;
        }}
        onOpenInvite={() => {
          openedInvite += 1;
        }}
        party={[
          { id: 'p1', isLeader: true, nickname: 'AceBot' },
          { id: 'p2', nickname: 'Volt' }
        ]}
        profile={{
          nickname: 'AceBot',
          points: 2450,
          rankTotal: 500,
          worldRank: 7
        }}
      />
    ));

    expect(screen.getByText('2450 pts')).toBeInTheDocument();
    expect(screen.getByText('#7 / 500')).toBeInTheDocument();

    const user = setupUser();
    await user.click(
      screen.getByRole('button', { name: /AceBot.*Customize/u })
    );
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    await user.click(screen.getByRole('button', { name: 'Leave Party' }));
    expect(openedCustom).toBe(1);
    expect(openedInvite).toBe(1);
    expect(leftParty).toBe(1);
    await checkAccessibility(view.container);
  });

  test('renders localized unranked label when worldRank is null', () => {
    renderGame(() => (
      <LobbyProfileBanner
        profile={{ nickname: 'Rookie', points: 0, worldRank: null }}
      />
    ));
    expect(screen.getByText('Unranked')).toBeInTheDocument();
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('LobbyProfileBanner.cases.tsx', import.meta.url)
      )
    ).toEqual(['rankedWithParty', 'unrankedSolo']);
  });
});
