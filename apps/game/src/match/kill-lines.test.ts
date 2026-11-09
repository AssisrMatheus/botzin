import type { EventView } from '@botzin/snapshot/types';

import { expect, test } from 'bun:test';

import { killLine, killLines, selfLine } from './kill-lines.ts';

const base = { amount: 50, killer: 'Ana', radius: true, victim: 'Beto' };

test('hazards pick the kill pair with an impulse client and the dead pair without (game.cs:888-912)', () => {
  expect(killLine({ ...base, damageType: 'DeepSpace' })).toBe(
    'Ana sent Beto to space!'
  );
  expect(killLine({ ...base, damageType: 'Lava', killer: null })).toBe(
    'Beto jumped on lava!'
  );
  expect(killLine({ ...base, damageType: 'DeepWater' })).toBe(
    'Ana sent Beto to take a bath!'
  );
  expect(killLine({ ...base, damageType: 'AcidWater' })).toBe(
    'Beto drank acid juice thanks to Ana !'
  );
  expect(killLine({ ...base, damageType: 'MissionArea' })).toBe(
    'Beto bravely runs away!'
  );
  expect(killLine({ ...base, damageType: 'BoobyTrap' })).toBe(
    'Beto received a greek gift!'
  );
});

test('a credited kill picks Common, Dual, Radius or BullsEye (game.cs:918-932)', () => {
  expect(killLine({ ...base, amount: 19, damageType: 'Shell' })).toBe(
    'Ana killed Beto with a blow.'
  );
  expect(killLine({ ...base, damageType: 'DualCannonProjectile' })).toBe(
    'Ana overpowered but won against Beto'
  );
  expect(killLine({ ...base, damageType: 'Shell' })).toBe(
    'Beto was shot down by Ana'
  );
  expect(killLine({ ...base, damageType: 'Shell', radius: false })).toBe(
    'Ana bulls eye on Beto'
  );
  expect(killLine({ ...base, damageType: 'Shell', killer: null })).toBeNull();
});

test('self-kill rolls above 50 for the first line, suicide has its own (game.cs:937-946)', () => {
  expect(selfLine('Ana', true, 51)).toBe('Ana played with the wrong toys!');
  expect(selfLine('Ana', true, 50)).toBe('Ana have no notion of power!');
  expect(selfLine('Ana', false, 0)).toBe('Ana becomes bored with life!');
});

test('killed events pair with the bot damage and become lines; unknown kind or victim prints nothing', () => {
  /** An event view. */
  const view = (event: EventView['event'], id: number): EventView => ({
    confirmed: true,
    event,
    id,
    tick: 1
  });
  /** The room's two clients. */
  const room = {
    /** The client's name, or none. */
    clientName: (client: number) =>
      client === 0 ? 'Ana' : client === 1 ? 'Beto' : undefined
  };
  /** A damage event. */
  const hit = (botId: number, damageKind: 'direct' | 'radius', id: number) =>
    view(
      { amount: 30, botId, damageKind, damageType: 'Shell', kind: 'damaged' },
      id
    );
  const lines = killLines(
    [
      hit(1, 'radius', 1),
      view({ botId: 1, killerClient: 0, kind: 'killed', victimClient: 1 }, 2),
      hit(1, 'direct', 3),
      view({ botId: 1, killerClient: 0, kind: 'killed', victimClient: 1 }, 4),
      hit(0, 'direct', 5),
      view({ botId: 0, killerClient: 0, kind: 'killed', victimClient: 0 }, 6),
      hit(0, 'direct', 7),
      view(
        { botId: 0, killerClient: null, kind: 'killed', victimClient: 0 },
        8
      ),
      view({ botId: 9, killerClient: 0, kind: 'killed', victimClient: 1 }, 9),
      hit(2, 'direct', 10),
      view(
        { botId: 2, killerClient: 0, kind: 'killed', victimClient: null },
        11
      ),
      hit(3, 'direct', 12),
      view({ botId: 3, killerClient: 7, kind: 'killed', victimClient: 1 }, 13)
    ],
    room,
    () => 99
  );

  expect(lines).toEqual([
    'Beto was shot down by Ana',
    'Ana bulls eye on Beto',
    'Ana played with the wrong toys!',
    'Ana becomes bored with life!'
  ]);
});
