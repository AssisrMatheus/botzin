// T-183: the simulation debug commands send the schema's `DebugCommand` JSON through the match seam and refuse bad arguments.
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { describe, expect, test } from 'bun:test';

import { createSimCommands } from './sim-commands.ts';

/** A snapshot with one bot at (10, 20, 30). */
const snapshot = {
  entities: [
    {
      curr: { pitch: 0, position: [10, 20, 30], yaw: 0 },
      id: 7,
      kind: 'bot',
      life: 'alive',
      team: 2
    }
  ]
} as unknown as RenderSnapshot;

/** Commands over a seam that records what was sent. */
const setup = (refuse?: string) => {
  const sent: unknown[] = [];
  const commands = createSimCommands({
    /** Records the command. */
    simDebug: (json) => {
      sent.push(JSON.parse(json));

      return refuse;
    },
    /** The fixed snapshot. */
    snapshot: () => snapshot
  });

  return { commands, sent };
};

describe('window.botzin.sim', () => {
  test('placeBot, spawnItem, kill and destroy send DebugCommand JSON', () => {
    const { commands, sent } = setup();

    expect(commands.placeBot(7, [1, 2, 3])).toBe('queued');
    expect(commands.spawnItem('BoobyTrap', [4, 5, 6])).toBe('queued');
    expect(commands.kill(7)).toBe('queued');
    expect(commands.destroy(7)).toBe('queued');
    expect(sent).toEqual([
      { botId: 7, kind: 'placeBot', position: [1, 2, 3] },
      { item: 'BoobyTrap', kind: 'spawnItem', position: [4, 5, 6] },
      { botId: 7, destroy: false, kind: 'kill' },
      { botId: 7, destroy: true, kind: 'kill' }
    ]);
  });

  test('spawnItemNear puts the item at the bot position plus the offset, and refuses a missing bot', () => {
    const { commands, sent } = setup();

    expect(commands.spawnItemNear(7, 'BoobyTrap')).toBe('queued');
    expect(commands.spawnItemNear(7, 'BoobyTrap', [0, 2, -1])).toBe('queued');
    expect(commands.spawnItemNear(8, 'BoobyTrap')).toBe('no bot 8');
    expect(sent).toEqual([
      { item: 'BoobyTrap', kind: 'spawnItem', position: [13, 20, 30] },
      { item: 'BoobyTrap', kind: 'spawnItem', position: [10, 22, 29] }
    ]);
  });

  test('a bad point is refused before anything is sent, and the module refusal is returned', () => {
    const { commands, sent } = setup('no local match');

    expect(commands.placeBot(7, [1, 2])).toContain('[x, y, z]');
    expect(commands.spawnItem('BoobyTrap', [Number.NaN, 0, 0])).toContain(
      'finite'
    );
    expect(sent).toEqual([]);
    expect(commands.kill(7)).toBe('no local match');
  });

  test('bots lists id, client, life and position', () => {
    const { commands } = setup();

    expect(commands.bots()).toEqual([
      { client: 1, id: 7, life: 'alive', position: [10, 20, 30] }
    ]);
  });
});
