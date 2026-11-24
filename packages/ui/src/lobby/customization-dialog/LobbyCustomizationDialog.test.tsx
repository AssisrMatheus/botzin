// spec: docs/specs/ui/pre-match.md#checks
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';
import { createSignal } from 'solid-js';

import type { LobbyCustomizationValue } from '../types.ts';

import { renderGame } from '../../test-support.tsx';
import { LobbyCustomizationDialog } from './LobbyCustomizationDialog.tsx';

const BOTS = [
  { id: 'babyboy', label: 'G1 Babyboy', subtitle: 'Balanced' },
  { id: 'titan', label: 'G2 Titan', subtitle: 'Heavy' }
] as const;

const IDLES = [
  { id: 'ready', label: 'Combat Ready' },
  { id: 'salute', label: 'Salute' }
] as const;

const WEAPONS = [
  { id: 'single-cannon', label: 'G1 Single Cannon' },
  { id: 'rocket', label: 'G1 Rocket Launcher' }
] as const;

describe('LobbyCustomizationDialog', () => {
  test('selects bot, idle pose, optional weapon, and edits nickname', async () => {
    const changes: LobbyCustomizationValue[] = [];
    const nicknames: string[] = [];
    const [nickname, setNickname] = createSignal('Ace');
    const view = renderGame(() => (
      <LobbyCustomizationDialog
        bots={BOTS}
        idles={IDLES}
        nickname={nickname()}
        onChange={(next) => changes.push(next)}
        onNicknameChange={(nick) => {
          nicknames.push(nick);
          setNickname(nick);
        }}
        open
        value={{ botId: 'babyboy', idleId: 'ready', weaponId: 'single-cannon' }}
        weapons={WEAPONS}
      />
    ));

    const user = setupUser();
    const nicknameInput = screen.getByLabelText('Nickname');
    await user.type(nicknameInput, 'X7');
    expect(nicknameInput).toHaveValue('AceX7');
    await user.click(screen.getByRole('button', { name: /G2 Titan/u }));
    await user.click(screen.getByRole('button', { name: 'Salute' }));
    await user.click(screen.getByRole('button', { name: 'None' }));

    expect(nicknames).toEqual(['AceX', 'AceX7']);
    expect(changes).toEqual([
      { botId: 'titan', idleId: 'ready', weaponId: 'single-cannon' },
      { botId: 'babyboy', idleId: 'salute', weaponId: 'single-cannon' },
      { botId: 'babyboy', idleId: 'ready', weaponId: null }
    ]);
    await checkAccessibility(view.container);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('LobbyCustomizationDialog.cases.tsx', import.meta.url)
      )
    ).toEqual(['closed']);
  });
});
