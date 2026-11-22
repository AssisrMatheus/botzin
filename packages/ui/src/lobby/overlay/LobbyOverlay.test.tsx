// spec: docs/specs/ui/pre-match.md#checks
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import type { LobbyDialogKind } from '../types.ts';

import { renderGame } from '../../test-support.tsx';
import { LobbyOverlay } from './LobbyOverlay.tsx';

describe('LobbyOverlay', () => {
  test('wires settings, customization, invite, modes, and find match callbacks', async () => {
    const dialogs: LobbyDialogKind[] = [];
    const settingsStates: boolean[] = [];
    let findCalls = 0;

    const view = renderGame(() => (
      <LobbyOverlay
        activeDialog={null}
        bots={[{ id: 'babyboy', label: 'G1 Babyboy' }]}
        customization={{ botId: 'babyboy', idleId: 'ready', weaponId: null }}
        idles={[{ id: 'ready', label: 'Combat Ready' }]}
        incomingInvites={[{ fromNickname: 'Volt', id: 'inv-1' }]}
        maps={[{ id: 'brave-river', name: 'Brave River' }]}
        maxVetoes={2}
        motd={{ body: 'Weekend cup starts Friday.' }}
        onActiveDialogChange={(dialog) => dialogs.push(dialog)}
        onFindMatch={() => {
          findCalls += 1;
        }}
        onSettingsOpenChange={(open) => settingsStates.push(open)}
        onlinePlayers={[]}
        profile={{ nickname: 'AceBot', points: 1620, worldRank: 19 }}
        queue={{ state: 'idle' }}
        selectedModes={['1x1', '2x2']}
        settings={{
          graphicsQuality: 'high',
          masterVolume: 80,
          musicVolume: 60,
          postProcessing: true,
          sfxVolume: 85,
          shadows: true
        }}
        settingsOpen={false}
        vetoedMapIds={[]}
      />
    ));

    const user = setupUser();
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await user.click(
      screen.getByRole('button', { name: /AceBot.*Customize/u })
    );
    await user.click(screen.getByRole('button', { name: 'Invite' }));
    await user.click(screen.getByRole('button', { name: /1x1.*2x2/u }));
    await user.click(screen.getByRole('button', { name: 'Find Match' }));

    expect(settingsStates).toEqual([true]);
    expect(dialogs).toEqual(['customization', 'invite', 'modes']);
    expect(findCalls).toBe(1);
    await checkAccessibility(view.container);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('LobbyOverlay.cases.tsx', import.meta.url)
      )
    ).toEqual(['idle']);
  });
});
