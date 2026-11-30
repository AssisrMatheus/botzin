import {
  createRoomCredentials,
  formatRoomFragment
} from '@botzin/transport/room-url';
import { describe, expect, test } from 'bun:test';

import type { ResolveContext } from '../../engine/scenes/scene-definition.ts';
import type { MatchParams } from '../params.ts';

import {
  VersionMismatchError,
  type Versions
} from '../../engine/versions/versions.ts';
import { configuredRelayUrl } from './net/select-transport.ts';
import {
  type MatchCapabilities,
  type MatchData,
  MatchInputError,
  planMatchTransport,
  readMatchParams,
  resolveMatch,
  type TransportPlan,
  type TransportRequest
} from './resolve.ts';
import { type Scenario, ScenarioError } from './sim/scenario.ts';

const VERSIONS: Versions = { assets: 'dev', client: 'dev', sim: 'dev' };

const PARAMS: MatchParams = {
  debug: {
    aim: false,
    camera: null,
    clock: 'real',
    fogStart: null,
    fullTerrain: false,
    idle: 0,
    inspector: false,
    interiorHazeOnly: false,
    labels: false,
    lagJitterMs: 0,
    lagLoss: 0,
    lagMs: 0,
    leak: null,
    performance: false,
    pose: null,
    preset: null,
    script: false,
    shots: 1,
    skyCloudPreview: 0
  },
  map: 'world_1',
  room: null,
  setup: {
    botsPerPlayer: 1,
    difficulty: 'novice',
    items: ['SingleCannon'],
    scenario: null,
    seed: [2, 3]
  },
  versions: VERSIONS
};

const FACING: Scenario = {
  bots: [
    { client: 0, position: [-20, -300, 40], yaw: -1.5707964 },
    { client: 1, lookAtClient: 0, position: [20, -300, 40] }
  ],
  round: 3,
  wind: { direction: [1, 0], speed: 0 }
};

/** A transport plan that connects nothing. */
const PLAN = {
  /** Never called: `resolve` only decides. */
  connect: () => {
    throw new Error('resolve must not connect');
  }
} as unknown as TransportPlan;

/** Every relay a context was asked to plan a transport for, in order. */
const planned: TransportRequest[] = [];

/** A resolve context whose scenario fetch and transport plan record what they were asked for. */
const contextOf = (
  fetched: { signal: AbortSignal; url: string }[] = [],
  text = JSON.stringify(FACING),
  versions: Pick<Versions, 'assets' | 'client'> = VERSIONS
): ResolveContext<MatchCapabilities> => ({
  /** Records the request and answers with `text`. */
  fetchText: (url, signal) => {
    fetched.push({ signal, url });

    return Promise.resolve(text);
  },
  /** Records the relay it was asked for; a relay that is not `wss://` is the configuration error. */
  planTransport: (request) => {
    planned.push(request);

    return request.relay?.startsWith('ws://') === true
      ? new Error('relay must be wss://')
      : PLAN;
  },
  sandboxEnabled: true,
  signal: new AbortController().signal,
  versions
});

/** `PARAMS` with one part replaced, as untrusted input. */
const withPart = (part: Readonly<Record<string, unknown>>): unknown => ({
  ...PARAMS,
  ...part
});

/** Resolves and expects data. */
const resolved = async (input: unknown): Promise<MatchData> => {
  const data = await resolveMatch(contextOf(), input);

  if (data instanceof Error) {
    throw data;
  }

  return data;
};

// spec: docs/specs/game/scenes/match.md#resolve
describe('resolveMatch: valid input', () => {
  test('only an explicitly started sandbox receives the privileged setup', async () => {
    expect((await resolved(PARAMS)).setup.type).toBeUndefined();
    expect((await resolved(withPart({ type: 'sandbox' }))).setup.type).toBe(
      'sandbox'
    );
    expect(
      await resolveMatch(
        { ...contextOf(), sandboxEnabled: false },
        withPart({ type: 'sandbox' })
      )
    ).toBeInstanceOf(MatchInputError);
    for (const part of [
      { debug: { ...PARAMS.debug, devScene: { kind: 'sink' } } }
    ]) {
      expect(
        await resolveMatch(contextOf(), withPart({ ...part, type: 'sandbox' }))
      ).toBeInstanceOf(MatchInputError);
    }
  });

  // spec: docs/specs/game/scenes/match.md#sandbox-controls
  test('a room the directory started as a sandbox gives both peers a sandbox setup over the planned transport', async () => {
    for (const room of [
      { fragment: '', host: true, relay: null },
      {
        fragment: formatRoomFragment(createRoomCredentials()),
        host: false,
        relay: null
      }
    ]) {
      const data = await resolved(withPart({ room, type: 'sandbox' }));

      expect(data.setup.type).toBe('sandbox');
      expect(data.room.kind).toBe(room.host ? 'host' : 'join');
      expect(data.transport).toBe(PLAN);
      expect(
        await resolveMatch(
          { ...contextOf(), sandboxEnabled: false },
          withPart({ room, type: 'sandbox' })
        )
      ).toMatchObject({ setup: { type: 'sandbox' }, transport: PLAN });
    }
    expect(
      await resolveMatch(
        { ...contextOf(), sandboxEnabled: false },
        withPart({
          room: { fragment: '', host: false, relay: null },
          type: 'sandbox'
        })
      )
    ).toBeInstanceOf(MatchInputError);
    // The same room without the type is an ordinary match: no peer can turn it into a sandbox later.
    expect(
      (
        await resolved(
          withPart({ room: { fragment: '', host: true, relay: null } })
        )
      ).setup.type
    ).toBeUndefined();
  });

  test('params resolve to a local match with the setup the sim starts from', async () => {
    const data = await resolved(PARAMS);

    expect(data.params).toEqual(PARAMS);
    expect(data.room).toEqual({ kind: 'local' });
    expect(data.transport).toBeUndefined();
    expect(data.setup.mapId).toBe('world_1');
    expect(data.setup.seed).toEqual([2, 3]);
    expect(data.setup.settings).toMatchObject({
      missionType: 1,
      playersPerClient: 1
    });
    expect(data.setup.clients.map(({ items }) => items)).toEqual([
      ['SingleCannon'],
      ['SingleCannon']
    ]);
    expect('scenario' in data.setup).toBe(false);
  });

  test('one roster choice equips both clients and two choices equip them separately', async () => {
    for (const roster of [['Bot07Shape'], ['Bot07Shape', 'Bot12Shape']]) {
      const data = await resolved(
        withPart({ setup: { ...PARAMS.setup, roster } })
      );
      expect(data.setup.clients.map(({ botDef }) => botDef)).toEqual([
        'Bot07Shape',
        roster[1] ?? 'Bot07Shape'
      ]);
    }
  });

  test('a party room assigns all six seats in order and rejects invalid seat assignments', async () => {
    const roster = [
      'Bot01Shape',
      'Bot02Shape',
      'Bot03Shape',
      'Bot04Shape',
      'Bot05Shape',
      'Bot06Shape'
    ];
    const setup = { ...PARAMS.setup, roster };
    const room = { fragment: '', host: true, relay: null };
    const data = await resolved(
      withPart({ room: { ...room, slot: 5 }, setup })
    );

    expect(data.setup.clients.map(({ botDef }) => botDef)).toEqual(roster);
    expect(data.setup.clients.map(({ team }) => team)).toEqual([
      1, 1, 1, 2, 2, 2
    ]);
    expect(readMatchParams(withPart({ room, setup }))).toBeInstanceOf(
      MatchInputError
    );
    expect(
      readMatchParams(withPart({ room: { ...room, slot: 6 }, setup }))
    ).toBeInstanceOf(MatchInputError);
  });

  test('refuses an empty, malformed or oversized roster before loading assets', () => {
    for (const roster of [
      [],
      [''],
      ['../Bot04Shape'],
      [true],
      ['a', 'b', 'c']
    ]) {
      expect(
        readMatchParams(withPart({ setup: { ...PARAMS.setup, roster } }))
      ).toBeInstanceOf(MatchInputError);
    }
  });

  // spec: docs/specs/game/scenes/match.md#params
  test('a solo classic room roster resolves to a local one-client setup and allows production sandbox rooms', async () => {
    const soloRoster = [
      {
        attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
        botDef: 'Bot01Shape',
        items: ['SingleCannon'],
        name: 'SoloPilot',
        team: 2
      }
    ];
    const normal = await resolved(
      withPart({ setup: { ...PARAMS.setup, roster: soloRoster } })
    );
    expect(normal.room).toEqual({ kind: 'local' });
    expect(normal.transport).toBeUndefined();
    expect(normal.setup.type).toBeUndefined();
    // The default allocation is left out of the setup document (T-506).
    expect(normal.setup.clients).toEqual([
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
      await resolveMatch(
        { ...contextOf(), sandboxEnabled: false },
        withPart({
          setup: { ...PARAMS.setup, roster: soloRoster },
          type: 'sandbox'
        })
      )
    ).toBeInstanceOf(MatchInputError);
    const prodSandbox = await resolveMatch(
      { ...contextOf(), sandboxEnabled: false },
      withPart({
        setup: { ...PARAMS.setup, roster: soloRoster },
        soloRoomSandbox: true,
        type: 'sandbox'
      })
    );
    expect(prodSandbox).toMatchObject({
      room: { kind: 'local' },
      setup: {
        clients: [{ id: 0, name: 'SoloPilot', team: 2 }],
        type: 'sandbox'
      },
      transport: undefined
    });

    // A networked room still refuses a one-seat classic kit roster.
    expect(
      readMatchParams(
        withPart({
          room: { fragment: '', host: true, relay: null },
          setup: { ...PARAMS.setup, roster: soloRoster }
        })
      )
    ).toBeInstanceOf(MatchInputError);
  });

  // spec: docs/specs/game/cpu-players.md#seat
  test('CPU seats are no link seats: a lone person or CPUs only resolve to a local match, a slot names a person', async () => {
    /** A roster seat of the MVP kit; `cpu` makes it a CPU seat. */
    const seat = (team: number, cpu?: 'novice' | 'pro') => ({
      attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
      botDef: 'Bot01Shape',
      ...(cpu === undefined ? {} : { cpu }),
      items: ['SingleCannon'],
      team
    });
    const room = { fragment: '', host: true, relay: null };

    // A lone person with a CPU: a local match, and a networked room is refused (one person has no peer).
    const lone = [seat(1), seat(2, 'novice')];
    const local = await resolved(
      withPart({ setup: { ...PARAMS.setup, roster: lone } })
    );
    expect(local.room).toEqual({ kind: 'local' });
    expect(local.transport).toBeUndefined();
    expect(local.setup.clients.map(({ cpu, id }) => ({ cpu, id }))).toEqual([
      { cpu: undefined, id: 0 },
      { cpu: 'novice', id: 1 }
    ]);
    expect(
      readMatchParams(
        withPart({
          room: { ...room, slot: 0 },
          setup: { ...PARAMS.setup, roster: lone }
        })
      )
    ).toBeInstanceOf(MatchInputError);

    // CPU seats only (owner, 2026-11-30): nothing requires a person; the page watches a local match.
    const cpus = await resolved(
      withPart({
        setup: { ...PARAMS.setup, roster: [seat(1, 'pro'), seat(2, 'novice')] }
      })
    );
    expect(cpus.room).toEqual({ kind: 'local' });
    expect(cpus.setup.clients.map(({ cpu }) => cpu)).toEqual(['pro', 'novice']);

    // Two people and three CPUs: the people hold ids 0 and 1, the only slots a link may assign.
    const mixed = [
      seat(1),
      seat(2),
      seat(1, 'pro'),
      seat(2, 'novice'),
      seat(2, 'pro')
    ];
    const setup = { ...PARAMS.setup, roster: mixed };
    const networked = await resolved(
      withPart({ room: { ...room, slot: 1 }, setup })
    );
    expect(networked.room).toMatchObject({ kind: 'host' });
    expect(
      networked.setup.clients
        .filter(({ cpu }) => cpu === undefined)
        .map(({ id }) => id)
    ).toEqual([0, 1]);
    expect(
      readMatchParams(withPart({ room: { ...room, slot: 2 }, setup }))
    ).toBeInstanceOf(MatchInputError);
  });

  test('every lobby choice reaches the setup document', async () => {
    const data = await resolved(
      withPart({
        map: 'iceland',
        setup: {
          botsPerPlayer: 2,
          difficulty: 'pro',
          items: ['AssaultRifle', 'SingleCannon'],
          scenario: null,
          seed: [7, 4_294_967_295]
        }
      })
    );

    expect(data.setup.mapId).toBe('iceland');
    expect(data.setup.seed).toEqual([7, 4_294_967_295]);
    expect(data.setup.settings).toMatchObject({
      missionType: 3,
      playersPerClient: 2
    });
    expect(data.setup.clients.map(({ items }) => items)).toEqual([
      ['AssaultRifle', 'SingleCannon'],
      ['AssaultRifle', 'SingleCannon']
    ]);
  });

  test('params the page read from a URL are checked like any other input', async () => {
    const data = await resolved(
      withPart({
        debug: {
          ...PARAMS.debug,
          camera: '0,0,100,0,0',
          fogStart: 500,
          fullTerrain: true,
          inspector: true,
          interiorHazeOnly: true,
          labels: true,
          leak: 'alloc',
          performance: true,
          pose: 'run:0.5',
          preset: 'modern',
          shots: 2,
          skyCloudPreview: 3
        }
      })
    );

    expect(data.params.debug).toEqual({
      ...PARAMS.debug,
      camera: '0,0,100,0,0',
      fogStart: 500,
      fullTerrain: true,
      inspector: true,
      interiorHazeOnly: true,
      labels: true,
      leak: 'alloc',
      performance: true,
      pose: 'run:0.5',
      preset: 'modern',
      shots: 2,
      skyCloudPreview: 3
    });

    // A number the URL did not hold as a number reaches `resolve` as NaN and is refused by its field.
    const refused = await resolveMatch(
      contextOf(),
      withPart({ setup: { ...PARAMS.setup, seed: [Number.NaN, 3] } })
    );

    expect(refused).toBeInstanceOf(MatchInputError);
    expect((refused as Error).message).toContain('setup.seed');
  });

  // spec: docs/specs/game/scenes/validation.md#routing
  test('a validation scene request is kept when well formed and refused otherwise', async () => {
    const sink = await resolveMatch(
      contextOf(),
      withPart({ debug: { ...PARAMS.debug, devScene: { kind: 'sink' } } })
    );
    const feature = await resolveMatch(
      contextOf(),
      withPart({
        debug: {
          ...PARAMS.debug,
          devScene: { kind: 'feature', name: 'caster' }
        }
      })
    );
    const bad = await resolveMatch(
      contextOf(),
      withPart({ debug: { ...PARAMS.debug, devScene: { kind: 'menu' } } })
    );

    expect((sink as MatchData).params.debug.devScene).toEqual({ kind: 'sink' });
    expect((feature as MatchData).params.debug.devScene).toEqual({
      kind: 'feature',
      name: 'caster'
    });
    expect(bad).toBeInstanceOf(MatchInputError);
    expect((bad as Error).message).toContain('debug.devScene');
  });

  test('input in the URL form is not params: resolve reads no URL', async () => {
    const refused = await resolveMatch(contextOf(), {
      url: { hash: '', search: '?match' },
      versions: VERSIONS
    });

    expect(refused).toBeInstanceOf(MatchInputError);
  });

  test('a named scenario is fetched under the transition signal and put in the setup', async () => {
    const fetched: { signal: AbortSignal; url: string }[] = [];
    const context = contextOf(fetched);
    const data = await resolveMatch(
      context,
      withPart({ setup: { ...PARAMS.setup, scenario: 'facing-40m' } })
    );

    expect(data).not.toBeInstanceOf(Error);
    expect(fetched).toHaveLength(1);
    expect(fetched[0]?.url).toBe('/__dev/scenarios/facing-40m.json');
    // The transition's own signal, by identity: a superseded load must abort this fetch.
    expect(fetched[0]?.signal).toBe(context.signal);
    expect((data as MatchData).setup.scenario).toEqual(FACING);
  });

  test('a scenario given as JSON needs no fetch', async () => {
    const fetched: { signal: AbortSignal; url: string }[] = [];
    const data = await resolveMatch(
      contextOf(fetched),
      withPart({
        setup: { ...PARAMS.setup, scenario: JSON.stringify(FACING) }
      })
    );

    expect(fetched).toEqual([]);
    expect((data as MatchData).setup.scenario).toEqual(FACING);
  });
});

// spec: docs/specs/game/scenes/match.md#resolve
describe('resolveMatch: the room and the transport', () => {
  const credentials = createRoomCredentials();
  const fragment = formatRoomFragment(credentials);

  test('a fragment joins its room through the relay the params name', async () => {
    const data = await resolved(
      withPart({
        room: { fragment, host: false, relay: 'wss://relay.example/room' }
      })
    );

    expect(data.room).toEqual({ kind: 'join', ...credentials });
    expect(data.transport).toBe(PLAN);
    expect(planned.at(-1)).toEqual({
      joining: true,
      relay: 'wss://relay.example/room'
    });
  });

  test('host without a fragment makes a fresh room', async () => {
    const data = await resolved(
      withPart({ room: { fragment: '', host: true, relay: null } })
    );

    expect(planned.at(-1)).toEqual({ joining: false, relay: null });

    expect(data.room.kind).toBe('host');
    expect(data.transport).toBe(PLAN);
  });

  test('a fragment that is present but unusable is an error, never a local match', async () => {
    const refused = await resolveMatch(
      contextOf(),
      withPart({ room: { fragment: '#r=only', host: false, relay: null } })
    );

    expect(refused).toBeInstanceOf(Error);
    expect(refused).not.toBeInstanceOf(MatchInputError);
  });

  test('a relay that is not secure fails before anything connects', async () => {
    const refused = await resolveMatch(
      contextOf(),
      withPart({
        room: { fragment, host: false, relay: 'ws://relay.example/room' }
      })
    );

    expect(refused).toBeInstanceOf(Error);
  });

  test('a room request that is neither a fragment nor host is the local match', async () => {
    const data = await resolved(
      withPart({ room: { fragment: '', host: false, relay: 'ws://ignored' } })
    );

    expect(data.room).toEqual({ kind: 'local' });
    expect(data.transport).toBeUndefined();
  });

  test('a local match plans no transport at all', async () => {
    const before = planned.length;

    await resolved(PARAMS);
    await resolved(
      withPart({ room: { fragment: '', host: false, relay: 'ws://ignored' } })
    );
    expect(planned).toHaveLength(before);
  });

  test('the page capability reads the relay the params name, and refuses one that is not secure', () => {
    const insecure = planMatchTransport({
      joining: false,
      relay: 'ws://relay.example/room'
    });
    const unlisted = planMatchTransport({
      joining: true,
      relay: 'wss://relay.example/room'
    });

    expect(insecure).toBeInstanceOf(Error);
    // Without a build configuration no relay is on the allowlist: the named relay was read, then refused by name.
    expect(unlisted).toBeInstanceOf(Error);
    expect((unlisted as Error).message).toContain('not allowed');
    expect((insecure as Error).message).not.toBe((unlisted as Error).message);
  });
});

// spec: docs/specs/game/scenes/match.md#resolve
describe('the transport plan takes the relay the page named; it reads no URL', () => {
  test('the relay is taken as given: null and empty leave the build value', () => {
    expect(configuredRelayUrl({ joining: false, relay: null }, 'wss://b')).toBe(
      'wss://b'
    );
    expect(configuredRelayUrl({ joining: false, relay: '' }, 'wss://b')).toBe(
      'wss://b'
    );
    expect(
      configuredRelayUrl({ joining: false, relay: 'wss://named' }, 'wss://b')
    ).toBe('wss://named');
    expect(
      configuredRelayUrl({ joining: false, relay: null }, undefined)
    ).toBeUndefined();
  });
});

// spec: docs/specs/game/engine/scene-management.md#versions-on-every-transition
describe('resolveMatch: versions', () => {
  test('another client is a VersionMismatchError naming the versions the input requires', async () => {
    const required = { ...VERSIONS, client: '2026-11-17-22.4.9' };
    const refused = await resolveMatch(
      contextOf(),
      withPart({ versions: required })
    );

    expect(refused).toBeInstanceOf(VersionMismatchError);
    expect((refused as VersionMismatchError).required).toEqual(required);
  });

  test('other assets are a VersionMismatchError too', async () => {
    expect(
      await resolveMatch(
        contextOf(),
        withPart({ versions: { ...VERSIONS, assets: '2026-11-17-22.4.9' } })
      )
    ).toBeInstanceOf(VersionMismatchError);
  });

  test('the comparison is with this page, whatever it runs', async () => {
    const page = { assets: '2026-11-18-9.0.0', client: '2026-11-18-9.0.1' };

    expect(await resolveMatch(contextOf([], '', page), PARAMS)).toBeInstanceOf(
      VersionMismatchError
    );
    expect(
      await resolveMatch(
        contextOf([], '', page),
        withPart({ versions: { ...page, sim: 'dev' } })
      )
    ).not.toBeInstanceOf(Error);
  });

  test('a sim that is neither dev nor a dated version, or null, is refused; a released one resolves', async () => {
    for (const sim of ['2026-11-17-22.04.9', 'latest', null]) {
      const refused = await resolveMatch(
        contextOf(),
        withPart({ versions: { ...VERSIONS, sim } })
      );

      expect(refused).toBeInstanceOf(MatchInputError);
      expect((refused as Error).message).toContain('versions.sim');
    }

    expect(
      await resolveMatch(
        contextOf(),
        withPart({ versions: { ...VERSIONS, sim: '2026-11-17-22.4.9' } })
      )
    ).not.toBeInstanceOf(Error);
  });

  test('a version mismatch is reported before the scenario is fetched', async () => {
    const fetched: { signal: AbortSignal; url: string }[] = [];

    await resolveMatch(
      contextOf(fetched),
      withPart({
        setup: { ...PARAMS.setup, scenario: 'facing-40m' },
        versions: { ...VERSIONS, client: 'other' }
      })
    );
    expect(fetched).toEqual([]);
  });
});

// spec: docs/specs/game/scenes/match.md#resolve
describe('resolveMatch: malformed input', () => {
  const debug = PARAMS.debug;
  const setup = PARAMS.setup;
  const cases: readonly (readonly [string, unknown, string])[] = [
    ['not an object', 'match', 'input'],
    ['null', null, 'input'],
    ['an array', [PARAMS], 'input'],
    ['no versions', withPart({ versions: undefined }), 'versions'],
    [
      'a numeric client version',
      withPart({ versions: { ...VERSIONS, client: 1 } }),
      'versions'
    ],
    [
      'a numeric assets version',
      withPart({ versions: { ...VERSIONS, assets: 1 } }),
      'versions'
    ],
    [
      'a numeric sim version',
      withPart({ versions: { ...VERSIONS, sim: 1 } }),
      'versions must hold'
    ],
    [
      'no sim version at all',
      withPart({ versions: { assets: 'dev', client: 'dev' } }),
      'versions must hold'
    ],
    ['a map with a path', withPart({ map: '../world_1' }), 'map'],
    ['an empty map', withPart({ map: '' }), 'map'],
    ['a numeric map', withPart({ map: 1 }), 'map'],
    ['no debug', withPart({ debug: undefined }), 'debug'],
    ['aim as text', withPart({ debug: { ...debug, aim: 'enemy' } }), 'debug'],
    [
      'script as text',
      withPart({ debug: { ...debug, script: 'fire' } }),
      'debug'
    ],
    [
      'an unknown clock',
      withPart({ debug: { ...debug, clock: 'auto' } }),
      'debug.clock'
    ],
    [
      'no clock',
      withPart({ debug: { ...debug, clock: undefined } }),
      'debug.clock'
    ],
    [
      'lag just below zero',
      withPart({ debug: { ...debug, lagMs: -0.5 } }),
      'lagMs'
    ],
    [
      'jitter negative',
      withPart({ debug: { ...debug, lagJitterMs: -1 } }),
      'lagJitterMs'
    ],
    [
      'loss above one',
      withPart({ debug: { ...debug, lagLoss: 1.5 } }),
      'lagLoss'
    ],
    [
      'loss NaN',
      withPart({ debug: { ...debug, lagLoss: Number.NaN } }),
      'lagLoss'
    ],
    ['idle NaN', withPart({ debug: { ...debug, idle: Number.NaN } }), 'idle'],
    ['idle negative', withPart({ debug: { ...debug, idle: -1 } }), 'idle'],
    [
      'shots a fraction',
      withPart({ debug: { ...debug, shots: 1.5 } }),
      'shots'
    ],
    ['shots as text', withPart({ debug: { ...debug, shots: '1' } }), 'shots'],
    ['lag NaN', withPart({ debug: { ...debug, lagMs: Number.NaN } }), 'lagMs'],
    ['lag negative', withPart({ debug: { ...debug, lagMs: -5 } }), 'lagMs'],
    [
      'lag infinite',
      withPart({ debug: { ...debug, lagMs: Number.POSITIVE_INFINITY } }),
      'lagMs'
    ],
    ['room as text', withPart({ room: '#r=a&s=b' }), 'room'],
    [
      'room without a fragment',
      withPart({ room: { host: true, relay: null } }),
      'room'
    ],
    [
      'room host as text',
      withPart({ room: { fragment: '', host: 'yes', relay: null } }),
      'room'
    ],
    [
      'room relay as a number',
      withPart({ room: { fragment: '', host: true, relay: 1 } }),
      'room'
    ],
    ['no setup', withPart({ setup: undefined }), 'setup'],
    [
      'three bots',
      withPart({ setup: { ...setup, botsPerPlayer: 3 } }),
      'botsPerPlayer'
    ],
    [
      'no bots',
      withPart({ setup: { ...setup, botsPerPlayer: 0 } }),
      'botsPerPlayer'
    ],
    [
      'a bot and a half',
      withPart({ setup: { ...setup, botsPerPlayer: 1.5 } }),
      'botsPerPlayer'
    ],
    [
      'an unknown difficulty',
      withPart({ setup: { ...setup, difficulty: 'PRO' } }),
      'difficulty'
    ],
    ['no items', withPart({ setup: { ...setup, items: [] } }), 'items'],
    [
      'items as text',
      withPart({ setup: { ...setup, items: 'SingleCannon' } }),
      'items'
    ],
    [
      'an item key with a path',
      withPart({ setup: { ...setup, items: ['SingleCannon', '../x'] } }),
      'items'
    ],
    ['a numeric item', withPart({ setup: { ...setup, items: [1] } }), 'items'],
    [
      'a scenario object',
      withPart({ setup: { ...setup, scenario: FACING } }),
      'scenario'
    ],
    ['a one-number seed', withPart({ setup: { ...setup, seed: [2] } }), 'seed'],
    [
      'a three-number seed',
      withPart({ setup: { ...setup, seed: [2, 3, 4] } }),
      'seed'
    ],
    [
      'a negative seed',
      withPart({ setup: { ...setup, seed: [-1, 3] } }),
      'seed'
    ],
    [
      'a seed above u32',
      withPart({ setup: { ...setup, seed: [2, 4_294_967_296] } }),
      'seed'
    ],
    [
      'a fractional seed',
      withPart({ setup: { ...setup, seed: [2.5, 3] } }),
      'seed'
    ],
    ['a seed as text', withPart({ setup: { ...setup, seed: '2,3' } }), 'seed'],
    [
      'a camera that is not text',
      withPart({ debug: { ...debug, camera: 1 } }),
      'debug.camera'
    ],
    ['a leak flag', withPart({ debug: { ...debug, leak: true } }), 'leak'],
    ['a numeric pose', withPart({ debug: { ...debug, pose: 1 } }), 'pose'],
    [
      'a numeric preset',
      withPart({ debug: { ...debug, preset: 1 } }),
      'preset'
    ],
    [
      'a fog start that is not a number',
      withPart({ debug: { ...debug, fogStart: 'far' } }),
      'fogStart'
    ],
    [
      'an infinite fog start',
      withPart({ debug: { ...debug, fogStart: Number.POSITIVE_INFINITY } }),
      'fogStart'
    ],
    [
      'labels as text',
      withPart({ debug: { ...debug, labels: 'yes' } }),
      'debug switches'
    ],
    [
      'no performance switch',
      withPart({ debug: { ...debug, performance: undefined } }),
      'debug switches'
    ],
    [
      'inspector as a number',
      withPart({ debug: { ...debug, inspector: 1 } }),
      'debug switches'
    ],
    [
      'the terrain switch as text',
      withPart({ debug: { ...debug, fullTerrain: 'off' } }),
      'debug switches'
    ],
    [
      'the haze switch as text',
      withPart({ debug: { ...debug, interiorHazeOnly: 'on' } }),
      'debug switches'
    ],
    [
      'a negative cloud preview',
      withPart({ debug: { ...debug, skyCloudPreview: -1 } }),
      'skyCloudPreview'
    ]
  ];

  for (const [name, input, path] of cases) {
    test(`${name} is refused naming ${path}`, async () => {
      const refused = await resolveMatch(contextOf(), input);

      expect(refused).toBeInstanceOf(MatchInputError);
      expect((refused as Error).message).toContain(path);
      expect((refused as Error).name).toBe('MatchInputError');
    });
  }

  test('the boundary values are accepted', () => {
    expect(
      readMatchParams(
        withPart({
          debug: { ...debug, clock: 'manual', idle: 0, lagMs: 0, shots: 0 },
          setup: { ...setup, botsPerPlayer: 2, seed: [0, 4_294_967_295] }
        })
      )
    ).not.toBeInstanceOf(Error);
  });

  test('fields the params do not have are dropped, not carried into the data', () => {
    const params = readMatchParams(
      withPart({ extra: 1, setup: { ...setup, extra: 2 } })
    );

    expect(params).toEqual(PARAMS);
  });

  test('a scenario that cannot be read is the scenario error, and no match data', async () => {
    const missing = await resolveMatch(
      {
        ...contextOf(),
        /** A dev server without the file. */
        fetchText: () => Promise.reject(new Error('HTTP 404'))
      },
      withPart({ setup: { ...setup, scenario: 'nope' } })
    );

    expect(missing).toBeInstanceOf(ScenarioError);
    expect(
      await resolveMatch(
        contextOf(),
        withPart({ setup: { ...setup, scenario: '{"round":0}' } })
      )
    ).toBeInstanceOf(Error);
  });

  test('explicit ?benchmarkScene=1 on a local match enables benchmark mode with two teams and multiple weapons', async () => {
    const data = await resolveMatch(
      {
        ...contextOf(),
        page: { search: '?match&map=world_1&benchmarkScene=1' }
      },
      PARAMS
    );

    if (data instanceof Error) throw data;

    expect(data.benchmark).toBe(true);
    expect(data.setup.clients).toHaveLength(2);
    expect(data.setup.clients[0]?.team).toBe(1);
    expect(data.setup.clients[1]?.team).toBe(2);
    expect(data.setup.settings.playersPerClient).toBe(2);
    expect(data.setup.clients[0]?.items.length).toBeGreaterThan(1);

    const ordinary = await resolveMatch(
      { ...contextOf(), page: { search: '?match&map=world_1' } },
      PARAMS
    );

    if (ordinary instanceof Error) throw ordinary;
    expect(ordinary.benchmark).toBeUndefined();
  });
});
