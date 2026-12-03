import type { EventView } from '@botzin/snapshot/types';

import { expect, test } from 'bun:test';

import { m } from '../../../__generated__/paraglide/messages.js';
import {
  getLocale,
  setLocale
} from '../../../__generated__/paraglide/runtime.js';
import { killLine, killLines, selfLine } from './kill-lines.ts';

/** Resolves the selected key as the match HUD does. */
const render = (line: ReturnType<typeof killLine>): null | string =>
  line === null ? null : m[line.key](line);

const base = { amount: 50, killer: 'Ana', radius: true, victim: 'Beto' };

test('hazards pick the kill pair with an impulse client and the dead pair without (game.cs:888-912)', () => {
  expect(render(killLine({ ...base, damageType: 'DeepSpace' }))).toBe(
    'Ana sent Beto to space!'
  );
  expect(render(killLine({ ...base, damageType: 'Lava', killer: null }))).toBe(
    'Beto jumped on lava!'
  );
  expect(render(killLine({ ...base, damageType: 'DeepWater' }))).toBe(
    'Ana sent Beto to take a bath!'
  );
  expect(render(killLine({ ...base, damageType: 'AcidWater' }))).toBe(
    'Beto drank acid juice thanks to Ana !'
  );
  expect(render(killLine({ ...base, damageType: 'MissionArea' }))).toBe(
    'Beto bravely runs away!'
  );
  expect(render(killLine({ ...base, damageType: 'BoobyTrap' }))).toBe(
    'Beto received a greek gift!'
  );
});

test('the empty damage type of a KillTrigger without one names no hazard and has no killer: the suicide line (fxdata.cs:2446, game.cs:937-946)', () => {
  // Islands' trigger (`Islands.mis:836`) sets no `damageType`, so `Damage` gets "" and `lastDmg[client]` is "0".
  expect(killLine({ ...base, damageType: '', killer: null })).toBeNull();
  expect(render(selfLine('Beto', false, 99))).toBe(
    'Beto becomes bored with life!'
  );
});

test('a credited kill picks Common, Dual, Radius or BullsEye (game.cs:918-932)', () => {
  expect(render(killLine({ ...base, amount: 19, damageType: 'Shell' }))).toBe(
    'Ana killed Beto with a blow.'
  );
  expect(
    render(killLine({ ...base, damageType: 'DualCannonProjectile' }))
  ).toBe('Ana overpowered but won against Beto');
  expect(render(killLine({ ...base, damageType: 'Shell' }))).toBe(
    'Beto was shot down by Ana'
  );
  expect(
    render(killLine({ ...base, damageType: 'Shell', radius: false }))
  ).toBe('Ana bulls eye on Beto');
  expect(killLine({ ...base, damageType: 'Shell', killer: null })).toBeNull();
});

test('self-kill rolls above 50 for the first line, suicide has its own (game.cs:937-946)', () => {
  expect(render(selfLine('Ana', true, 51))).toBe(
    'Ana played with the wrong toys!'
  );
  expect(render(selfLine('Ana', true, 50))).toBe(
    'Ana have no notion of power!'
  );
  expect(render(selfLine('Ana', false, 0))).toBe(
    'Ana becomes bored with life!'
  );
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

  expect(lines.map(render)).toEqual([
    'Beto was shot down by Ana',
    'Ana bulls eye on Beto',
    'Ana played with the wrong toys!',
    'Ana becomes bored with life!'
  ]);
});

test('an environment death outside the hazard types ignores the pusher: Islands water prints the suicide line (game.cs:880-881, :946)', () => {
  /** An event view. */
  const view = (event: EventView['event'], id: number): EventView => ({
    confirmed: true,
    event,
    id,
    tick: 1
  });
  const room = {
    /** The client's name, or none. */
    clientName: (client: number) => (client === 0 ? 'Ana' : 'Beto')
  };
  /** An environment hit of `damageType` on bot 1, then its death credited to the pusher Ana. */
  const death = (damageType: string, id: number) => [
    view(
      {
        amount: 9999,
        botId: 1,
        damageKind: 'environment',
        damageType,
        kind: 'damaged'
      },
      id
    ),
    view({ botId: 1, killerClient: 0, kind: 'killed', victimClient: 1 }, id + 1)
  ];

  expect(
    killLines(
      [...death('', 1), ...death('DeepWater', 3), ...death('MissionArea', 5)],
      room,
      () => 99
    ).map(render)
  ).toEqual([
    'Beto becomes bored with life!',
    'Ana sent Beto to take a bath!',
    'Beto bravely runs away!'
  ]);
});

// spec: docs/specs/game/i18n.md#messages
test('the same drowning announcement resolves on each client in its page language', async () => {
  const line = killLine({
    ...base,
    damageType: 'DeepWater',
    killer: null,
    victim: 'Adow'
  });
  expect(line?.key).toBe('MsgGameDeadWaterMsg');
  const previous = getLocale();
  try {
    await setLocale('pt-BR', { reload: false });
    expect(render(line)).toBe(
      'Adow se esqueceu que a pressão aumenta com a profundidade!'
    );
    expect(
      render(killLine({ ...base, damageType: 'Shell', radius: false }))
    ).toBe('Beto tomou uma direta de Ana');
    await setLocale('en', { reload: false });
    expect(render(line)).toBe(
      'Adow forgot that the pressure increases with depth!'
    );
  } finally {
    await setLocale(previous, { reload: false });
  }
});
