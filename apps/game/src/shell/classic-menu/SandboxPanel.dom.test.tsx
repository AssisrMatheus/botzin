// spec: docs/specs/game/scenes/match.md#sandbox-controls
import { render, setupUser } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';

import type { SandboxCommand, SandboxView } from '../sandbox-events.ts';

import { createGameBus } from '../game-bus.ts';
import { SandboxPanel } from './SandboxPanel.tsx';

test('the sandbox operator selects a real target and sends a typed request to the mounted match', async () => {
  const user = setupUser();
  const bus = createGameBus();
  const state: SandboxView = {
    botDefs: ['Bot01Shape'],
    bots: [{ id: 42, name: 'Guest (1)', position: [3, 6, 9], team: 2 }],
    clients: [{ id: 7, name: 'Guest' }],
    items: ['RepairItem'],
    status: 'Ready',
    weapons: ['AssaultPistol']
  };
  const sent: SandboxCommand[] = [];
  const off = bus.onEvent((event) => {
    if (event.type === 'sandbox/query')
      bus.emit({ type: 'sandbox/view', view: state });
    if (event.type === 'sandbox/command') sent.push(event.command);
  });
  const ui = render(() => <SandboxPanel bus={bus} />);
  try {
    await user.click(ui.getByRole('button', { name: 'Sandbox' }));
    await user.click(ui.getByRole('combobox', { name: 'Action' }));
    await user.click(ui.getByRole('option', { name: /Drop item/u }));
    await user.click(ui.getByRole('button', { name: 'Apply' }));
    expect(sent).toEqual([
      { item: 'RepairItem', kind: 'spawnItem', position: [3, 6, 9] }
    ]);
    await user.click(ui.getByRole('combobox', { name: 'Action' }));
    await user.click(ui.getByRole('option', { name: /Repeat player/u }));
    await user.click(ui.getByRole('button', { name: 'Apply' }));
    expect(sent.at(-1)).toEqual({ clientId: 7, kind: 'loopTurn' });
  } finally {
    off();
    ui.unmount();
  }
});
