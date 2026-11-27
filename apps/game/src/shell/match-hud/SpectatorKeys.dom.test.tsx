// spec: docs/specs/networking/classic-directory.md#live-spectators
// The spectator's key list follows the bus and speaks the page's language; it is absent for a player.
import { flush, render, screen } from '@botzin/ui-testing/render';
import { describe, expect, test } from 'bun:test';

import { createGameBus } from '../game-bus.ts';
import { SpectatorKeys } from './SpectatorKeys.tsx';

describe('SpectatorKeys', () => {
  test('shows nothing for a player; lists the keys with their state for a spectator', () => {
    const bus = createGameBus();
    const view = render(() => <SpectatorKeys bus={bus} />);
    expect(screen.queryByRole('list')).toBeNull();
    bus.dispatch({
      spectator: { freeCamera: false, trajectory: true },
      type: 'spectator/view'
    });
    flush();
    const list = screen.getByRole('list', { name: 'Spectator keys' });
    expect(list).toHaveTextContent('Free camera: off');
    expect(list).toHaveTextContent('Trajectory preview: on');
    expect(list).not.toHaveTextContent('Shift');
    bus.dispatch({
      spectator: { freeCamera: true, trajectory: false },
      type: 'spectator/view'
    });
    flush();
    expect(list).toHaveTextContent('Free camera: on');
    expect(list).toHaveTextContent('Trajectory preview: off');
    expect(list).toHaveTextContent('Shift');
    view.unmount();
  });
});
