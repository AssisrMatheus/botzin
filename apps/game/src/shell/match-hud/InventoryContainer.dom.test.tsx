// spec: docs/specs/ui/hud.md#inventory
// INV-UI-001
// The inventory container on a real bus: the tray's slots, hidden while the bot is not controlled, and the weapon's
// name shown for the hold `weapon/name-shown` gives; the DOM is read at the start, the middle and the end of it.
import { flush, screen } from '@botzin/ui-testing/render';
import { advanceTweens } from '@botzin/ui-testing/time';
import { describe, expect, test } from 'bun:test';

import { busInMatch, matchAt, renderHud } from './hud-test-support.tsx';
import { InventoryContainer } from './InventoryContainer.tsx';

describe('InventoryContainer', () => {
  test('the tray named by the localized description; hidden in flight; the mounted slot follows the tray', () => {
    const bus = busInMatch();
    renderHud(() => <InventoryContainer bus={bus} />);
    expect(
      screen.getByRole('group', { name: 'G1 SINGLE CANNON' })
    ).toHaveTextContent('1100');
    bus.dispatch({
      match: matchAt({
        tray: [{ ammo: 99, item: 'SingleCannon', mounted: true }]
      }),
      type: 'match/update'
    });
    flush();
    expect(
      screen.getByRole('group', { name: 'G1 SINGLE CANNON' })
    ).toHaveAttribute('data-mounted', '');
    bus.dispatch({ match: matchAt({ phase: 'flying' }), type: 'match/update' });
    flush();
    expect(screen.queryAllByRole('group')).toHaveLength(0);
  });

  // spec: docs/specs/game/cpu-players.md#in-the-match-shell
  test("in a local match with a CPU, the tray hides on the CPU's turn and shows again on the person's", () => {
    const bus = busInMatch();
    bus.dispatch({ seats: [0], type: 'match/local-seats' });
    renderHud(() => <InventoryContainer bus={bus} />);
    bus.dispatch({ match: matchAt({ turnClient: 1 }), type: 'match/update' });
    flush();
    expect(screen.queryAllByRole('group')).toHaveLength(0);
    bus.dispatch({ match: matchAt({ turnClient: 0 }), type: 'match/update' });
    flush();
    expect(
      screen.getByRole('group', { name: 'G1 SINGLE CANNON' })
    ).toBeInTheDocument();
  });

  test('a CPU-only audience sees the active tray without controlling a seat', () => {
    const bus = busInMatch();
    bus.dispatch({ seats: [], type: 'match/local-seats' });
    renderHud(() => <InventoryContainer bus={bus} />);
    expect(
      screen.getByRole('group', { name: 'G1 SINGLE CANNON' })
    ).toBeInTheDocument();
  });

  test('the weapon name shows for its hold, then hides', () => {
    const bus = busInMatch();
    renderHud(() => <InventoryContainer bus={bus} />);
    bus.emit({
      holdMs: 2000,
      type: 'weapon/name-shown',
      weapon: 'SingleCannon'
    });
    flush();
    const name = screen
      .getByRole('list', { name: 'Weapons' })
      .parentElement?.querySelector<HTMLElement>('[data-weapon-name]');
    if (name === null || name === undefined) throw new Error('no name');
    expect(name).toHaveTextContent('G1 SINGLE CANNON');
    expect(name.style.opacity).toBe('1');
    advanceTweens(1);
    advanceTweens(1000);
    expect(name.style.opacity).toBe('1');
    advanceTweens(1000);
    expect(name.style.opacity).toBe('0');
  });
});
