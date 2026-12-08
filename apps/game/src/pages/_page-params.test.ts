import { describe, expect, test } from 'bun:test';

import {
  DEFAULT_SEED,
  matchParamsFromUrl,
  parseFogStart,
  parseSkyCloudPreview,
  readPageParams,
  withAttributes
} from './_page-params.ts';

const DEBUG_OFF = {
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
} as const;

/** The match params of a query (no fragment). */
const of = (search: string) => matchParamsFromUrl({ hash: '', search });

// spec: docs/specs/game/scenes/match.md#params
describe('matchParamsFromUrl', () => {
  test('development warm-up switch is passed only when requested', () => {
    expect(of('?match&skipwarmup')).toHaveProperty('skipWarmUp', true);
    expect(of('?match')).not.toHaveProperty('skipWarmUp');
    expect(of('?match&warmupmetrics')).toHaveProperty('warmUpMetrics', true);
    expect(of('?match')).not.toHaveProperty('warmUpMetrics');
  });
  // spec: docs/specs/game/scenes/match.md#sandbox-controls
  test('only an explicit sandbox launch carries the privileged type', () => {
    expect(of('?match&type=sandbox').type).toBe('sandbox');
    expect(of('?match&debug&inspector').type).toBeUndefined();
    expect(of('?match&type=ranked').type).toBeUndefined();
  });

  test('a bare ?match is the local hot-seat match with the lobby defaults on the working tree sim', () => {
    expect(of('?match')).toEqual({
      debug: DEBUG_OFF,
      map: 'world_1',
      room: null,
      setup: {
        botsPerPlayer: 1,
        difficulty: 'novice',
        items: ['SingleCannon'],
        scenario: null,
        seed: [2, 3]
      },
      versions: { sim: 'dev' }
    });
    expect(DEFAULT_SEED).toEqual([2, 3]);
  });

  test('every lobby choice is read from its own parameter', () => {
    const { map, setup } = of(
      '?match&map=iceland&seed=7&seed2=11&bots=2&difficulty=PRO&items=AssaultRifle,SingleCannon&scenario=facing-40m'
    );

    expect(map).toBe('iceland');
    expect(setup).toEqual({
      botsPerPlayer: 2,
      difficulty: 'pro',
      items: ['AssaultRifle', 'SingleCannon'],
      scenario: 'facing-40m',
      seed: [7, 11]
    });
  });

  test('reads bot datablocks in client order independently of the number of controlled bots', () => {
    const { setup } = of('?match&bots=2&roster=Bot04Shape,%20Bot12Shape');

    expect(setup.roster).toEqual(['Bot04Shape', 'Bot12Shape']);
    expect(setup.botsPerPlayer).toBe(2);
  });

  test('reads the last lobby seat and leaves a blank seat for validation to reject', () => {
    expect(of('?match&host&slot=9').room?.slot).toBe(9);
    expect(of('?match&host&slot=10').room?.slot).toBeNaN();
    expect(of('?match&host&slot=').room?.slot).toBeNaN();
  });

  test('each seed half has its own parameter and its own default', () => {
    expect(of('?match&seed=9').setup.seed).toEqual([9, 3]);
    expect(of('?match&seed2=9').setup.seed).toEqual([2, 9]);
  });

  test('every test knob is read from its own parameter', () => {
    expect(
      of(
        '?match&aim=enemy&clock=manual&idle=2&lag=120&jitter=40&loss=0.03&script=fire&shots=3'
      ).debug
    ).toEqual({
      ...DEBUG_OFF,
      aim: true,
      clock: 'manual',
      idle: 2,
      lagJitterMs: 40,
      lagLoss: 0.03,
      lagMs: 120,
      script: true,
      shots: 3
    });
  });

  test('every debug switch is read from its own parameter', () => {
    expect(
      of(
        '?match&debug&inspector&labels&interiorhazeonly&terrainlod=off&leak=alloc&preset=modern&camera=1,2,3&pose=run:0.5&fogstart=500&levers=%7B%22skyClouds.preview%22%3A2%7D'
      ).debug
    ).toEqual({
      ...DEBUG_OFF,
      camera: '1,2,3',
      fogStart: 500,
      fullTerrain: true,
      inspector: true,
      interiorHazeOnly: true,
      labels: true,
      leak: 'alloc',
      performance: true,
      pose: 'run:0.5',
      preset: 'modern',
      skyCloudPreview: 2
    });
  });

  test('a knob or switch with another value stays off', () => {
    expect(
      of('?match&aim=self&clock=auto&script=walk&terrainlod=on').debug
    ).toEqual(DEBUG_OFF);
  });

  // spec: docs/specs/game/scenes/validation.md#routing
  test('?sink and ?feature=<name> ask for a validation scene; a blank feature or neither asks for none', () => {
    expect(of('?match&sink').debug.devScene).toEqual({ kind: 'sink' });
    expect(of('?match&feature=caster&sink').debug.devScene).toEqual({
      kind: 'feature',
      name: 'caster'
    });
    expect(of('?match&feature=').debug).toEqual(DEBUG_OFF);
    expect(of('?match').debug).not.toHaveProperty('devScene');
  });

  test('a flag without a value still counts, and ?leak without one is a leak of no kind', () => {
    const { debug } = of('?match&debug=&inspector=&labels=&leak=');

    expect(debug).toMatchObject({
      inspector: true,
      labels: true,
      leak: '',
      performance: true
    });
  });

  test('a number that is not one stays NaN for resolve to refuse', () => {
    const { debug, setup } = of('?match&seed=x&seed2=y&idle=a&lag=b&shots=c');

    expect(setup.seed).toEqual([Number.NaN, Number.NaN]);
    expect([debug.idle, debug.lagMs, debug.shots]).toEqual([
      Number.NaN,
      Number.NaN,
      Number.NaN
    ]);
  });

  test('a blank scenario and an empty relay read as none; a blank relay stays, for the plan to refuse', () => {
    const params = of('?match&host&scenario=%20&relay=');

    expect(params.setup.scenario).toBeNull();
    expect(params.room).toEqual({ fragment: '', host: true, relay: null });
    expect(of('?match&host&relay=%20').room?.relay).toBe(' ');
  });

  test('a fragment asks for its room, ?host for a fresh one, and ?relay names the relay', () => {
    expect(
      matchParamsFromUrl({
        hash: '#r=abc&s=def',
        search: '?match&relay=wss://relay.example'
      }).room
    ).toEqual({
      fragment: '#r=abc&s=def',
      host: false,
      relay: 'wss://relay.example'
    });
    expect(of('?match&host').room).toEqual({
      fragment: '',
      host: true,
      relay: null
    });
    // A lone `#` is no fragment; a relay alone asks for no room.
    expect(
      matchParamsFromUrl({
        hash: '#',
        search: '?match&relay=wss://relay.example'
      }).room
    ).toBeNull();
  });

  test('the URL names its sim with ?sim=; without one, or with a blank one, it is the working tree build', () => {
    expect(of('?match').versions).toEqual({ sim: 'dev' });
    expect(of('?match&sim=2026-11-18-1.2.3').versions).toEqual({
      sim: '2026-11-18-1.2.3'
    });
    expect(of('?match&sim=%20').versions).toEqual({ sim: 'dev' });
  });

  test('the result is plain data, apart from a NaN the URL put there', () => {
    const params = of('?match&debug&map=iceland');

    expect(JSON.parse(JSON.stringify(params))).toEqual(params);
  });
});

// spec: docs/specs/game/shell.md#the-page-url
describe('parseFogStart and parseSkyCloudPreview', () => {
  test('the fog start is a finite number, else none', () => {
    expect(parseFogStart('500')).toBe(500);
    expect(parseFogStart('0')).toBe(0);
    expect(parseFogStart('')).toBeNull();
    expect(parseFogStart('far')).toBeNull();
    expect(parseFogStart('Infinity')).toBeNull();
    expect(parseFogStart(null)).toBeNull();
  });

  test('the cloud preview is the positive whole count in the levers JSON, else none', () => {
    expect(parseSkyCloudPreview('{"skyClouds.preview":2}')).toBe(2);
    expect(parseSkyCloudPreview('{"skyClouds.preview":2.9}')).toBe(2);
    expect(parseSkyCloudPreview('{"skyClouds.preview":0}')).toBe(0);
    expect(parseSkyCloudPreview('{"skyClouds.preview":-1}')).toBe(0);
    expect(parseSkyCloudPreview('{"skyClouds.preview":"2"}')).toBe(0);
    expect(parseSkyCloudPreview('{"other":2}')).toBe(0);
    expect(parseSkyCloudPreview('[2]')).toBe(0);
    expect(parseSkyCloudPreview('not json')).toBe(0);
    expect(parseSkyCloudPreview('null')).toBe(0);
    expect(parseSkyCloudPreview(null)).toBe(0);
  });
});

// spec: docs/specs/game/shell.md#the-page-url
// spec: docs/specs/game/scenes/match.md#params
describe('the classic room roster', () => {
  /**
   * One kit of the MVP content.
   * @param team the kit's team
   * @returns the kit
   */
  const kit = (team: number) => ({
    botDef: 'Bot01Shape',
    items: ['SingleCannon'],
    team
  });
  /**
   * The setup roster the page reads from a `?roster=` of these entries.
   * @param entries the roster entries
   * @returns the parsed roster
   */
  const roster = (entries: readonly object[]) =>
    of(`?match&roster=${encodeURIComponent(JSON.stringify(entries))}`).setup
      .roster;

  test('both guest nicknames reach the setup in roster order', () => {
    expect(
      roster([
        { ...kit(1), name: 'Guest-54529e' },
        { ...kit(2), name: 'Visitante-2cc232' }
      ])?.map((entry) => (typeof entry === 'string' ? undefined : entry.name))
    ).toEqual(['Guest-54529e', 'Visitante-2cc232']);
  });

  test('a roster without names keeps the offline names; no roster keeps the direct match', () => {
    expect(roster([kit(1), kit(2)])).toEqual([kit(1), kit(2)]);
    expect(of('?match').setup).not.toHaveProperty('roster');
  });

  // spec: docs/specs/game/player-attributes.md#validation
  test('T-506: attributes are never a URL param; the page fills them from the room snapshot and the profile', () => {
    const own = { dx: 50, ht: 100, iq: 50, st: 200 };
    const cheat = { dx: 0, ht: 0, iq: 0, st: 400 };
    // Attributes written into a URL roster or as `?attributes=` are dropped, never trusted.
    expect(roster([{ ...kit(1), attributes: cheat }, kit(2)])).toEqual([
      kit(1),
      kit(2)
    ]);
    expect(
      of(`?match&attributes=${encodeURIComponent(JSON.stringify(own))}`).setup
    ).not.toHaveProperty('attributes');
    const page = readPageParams({
      hash: '',
      search: `?match&roster=${encodeURIComponent(JSON.stringify([kit(1), kit(2)]))}`
    });
    const filled = withAttributes(page, { local: own, seats: [own, cheat] });
    // A valid seat gets its allocation; an invalid one stays empty so `resolve` refuses the match.
    expect(filled.match?.setup.roster).toEqual([
      { ...kit(1), attributes: own },
      kit(2)
    ]);
    expect(filled.match?.setup.attributes).toEqual(own);
    expect(withAttributes(page, {}).match?.setup).toEqual(page.match?.setup);
  });

  test('one name, a blank, padded, too long or control-character name makes the roster invalid', () => {
    for (const names of [
      ['Guest', undefined],
      ['Guest', ''],
      ['Guest', ' Pad'],
      ['Guest', 'x'.repeat(33)],
      ['Guest', 'a\u0007b']
    ])
      expect(
        roster(
          names.map((name, index) => ({
            ...kit(index + 1),
            ...(name === undefined ? {} : { name })
          }))
        )
      ).toEqual([]);
  });
});

describe('readPageParams', () => {
  test('a page without ?match shows the demo: no match params', () => {
    expect(readPageParams({ hash: '', search: '' })).toEqual({
      debug: false,
      hash: '',
      inspector: false,
      manualClock: false,
      match: null,
      renderer: 'auto',
      search: ''
    });
    expect(
      readPageParams({ hash: '', search: '?renderer=webgl2' }).renderer
    ).toBe('webgl2');
    expect(
      readPageParams({ hash: '', search: '?renderer=webgpu' }).renderer
    ).toBe('auto');
    expect(readPageParams({ hash: '', search: '?matches' }).match).toBeNull();
  });

  test('the page switches and the match params come from one read of the query and the fragment', () => {
    const page = readPageParams({
      hash: '#r=abc&s=def',
      search: '?match&debug&inspector&clock=manual&map=iceland'
    });

    expect(page.debug).toBe(true);
    expect(page.inspector).toBe(true);
    expect(page.manualClock).toBe(true);
    expect(page.hash).toBe('#r=abc&s=def');
    expect(page.search).toBe('?match&debug&inspector&clock=manual&map=iceland');
    expect(page.match).toEqual(
      matchParamsFromUrl({
        hash: '#r=abc&s=def',
        search: '?match&debug&inspector&clock=manual&map=iceland'
      })
    );
    expect(page.match?.room?.fragment).toBe('#r=abc&s=def');
  });

  test('?match with a value still asks for a match', () => {
    expect(
      readPageParams({ hash: '', search: '?match=1' }).match
    ).not.toBeNull();
  });
});

// spec: docs/specs/game/scenes/match.md#recording-and-demo-playback
test('a former playback URL opens the landing page', () => {
  expect(
    readPageParams({ hash: '', search: '?demo=demo001' }).match
  ).toBeNull();
});

// spec: docs/specs/ui/touch.md#touch-only-detection
test('?touch=1 forces the touch layer on, ?touch=0 off, anything else leaves it to the device', () => {
  expect(readPageParams({ hash: '', search: '?touch=1' }).touch).toBe(true);
  expect(readPageParams({ hash: '', search: '?match&touch=0' }).touch).toBe(
    false
  );
  expect('touch' in readPageParams({ hash: '', search: '?touch' })).toBe(false);
  expect('touch' in readPageParams({ hash: '', search: '' })).toBe(false);
});
