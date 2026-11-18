import { describe, expect, test } from 'bun:test';

import type { Versions } from '../../engine/versions/versions.ts';

import { DEFAULT_SEED, matchParamsFromUrl } from './url-params.ts';

const VERSIONS: Versions = { assets: 'dev', client: 'dev', sim: 'dev' };

// spec: docs/specs/game/scenes/match.md#params
describe('matchParamsFromUrl', () => {
  test('a bare ?match is the local hot-seat match with the lobby defaults', () => {
    expect(
      matchParamsFromUrl({ hash: '', search: '?match' }, VERSIONS)
    ).toEqual({
      debug: {
        aim: false,
        clock: 'real',
        idle: 0,
        lagMs: 0,
        script: false,
        shots: 1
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
    });
    expect(DEFAULT_SEED).toEqual([2, 3]);
  });

  test('every lobby choice is read from its own parameter', () => {
    const { map, setup } = matchParamsFromUrl(
      {
        hash: '',
        search:
          '?match&map=iceland&seed=7&seed2=11&bots=2&difficulty=PRO&items=AssaultRifle,SingleCannon&scenario=facing-40m'
      },
      VERSIONS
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

  test('each seed half has its own parameter and its own default', () => {
    /** The seed the URL's query gives. */
    const seedOf = (search: string) =>
      matchParamsFromUrl({ hash: '', search }, VERSIONS).setup.seed;

    expect(seedOf('?match&seed=9')).toEqual([9, 3]);
    expect(seedOf('?match&seed2=9')).toEqual([2, 9]);
  });

  test('every test knob is read from its own parameter', () => {
    expect(
      matchParamsFromUrl(
        {
          hash: '',
          search:
            '?match&aim=enemy&clock=manual&idle=2&lag=120&script=fire&shots=3'
        },
        VERSIONS
      ).debug
    ).toEqual({
      aim: true,
      clock: 'manual',
      idle: 2,
      lagMs: 120,
      script: true,
      shots: 3
    });
  });

  test('a knob with another value stays off', () => {
    expect(
      matchParamsFromUrl(
        { hash: '', search: '?match&aim=self&clock=auto&script=walk' },
        VERSIONS
      ).debug
    ).toMatchObject({ aim: false, clock: 'real', script: false });
  });

  test('a number that is not one stays NaN for resolve to refuse', () => {
    const { debug, setup } = matchParamsFromUrl(
      { hash: '', search: '?match&seed=x&seed2=y&idle=a&lag=b&shots=c' },
      VERSIONS
    );

    expect(setup.seed).toEqual([Number.NaN, Number.NaN]);
    expect([debug.idle, debug.lagMs, debug.shots]).toEqual([
      Number.NaN,
      Number.NaN,
      Number.NaN
    ]);
  });

  test('a blank scenario and an empty relay read as none; a blank relay stays, for the plan to refuse', () => {
    const params = matchParamsFromUrl(
      { hash: '', search: '?match&host&scenario=%20&relay=' },
      VERSIONS
    );

    expect(params.setup.scenario).toBeNull();
    expect(params.room).toEqual({ fragment: '', host: true, relay: null });
    expect(
      matchParamsFromUrl(
        { hash: '', search: '?match&host&relay=%20' },
        VERSIONS
      ).room?.relay
    ).toBe(' ');
  });

  test('a fragment asks for its room, ?host for a fresh one, and ?relay names the relay', () => {
    expect(
      matchParamsFromUrl(
        { hash: '#r=abc&s=def', search: '?match&relay=wss://relay.example' },
        VERSIONS
      ).room
    ).toEqual({
      fragment: '#r=abc&s=def',
      host: false,
      relay: 'wss://relay.example'
    });
    expect(
      matchParamsFromUrl({ hash: '', search: '?match&host' }, VERSIONS).room
    ).toEqual({ fragment: '', host: true, relay: null });
    // A lone `#` is no fragment; a relay alone asks for no room.
    expect(
      matchParamsFromUrl(
        { hash: '#', search: '?match&relay=wss://relay.example' },
        VERSIONS
      ).room
    ).toBeNull();
  });

  test('the versions are carried through untouched and the result is plain data', () => {
    const params = matchParamsFromUrl({ hash: '', search: '?match' }, VERSIONS);

    expect(params.versions).toBe(VERSIONS);
    expect(JSON.parse(JSON.stringify(params))).toEqual(params);
  });
});
