// spec: docs/specs/game/scenes/match.md#params
import { contentKeys } from '@botzin/snapshot/snapshot';
import { describe, expect, test } from 'bun:test';

import content from '../../../../../../packages/game-schema/fixtures/content.mvp.json';
import { createFrameReader } from './frame-reader.ts';
import { createInputSource } from './input-source.ts';
import { clientIdsOf, hotSeatSetup, isRoster } from './match-setup.ts';
import { createFireScript } from './scripted-inputs.ts';
import { loadSimWasm } from './sim-wasm.ts';
import { createTickDriver } from './tick-driver.ts';

/**
 * One kit of the MVP content, named or not.
 * @param team the kit's team
 * @param name the room nickname, or absent
 * @returns the roster entry
 */
const kit = (team: number, name?: string) => ({
  attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
  botDef: 'Bot01Shape',
  items: ['SingleCannon'],
  team,
  ...(name === undefined ? {} : { name })
});

/** The setup document's clients for a roster, with every other choice at its default. */
const clientsOf = (roster?: Parameters<typeof hotSeatSetup>[8]) =>
  hotSeatSetup(
    'world_1',
    [2, 3],
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    roster
  ).clients;

describe('hotSeatSetup', () => {
  test('a named roster gives each client its room nickname, in connection order', () => {
    expect(
      clientsOf([kit(1, 'Guest-54529e'), kit(2, 'Visitante-2cc232')]).map(
        ({ id, isAdmin, name }) => ({ id, isAdmin, name })
      )
    ).toEqual([
      { id: 0, isAdmin: true, name: 'Guest-54529e' },
      { id: 1, isAdmin: false, name: 'Visitante-2cc232' }
    ]);
  });

  test('larger rosters keep client ids in connection order, not team order', () => {
    for (const size of [3, 8, 10]) {
      const roster = Array.from({ length: size }, (_, index) =>
        kit(index % 2 === 0 ? 1 : 2, `Guest-${String(index)}`)
      );
      expect(isRoster(roster)).toBe(true);
      expect(
        clientsOf(roster).map(({ id, name, team }) => ({ id, name, team }))
      ).toEqual(roster.map(({ name, team }, id) => ({ id, name, team })));
    }
    expect(
      isRoster(Array.from({ length: 6 }, () => kit(1)).concat([kit(2)]))
    ).toBe(false);
  });

  test('an unnamed roster and the direct match send no name (the sim keeps Player, Player.1)', () => {
    for (const clients of [clientsOf([kit(1), kit(2)]), clientsOf()])
      for (const client of clients) expect(client).not.toHaveProperty('name');
  });

  // spec: docs/specs/game/cpu-players.md#rooms
  test('a CPU seat carries its difficulty and no attributes, after the players', () => {
    const cpu = { ...kit(2, 'CPU 1 (Pro)'), cpu: 'pro' as const };
    const roster = [kit(1, 'Host'), cpu];
    expect(isRoster(roster)).toBe(true);
    expect(isRoster([kit(1), { ...kit(2), cpu: 'expert' }])).toBe(false);
    expect(clientsOf(roster)[1]).toEqual({
      botDef: 'Bot01Shape',
      cpu: 'pro',
      id: 1,
      isAdmin: false,
      items: ['SingleCannon'],
      name: 'CPU 1 (Pro)',
      team: 2
    });
    expect(clientsOf(roster)[0]).not.toHaveProperty('cpu');
  });

  // spec: docs/specs/game/scenes/match.md#params
  test('a one-seat classic room roster produces one client on its chosen team while one bot key still equips two hot-seat clients', () => {
    const solo = [kit(2, 'SoloPilot')];
    expect(isRoster(solo)).toBe(true);
    expect(isRoster([kit(1)])).toBe(true);
    expect(isRoster([kit(1, '')])).toBe(false);
    expect(clientsOf(solo)).toEqual([
      {
        botDef: 'Bot01Shape',
        id: 0,
        isAdmin: true,
        items: ['SingleCannon'],
        name: 'SoloPilot',
        team: 2
      }
    ]);
    expect(
      clientsOf(['Bot01Shape']).map(({ botDef, id, team }) => ({
        botDef,
        id,
        team
      }))
    ).toEqual([
      { botDef: 'Bot01Shape', id: 0, team: 1 },
      { botDef: 'Bot01Shape', id: 1, team: 2 }
    ]);
  });
});

// Built by `pnpm build` of `@botzin/sim` (`rust-gate build-wasm`); the app's `test` task depends on `^build`.
const WASM = new URL(
  '../../../../../../packages/sim/dist/botzin_sim.wasm',
  import.meta.url
);
const CELLS = 256 * 256;
// The synthetic terrain is at zero, so the spawns start at ground level too (as `tick-driver.test.ts`).
const CONTENT = JSON.stringify({
  ...content,
  maps: {
    ...content.maps,
    world_1: {
      ...content.maps.world_1,
      spawns: content.maps.world_1.spawns.map((spawn) => ({
        ...spawn,
        position: [spawn.position[0], spawn.position[1], 0]
      }))
    }
  }
});

/** A flat `.ter` v3 file: every height 0, one material (the same synthetic file as the Rust tests). */
const flatTerrain = () => {
  const bytes = new Uint8Array(1 + CELLS * 2 + CELLS + 11 + CELLS + 8);

  bytes[0] = 3;
  bytes.fill(0x80, 1 + CELLS * 2, 1 + CELLS * 3);
  bytes.set([3, 114, 111, 99], 1 + CELLS * 3);
  bytes.fill(255, 1 + CELLS * 3 + 11, 1 + CELLS * 4 + 11);

  return bytes;
};

/**
 * The score names and bot names the built sim reports at tick 0 for a roster.
 * @param roster the room roster, or absent for the direct match
 * @param botsPerPlayer the number of controlled bots per client
 * @returns the player list names and the sorted bot names
 */
const namesInTheSim = async (
  roster?: Parameters<typeof hotSeatSetup>[8],
  botsPerPlayer = 1
) => {
  const module = await loadSimWasm(await Bun.file(WASM).arrayBuffer());
  if (module instanceof Error) throw module;
  const session = module.createSession({
    content: CONTENT,
    setup: JSON.stringify(
      hotSeatSetup(
        'world_1',
        [2, 3],
        botsPerPlayer,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        roster
      )
    ),
    terrain: flatTerrain()
  });
  if (session instanceof Error) throw session;
  try {
    const snapshot = session.frame(
      0,
      createFrameReader(contentKeys(content)).read
    );
    if (snapshot instanceof Error) throw snapshot;
    return {
      bots: snapshot.entities.map((entity) => entity.name).sort(),
      scores: snapshot.hud.clients.map((line) => line.name)
    };
  } finally {
    session.free();
  }
};

describe('the built simulation', () => {
  test('plays a named roster under the room nicknames: score lines and nameplates', async () => {
    expect(
      await namesInTheSim([kit(1, 'Guest-54529e'), kit(2, 'Visitante-2cc232')])
    ).toEqual({
      bots: ['Guest-54529e (1)', 'Visitante-2cc232 (1)'],
      scores: ['Guest-54529e', 'Visitante-2cc232']
    });
  });

  test('reads every score and bot name from a full ten-seat match', async () => {
    const roster = Array.from({ length: 10 }, (_, index) =>
      kit(index % 2 === 0 ? 1 : 2, 'Guest-' + String(index))
    );
    const names = await namesInTheSim(roster, 2);
    expect(names.scores).toEqual(roster.map(({ name }) => String(name)));
    expect(names.bots).toEqual(
      roster
        .flatMap(({ name }) => [String(name) + ' (1)', String(name) + ' (2)'])
        .sort()
    );
  });

  test('keeps the offline names for a direct match', async () => {
    expect((await namesInTheSim()).scores).toEqual(['Player', 'Player.1']);
  });

  // spec: docs/specs/game/scenes/match.md#params
  test('a one-seat classic room roster is playable through active turn, shot and next turn without ending on zero opponents', async () => {
    const solo = [kit(2, 'SoloPilot')];
    expect(await namesInTheSim(solo, 2)).toEqual({
      bots: ['SoloPilot (1)', 'SoloPilot (2)'],
      scores: ['SoloPilot']
    });

    const module = await loadSimWasm(await Bun.file(WASM).arrayBuffer());
    if (module instanceof Error) throw module;
    const setup = hotSeatSetup(
      'world_1',
      [2, 3],
      1,
      1,
      undefined,
      undefined,
      15_000,
      true,
      solo
    );
    const session = module.createSession({
      content: CONTENT,
      setup: JSON.stringify(setup),
      terrain: flatTerrain()
    });
    if (session instanceof Error) throw session;
    try {
      const phases: string[] = [];
      const turns = new Set<number>();
      let sawActiveClientZero = false;
      const driver = createTickDriver({
        inputs: createInputSource({
          clientIds: clientIdsOf(setup),
          script: createFireScript({ holdTicks: 10, shots: 1 })
        }),
        keys: contentKeys(content),
        /** Tracks turn progression across the first shot into the solo owner's second turn. */
        onTick: ({ snapshot }) => {
          if (phases.at(-1) !== snapshot.hud.phase)
            phases.push(snapshot.hud.phase);
          if (snapshot.hud.turnNum > 0) turns.add(snapshot.hud.turnNum);
          if (snapshot.hud.phase === 'active' && snapshot.hud.turnClient === 0)
            sawActiveClientZero = true;
        },
        session
      });

      for (let frame = 0; frame < 2000 && phases.length < 8; frame += 1) {
        const result = driver.advance(session.tickMs);
        if (result instanceof Error) throw result;
      }

      const latest = driver.latest();
      if (latest instanceof Error) throw latest;
      expect(sawActiveClientZero).toBe(true);
      expect(phases).toEqual([
        'pending',
        'starting',
        'active',
        'releasing',
        'flying',
        'ending',
        'starting',
        'active'
      ]);
      expect(turns.has(1)).toBe(true);
      expect(turns.has(2)).toBe(true);
      expect(latest.hud.phase).toBe('active');
      expect(latest.hud.turnClient).toBe(0);
      expect(latest.hud.clients).toHaveLength(1);
      expect(latest.hud.clients[0]).toMatchObject({
        id: 0,
        name: 'SoloPilot',
        team: 2
      });
    } finally {
      session.free();
    }
  });

  // spec: docs/specs/game/player-attributes.md#validation
  test('INV-NET-008 each client carries its attributes: the local allocation on seat 0, the default for bots, the roster entry for room players, and an invalid allocation is refused', () => {
    const own = { dx: 50, ht: 100, iq: 50, st: 200 };
    const dflt = { dx: 100, ht: 100, iq: 100, st: 100 };
    const local = hotSeatSetup(
      'world_1',
      [1, 2],
      1,
      1,
      undefined,
      undefined,
      undefined,
      undefined,
      ['Bot01Shape', 'Bot01Shape'],
      own
    );
    // The default allocation is left out of the document: the sim applies it when the key is absent (T-506).
    expect(local.clients.map((c) => c.attributes)).toEqual([own, undefined]);
    const room = [{ ...kit(1), attributes: own }, kit(2)];
    expect(clientsOf(room).map((c) => c.attributes)).toEqual([own, undefined]);
    expect(clientsOf([kit(1), kit(2)])[0]).not.toHaveProperty('attributes');
    expect(dflt).toEqual({ dx: 100, ht: 100, iq: 100, st: 100 });
    expect(isRoster([{ ...kit(1), attributes: { ...own, st: 400 } }])).toBe(
      false
    );
    expect(() =>
      hotSeatSetup(
        'world_1',
        [1, 2],
        1,
        1,
        undefined,
        undefined,
        undefined,
        undefined,
        ['Bot01Shape'],
        { dx: 0, ht: 0, iq: 0, st: 400 }
      )
    ).toThrow();
  });
});

test('local sessions on one WASM instance own and release their CPU tuning', async () => {
  const module = await loadSimWasm(await Bun.file(WASM).arrayBuffer());
  if (module instanceof Error) throw module;
  /** Starts another local session on this instance. */
  const open = () => {
    const session = module.createSession({
      content: CONTENT,
      setup: JSON.stringify(hotSeatSetup('world_1', [2, 3])),
      terrain: flatTerrain()
    });
    if (session instanceof Error) throw session;
    return session;
  };
  const first = open();
  const second = open();
  try {
    const defaults = second.cpuTuning.read();
    const tables = JSON.parse(defaults) as { pro: { aimError: number } };
    tables.pro.aimError = 0.01;
    expect(first.cpuTuning.write(JSON.stringify(tables))).toBe(0);
    expect(JSON.parse(first.cpuTuning.read())).toEqual(tables);
    expect(second.cpuTuning.read()).toBe(defaults);
  } finally {
    first.free();
  }
  const third = open();
  try {
    expect(third.cpuTuning.read()).toBe(second.cpuTuning.read());
  } finally {
    second.free();
    third.free();
  }
});
