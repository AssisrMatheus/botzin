// spec: docs/specs/ui/pre-match.md#checks
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { screen, setupUser } from '@botzin/ui-testing/render';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { describe, expect, test } from 'bun:test';

import { renderGame } from '../../test-support.tsx';
import { LobbyPlayDock } from './LobbyPlayDock.tsx';

describe('LobbyPlayDock', () => {
  test('announces a service message while the queue is idle', () => {
    renderGame(() => (
      <LobbyPlayDock
        queue={{ state: 'idle', statusText: 'Matchmaking unavailable' }}
        selectedModes={['1x1']}
      />
    ));

    expect(screen.getByRole('status')).toHaveTextContent(
      'Matchmaking unavailable'
    );
    expect(screen.getByRole('button', { name: 'Find Match' })).toBeEnabled();
  });

  test('links the whole status line when it carries a link', () => {
    renderGame(() => (
      <LobbyPlayDock
        queue={{
          state: 'idle',
          statusHref: 'https://botzin.test/?match#r=room&s=secret',
          statusText: 'Return to your match in room room.'
        }}
        selectedModes={['1x1']}
      />
    ));

    expect(
      screen.getByRole('link', { name: 'Return to your match in room room.' })
    ).toHaveAttribute('href', 'https://botzin.test/?match#r=room&s=secret');
  });

  test('opens modes and starts matchmaking when modes are selected', async () => {
    let modesOpened = 0;
    let findClicks = 0;
    const view = renderGame(() => (
      <LobbyPlayDock
        onFindMatch={() => {
          findClicks += 1;
        }}
        onOpenModes={() => {
          modesOpened += 1;
        }}
        queue={{ state: 'idle' }}
        selectedModes={['1x1', '3x3']}
      />
    ));

    const user = setupUser();
    await user.click(screen.getByRole('button', { name: /1x1.*3x3/u }));
    await user.click(screen.getByRole('button', { name: 'Find Match' }));
    expect(modesOpened).toBe(1);
    expect(findClicks).toBe(1);
    await checkAccessibility(view.container);
  });

  test('disables Find Match when no modes are selected', () => {
    renderGame(() => (
      <LobbyPlayDock queue={{ state: 'idle' }} selectedModes={[]} />
    ));
    expect(screen.getByRole('button', { name: 'Find Match' })).toBeDisabled();
  });

  test('shows live queue status, formatted timer, and Cancel while searching', async () => {
    let cancelled = 0;
    const view = renderGame(() => (
      <LobbyPlayDock
        onCancelMatch={() => {
          cancelled += 1;
        }}
        queue={{
          elapsedSeconds: 65,
          state: 'searching',
          statusText: 'Waiting for 1 player'
        }}
        selectedModes={['2x2']}
      />
    ));

    expect(screen.getByText('Searching')).toBeInTheDocument();
    expect(screen.getByText('1:05')).toBeInTheDocument();
    expect(screen.getByText('Waiting for 1 player')).toBeInTheDocument();

    const user = setupUser();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cancelled).toBe(1);
    await checkAccessibility(view.container);
  });

  test('renders on the server without a DOM and mounts to the same markup', async () => {
    expect(
      await checkServerRendering(
        new URL('LobbyPlayDock.cases.tsx', import.meta.url)
      )
    ).toEqual(['idle', 'rejoin', 'searching']);
  });
});
