import { describe, expect, test } from 'bun:test';

import { createScenarioCommands } from '../../../debug/scenario-command.ts';
import { hotSeatSetup } from './match-setup.ts';
import { loadScenario } from './scenario-load.ts';
import { parseScenario, type Scenario, ScenarioError } from './scenario.ts';

const FACING: Scenario = {
  bots: [
    { client: 0, position: [-20, -300, 40], yaw: -1.5707964 },
    { client: 1, lookAtClient: 0, position: [20, -300, 40] }
  ],
  round: 3,
  wind: { direction: [1, 0], speed: 0 }
};

/** The refusal message of `value`. */
const refusal = (value: unknown) => {
  const result = parseScenario(JSON.stringify(value));

  return result instanceof ScenarioError ? result.message : undefined;
};

describe('parseScenario', () => {
  test('accepts the 40 m facing example and an empty scenario', () => {
    expect(parseScenario(JSON.stringify(FACING))).toEqual(FACING);
    expect(parseScenario('{}')).toEqual({});
  });

  test('refuses what it cannot read, with a message naming the value', () => {
    expect(parseScenario('nope')).toBeInstanceOf(ScenarioError);
    expect(refusal({ round: 0 })).toContain('document.round');
    expect(refusal({ round: 1.5 })).toContain('whole number');
    expect(refusal({ turnNum: -1 })).toContain('document.turnNum');
    expect(refusal({ extra: 1 })).toContain('unknown key `extra`');
    expect(refusal({ bots: [{ client: 0, position: [1] }] })).toContain(
      'bots[0].position'
    );
    expect(refusal({ bots: [{ position: [1, 2] }] })).toContain('client');
    expect(refusal({ bots: [{ client: 0, yaw: 'north' }] })).toContain(
      'finite number'
    );
    expect(refusal({ bots: [{ client: 0, damage: -1 }] })).toContain(
      'negative'
    );
    expect(
      refusal({ bots: [{ client: 0, lookAt: [0, 0], yaw: 1 }] })
    ).toContain('more than one');
    expect(refusal({ wind: { direction: [0, 0], speed: 1 } })).toContain(
      'must not be [0, 0]'
    );
    expect(refusal({ wind: { speed: 1 } })).toContain('needs direction');
    expect(refusal({ wind: { direction: [1, 0], speed: 300 } })).toContain(
      'wind.speed'
    );
    expect(refusal({ seed: [1, -2] })).toContain('document.seed');
  });

  test('never clamps: a bad value is not returned changed', () => {
    expect(refusal({ bots: [{ ammo: 70_000, client: 0 }] })).toContain('ammo');
  });
});

describe('loadScenario', () => {
  test('absent gives none, JSON and a named file give the scenario, and the setup carries the one it is given', async () => {
    expect(await loadScenario(null)).toBeUndefined();

    const loaded = await loadScenario(JSON.stringify(FACING));

    expect(loaded).toEqual(FACING);
    expect(hotSeatSetup('world_1', [1, 2], 1, 1, FACING).scenario).toEqual(
      FACING
    );
    // A loaded scenario is not remembered: the next setup has none unless it is given one.
    expect(hotSeatSetup('world_1', [1, 2]).scenario).toBeUndefined();
    expect('scenario' in hotSeatSetup('world_1', [1, 2])).toBe(false);
    const urls: string[] = [];

    await loadScenario('facing-40m', (url) => {
      urls.push(url);

      return Promise.resolve(JSON.stringify(FACING));
    });
    expect(urls).toEqual(['/__dev/scenarios/facing-40m.json']);
  });

  test('a missing file, a path and bad JSON are refused', async () => {
    const missing = await loadScenario('nope', () =>
      Promise.reject(new Error('HTTP 404'))
    );

    expect(missing).toBeInstanceOf(Error);
    expect((missing as Error).message).toContain('HTTP 404');
    expect(await loadScenario('../secret')).toBeInstanceOf(Error);
    expect(await loadScenario('{"round":0}')).toBeInstanceOf(Error);
  });
});

describe('createScenarioCommands', () => {
  test('apply puts a validated scenario into ?scenario= and restarts; a bad one restarts nothing', () => {
    const opened: string[] = [];
    const commands = createScenarioCommands(
      { href: 'http://localhost:4321/?match&debug&seed=3#room' },
      (url) => opened.push(url)
    );
    const url = commands.apply(FACING);
    const query = new URL(url).searchParams;

    expect(JSON.parse(query.get('scenario') ?? '')).toEqual(FACING);
    expect(query.get('seed')).toBe('3');
    expect(new URL(url).hash).toBe('#room');
    expect(commands.apply('facing-40m')).toContain('scenario=facing-40m');
    expect(commands.apply('{"round":0}')).toContain('document.round');
    expect(commands.apply({ round: 0 })).toContain('document.round');
    expect(opened).toHaveLength(2);
    expect(commands.clear()).not.toContain('scenario');
    expect(commands.current()).toBeNull();
  });
});
