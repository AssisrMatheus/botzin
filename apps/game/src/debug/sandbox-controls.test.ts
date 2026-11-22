// INV-LEVERS-002. Console calls go through the same local debug seam as Inspector actions.
import { expect, test } from 'bun:test';

import { createSandboxControls } from './sandbox-controls.ts';

test('encodes every sandbox action and returns the session refusal unchanged', () => {
  const sent: unknown[] = [];
  const controls = createSandboxControls({
    content: {
      bots: { Kiwi: { name: 'Scout' } },
      fieldItems: { defs: { Trap: {} } },
      weapons: { Mortar: {} }
    },
    /** Records the exact simulation command as the bridge sees it. */
    simDebug: (json) => {
      sent.push(JSON.parse(json));
      return sent.length === 7 ? 'Refused by local session' : undefined;
    },
    /** Simulates the first frame still loading. */
    snapshot: () => undefined
  });
  const { commands } = controls;
  expect(commands.state()).toMatchObject({
    botDefs: { 'Scout (Kiwi)': 'Kiwi' },
    bots: [],
    clients: [],
    items: { Trap: 'Trap' },
    weapons: { Mortar: 'Mortar' }
  });
  expect(commands.addBot(2, 'Kiwi')).toBe('queued');
  commands.killBot(2, 9);
  commands.giveWeapon(9, 'Mortar');
  expect(commands.spawnItem('Trap', [0, Number.NaN, 0])).toContain('finite');
  commands.spawnItem('Trap', [1, 2, 3]);
  commands.forceTurn(0);
  commands.loopTurn(1);
  expect(commands.loopTurn(null)).toBe('Refused by local session');
  expect(commands.state().status).toBe('Refused by local session');
  expect(sent).toEqual([
    { botDef: 'Kiwi', kind: 'addBot', team: 2 },
    { botId: 9, kind: 'killBot', team: 2 },
    { botId: 9, kind: 'giveWeapon', weapon: 'Mortar' },
    { item: 'Trap', kind: 'spawnItem', position: [1, 2, 3] },
    { clientId: 0, kind: 'forceTurn' },
    { clientId: 1, kind: 'loopTurn' },
    { clientId: null, kind: 'loopTurn' }
  ]);
  controls.dispose();
  controls.dispose();
  expect(commands.loopTurn(1)).toBe('Sandbox closed');
  expect(commands.spawnItem('Trap', [])).toBe('Sandbox closed');
  expect(sent).toHaveLength(7);
});

test('reads each completed tick outcome once and resets its sequence on session restart', () => {
  let outcome: null | { applied: boolean; message: string; sequence: number } =
    { applied: true, message: 'Previous command', sequence: 1 };
  const { commands, dispose } = createSandboxControls({
    content: {},
    /** Returns the current session's latest tick result. */
    debugOutcome: () => outcome,
    /** Accepts the command for the next tick. */
    simDebug: () => undefined,
    /** Provides no render state during restart. */
    snapshot: () => undefined
  });
  expect(commands.state().status).toBe('Ready');
  expect(commands.forceTurn(0)).toBe('queued');
  expect(commands.state().status).toBe('queued');
  outcome = { applied: false, message: 'No living bot', sequence: 2 };
  expect(commands.state().status).toBe('No living bot');
  outcome = null;
  commands.state();
  commands.addBot(1, 'Scout');
  outcome = { applied: true, message: 'Added Scout', sequence: 1 };
  expect(commands.state().status).toBe('Added Scout');
  dispose();
  expect(commands.state().status).toBe('Sandbox closed');
});
