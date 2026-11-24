// spec: docs/specs/ui/pre-match.md#checks
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import type { LobbyMatchMode } from '../types.ts';

import { renderGame } from '../../test-support.tsx';
import { LobbyModeDialog } from './LobbyModeDialog.tsx';

const MAPS = [
  {
    id: 'brave-river',
    name: 'Brave River',
    previewUrl: '/previews/brave-river.png',
    subtitle: 'Canyon'
  },
  { id: 'iron-dock', name: 'Iron Dock', subtitle: 'Harbor' }
] as const;

describe('LobbyModeDialog', () => {
  test('multi-selects 1x1/2x2/3x3 queues', async () => {
    const updates: (readonly LobbyMatchMode[])[] = [];
    const view = renderGame(() => (
      <LobbyModeDialog
        maps={MAPS}
        maxVetoes={2}
        onSelectedModesChange={(next) => updates.push(next)}
        open
        selectedModes={['1x1']}
        vetoedMapIds={[]}
      />
    ));

    const user = setupUser();
    await user.click(screen.getByRole('button', { name: '2x2' }));
    expect(updates).toEqual([['1x1', '2x2']]);
    await checkAccessibility(view.container);
  });

  test('toggles map vetoes and switches to private room create/join/local/cancel', async () => {
    const vetoed: string[] = [];
    const created: [LobbyMatchMode, string][] = [];
    const joined: string[] = [];
    let localClicks = 0;
    let cancelClicks = 0;
    renderGame(() => (
      <LobbyModeDialog
        maps={MAPS}
        maxVetoes={2}
        onCancelMatch={() => {
          cancelClicks += 1;
        }}
        onCreatePrivateRoom={(size, map) => {
          created.push([size, map]);
        }}
        onJoinPrivateRoom={(code) => joined.push(code)}
        onPlayLocal={() => {
          localClicks += 1;
        }}
        onToggleMapVeto={(id) => vetoed.push(id)}
        open
        privateRoom={{ code: 'BZ-1234' }}
        selectedModes={['1x1']}
        vetoedMapIds={['iron-dock']}
      />
    ));

    const user = setupUser();
    await user.click(screen.getByRole('tab', { name: 'Map Veto' }));
    expect(screen.getByText('1 vetoes left')).toBeInTheDocument();
    const braveRiver = screen.getByRole('button', { name: /Brave River/u });
    const ironDock = screen.getByRole('button', { name: /Iron Dock.*Vetoed/u });
    expect(ironDock).toHaveAttribute('aria-pressed', 'true');
    expect(ironDock.querySelector('img')).toBeNull();
    const preview = braveRiver.querySelector('img');
    expect(preview).toHaveAttribute('src', '/previews/brave-river.png');
    preview?.dispatchEvent(new Event('error'));
    expect(preview).toHaveAttribute('hidden');
    await user.click(braveRiver);
    expect(vetoed).toEqual(['brave-river']);

    await user.click(screen.getByRole('tab', { name: 'Private' }));
    expect(
      screen.getByRole('button', { name: /Brave River/u }).querySelector('img')
    ).toHaveAttribute('src', '/previews/brave-river.png');
    await user.click(screen.getByRole('button', { name: '2x2' }));
    await user.click(screen.getByRole('button', { name: /Iron Dock/u }));
    await user.click(screen.getByRole('button', { name: 'Create Room' }));
    expect(created).toEqual([['2x2', 'iron-dock']]);

    await user.click(screen.getByRole('button', { name: 'Play Local' }));
    expect(localClicks).toBe(1);

    expect(screen.getByLabelText('Share code')).toHaveValue('BZ-1234');
    await user.click(screen.getByRole('button', { name: 'Cancel Room' }));
    expect(cancelClicks).toBe(1);

    const roomCode = screen.getByLabelText('Room code');
    await user.type(roomCode, 'BZ-9910');
    expect(roomCode).toHaveValue('BZ-9910');
    await user.click(screen.getByRole('button', { name: 'Join Room' }));
    expect(joined).toEqual(['BZ-9910']);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('LobbyModeDialog.cases.tsx', import.meta.url)
      )
    ).toEqual(['closed']);
  });

  test('blocks online actions while keeping local practice available', async () => {
    const actions: string[] = [];
    renderGame(() => (
      <LobbyModeDialog
        findMatchDisabled
        maps={MAPS}
        maxVetoes={1}
        onCreatePrivateRoom={() => actions.push('create')}
        onFindMatch={() => actions.push('find')}
        onJoinPrivateRoom={() => actions.push('join')}
        onPlayLocal={() => actions.push('practice')}
        open
        privateDisabled
        selectedModes={['1x1']}
        vetoedMapIds={[]}
      />
    ));

    const user = setupUser();
    const find = screen.getByRole('button', { name: 'Find Match' });
    expect(find).toBeDisabled();
    await user.click(find);

    await user.click(screen.getByRole('tab', { name: 'Private' }));
    const create = screen.getByRole('button', { name: 'Create Room' });
    const join = screen.getByRole('button', { name: 'Join Room' });
    const code = screen.getByRole('textbox', { name: 'Room code' });
    expect(create).toBeDisabled();
    expect(join).toBeDisabled();
    expect(code).toBeDisabled();
    await user.click(create);
    await user.click(join);
    await user.click(screen.getByRole('button', { name: 'Play Local' }));
    expect(actions).toEqual(['practice']);
  });
});
