// spec: docs/specs/ui/pre-match.md#checks
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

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
          footIk: true,
          graphicsQuality: 'high',
          masterVolume: 80,
          musicVolume: 60,
          positionalAudio: true,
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

  test.each([
    ['customization', 'Bot Customization'],
    ['invite', 'Party Invite'],
    ['modes', 'Match Modes']
  ] as const)(
    'opens settings from %s and restores focus on Escape',
    async (kind, name) => {
      const [settingsOpen, setSettingsOpen] = createSignal(false);
      const closedDialogs: LobbyDialogKind[] = [];
      renderGame(() => (
        <LobbyOverlay
          activeDialog={kind}
          bots={[]}
          customization={{ botId: 'babyboy', idleId: 'ready', weaponId: null }}
          idles={[]}
          incomingInvites={[]}
          maps={[]}
          maxVetoes={0}
          onActiveDialogChange={(dialog) => closedDialogs.push(dialog)}
          onSettingsOpenChange={setSettingsOpen}
          onlinePlayers={[]}
          profile={{ nickname: 'AceBot', points: 0, worldRank: null }}
          queue={{ state: 'idle' }}
          selectedModes={['1x1']}
          settings={{
            footIk: true,
            graphicsQuality: 'high',
            masterVolume: 80,
            musicVolume: 60,
            positionalAudio: true,
            postProcessing: true,
            sfxVolume: 85,
            shadows: true
          }}
          settingsOpen={settingsOpen()}
          vetoedMapIds={[]}
        />
      ));

      const panel = screen.getByRole('dialog', { name });
      const trigger = screen
        .getAllByRole('button', { name: 'Settings' })
        .find((button) => panel.contains(button));
      if (trigger === undefined) throw new Error('No Settings button in panel');
      trigger.focus();
      const user = setupUser();
      await user.keyboard('{Enter}');
      expect(
        screen.getByRole('dialog', { name: 'Settings' })
      ).toBeInTheDocument();
      await user.keyboard('{Escape}');
      expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull();
      expect(screen.getByRole('dialog', { name })).toBe(panel);
      expect(trigger).toHaveFocus();
      expect(closedDialogs).toEqual([]);
    }
  );

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('LobbyOverlay.cases.tsx', import.meta.url)
      )
    ).toEqual(['idle']);
  });
});
