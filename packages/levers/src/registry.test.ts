import { describe, expect, test } from 'bun:test';

import { createRegistry } from './registry.ts';
import { defineLevers, LeverDeclarationError } from './schema.ts';
import { cell, collector } from './test-support.ts';
import { formatLeversParam } from './url.ts';

const group = defineLevers(
  'fog',
  {
    colour: { colour: '#9FB4C7' },
    density: [0.004, 0, 0.02, 0.0005],
    enabled: true,
    model: { options: ['torque', 'exp2'], value: 'torque' }
  },
  { source: 'fog.levers.ts' }
);

/** A registry over a plain state object, with `writes` counting the writes it received. */
const setup = (options: Parameters<typeof createRegistry>[0] = {}) => {
  const state = { ...group.defaults };
  const writes: string[] = [];
  const registry = createRegistry(options);
  const unbind = registry.bind(group, {
    colour: cell(state, 'colour', writes),
    density: cell(state, 'density', writes),
    enabled: cell(state, 'enabled', writes),
    model: cell(state, 'model', writes)
  });

  return { registry, state, unbind, writes };
};

/** A `contentAllowed` that reads a flag the test flips. */
const localMatch = (flag: { value: boolean }) => () => flag.value;

/** A write that always fails. */
const throwing = () => {
  throw new Error('boom');
};

describe('schema', () => {
  test('defaults are the declared values, colour normalised', () => {
    expect(group.defaults).toEqual({
      colour: '#9fb4c7',
      density: 0.004,
      enabled: true,
      model: 'torque'
    });
  });

  test('a default outside its range is a declaration error', () => {
    expect(() =>
      defineLevers('bad', { x: [5, 0, 1, 0.1] }, { source: 's' })
    ).toThrow(LeverDeclarationError);
    expect(() =>
      defineLevers('bad', { x: [0, 0, 1, 0] }, { source: 's' })
    ).toThrow(LeverDeclarationError);
    expect(() =>
      defineLevers(
        'bad',
        { m: { options: ['a'], value: 'b' } },
        { source: 's' }
      )
    ).toThrow(LeverDeclarationError);
  });
});

describe('set and range', () => {
  test('a value inside the range is written and listed', async () => {
    const { registry, state } = setup();

    expect(await registry.commands.set('fog.density', 0.01)).toEqual({
      ok: true,
      values: { 'fog.density': 0.01 }
    });
    expect(state.density).toBe(0.01);
    expect(registry.commands.get('fog.density')).toBe(0.01);
  });

  test('outside the range, unknown path and non-finite numbers are refused with nothing written', async () => {
    const { registry, state, writes } = setup();

    for (const [path, value] of [
      ['fog.density', 0.5],
      ['fog.density', -1],
      ['fog.nope', 1],
      ['fog.density', Number.NaN]
    ] as const) {
      expect(await registry.commands.set(path, value)).toHaveProperty('error');
    }

    expect(state.density).toBe(0.004);
    expect(writes).toEqual([]);
    expect(registry.commands.get('fog.nope')).toBeUndefined();
    expect(registry.commands.get('toString')).toBeUndefined();
  });
});

describe('type', () => {
  test('each kind refuses a wrong type', async () => {
    const { registry, writes } = setup();

    for (const [path, value] of [
      ['fog.density', '0.01'],
      ['fog.enabled', 1],
      ['fog.colour', 'red'],
      ['fog.colour', 123],
      ['fog.model', 'linear'],
      ['fog.model', 3]
    ] as const) {
      expect(await registry.commands.set(path, value)).toHaveProperty('error');
    }

    expect(writes).toEqual([]);
  });

  test('a colour is stored lower case', async () => {
    const { registry } = setup();

    await registry.commands.set('fog.colour', '#AABBCC');
    expect(registry.commands.get('fog.colour')).toBe('#aabbcc');
  });
});

describe('setMany', () => {
  test('applies every entry in slot order, not call order', async () => {
    const { registry, writes } = setup();

    await registry.commands.setMany({
      'fog.density': 0.01,
      'fog.model': 'exp2'
    });
    expect(writes).toEqual(['density', 'model']);
  });

  test('one bad entry refuses all and writes nothing', async () => {
    const { registry, state, writes } = setup();
    const result = await registry.commands.setMany({
      'fog.density': 0.01,
      'fog.enabled': 'yes'
    });

    expect(result).toHaveProperty('error');
    expect(state.density).toBe(0.004);
    expect(writes).toEqual([]);
  });

  test('a write that throws rolls back the writes already made', async () => {
    const state = { a: 1, b: 1 };
    const pair = defineLevers(
      'pair',
      { a: [1, 0, 9, 1], b: [1, 0, 9, 1] },
      { source: 's' }
    );
    const registry = createRegistry();
    const failing = { read: cell(state, 'b').read, write: throwing };

    registry.bind(pair, { a: cell(state, 'a'), b: failing });

    expect(
      await registry.commands.setMany({ 'pair.a': 5, 'pair.b': 5 })
    ).toHaveProperty('error');
    expect(state).toEqual({ a: 1, b: 1 });
  });
});

describe('diff, reset and toJSON', () => {
  test('diff lists exactly the values that differ from source', async () => {
    const { registry } = setup();

    expect(registry.commands.diff()).toEqual({});
    await registry.commands.setMany({
      'fog.density': 0.01,
      'fog.enabled': false
    });
    expect(registry.commands.diff()).toEqual({
      'fog.density': 0.01,
      'fog.enabled': false
    });
    await registry.commands.set('fog.density', 0.004);
    expect(registry.commands.diff()).toEqual({ 'fog.enabled': false });
  });

  test('reset(path) and reset() return to the source defaults', async () => {
    const { registry } = setup();

    await registry.commands.setMany({
      'fog.density': 0.01,
      'fog.enabled': false,
      'fog.model': 'exp2'
    });
    await registry.commands.reset('fog.density');
    expect(registry.commands.diff()).toEqual({
      'fog.enabled': false,
      'fog.model': 'exp2'
    });
    await registry.commands.reset();
    expect(registry.commands.diff()).toEqual({});
    expect(await registry.commands.reset('fog.nope')).toHaveProperty('error');
  });

  test('toJSON nests every lever and list carries source and range', () => {
    const { registry } = setup();

    expect(registry.commands.toJSON()).toEqual({ fog: group.defaults });
    expect(registry.commands.list('fog')[1]).toMatchObject({
      default: 0.004,
      max: 0.02,
      min: 0,
      path: 'fog.density',
      source: 'fog.levers.ts',
      step: 0.0005
    });
  });
});

describe('URL round trip', () => {
  test('diff -> ?levers= -> diff on a fresh registry', async () => {
    const first = setup().registry;

    await first.commands.setMany({
      'fog.colour': '#102030',
      'fog.density': 0.0125,
      'fog.enabled': false,
      'fog.model': 'exp2'
    });

    const search = `?debug&${formatLeversParam(first.commands.diff())}`;
    const second = setup().registry;
    const result = await second.applyUrl(search);

    expect(result.ignored).toEqual([]);
    expect(second.commands.diff()).toEqual(first.commands.diff());
  });

  test('an unknown path or bad value is ignored with one warning; valid entries still apply', async () => {
    const { items: warnings, push } = collector<string>();
    const { registry } = setup({ warn: push });
    const search = `?${formatLeversParam({ 'fog.density': 0.01, 'fog.density2': 1, 'fog.model': 'linear' })}`;

    expect((await registry.applyUrl(search)).ignored).toEqual([
      'fog.density2',
      'fog.model'
    ]);
    expect(warnings).toHaveLength(1);
    expect(registry.commands.diff()).toEqual({ 'fog.density': 0.01 });
  });

  test('absent or malformed parameter changes nothing', async () => {
    const { items: warnings, push } = collector<string>();
    const { registry } = setup({ warn: push });

    await registry.applyUrl('?debug');
    await registry.applyUrl('?levers=%7Bnot-json');
    expect(registry.commands.diff()).toEqual({});
    expect(warnings).toHaveLength(1);
  });
});

describe('ownership', () => {
  test('subscribers hear changes until they unsubscribe; unbind removes the group', async () => {
    const { registry, unbind } = setup();
    const { items: heard, push } = collector<string>();
    const stop = registry.subscribe(push);

    await registry.commands.set('fog.density', 0.01);
    stop();
    await registry.commands.set('fog.density', 0.02);
    expect(heard).toEqual(['fog.density']);
    unbind();
    expect(registry.commands.list()).toEqual([]);
  });

  test('content-scope levers are hidden and refused unless the match is local', async () => {
    const local = { value: false };
    const content = defineLevers(
      'weapon',
      { speed: [10, 1, 20, 1] },
      { scope: 'content', source: 's' }
    );
    const state = { speed: 10 };
    const registry = createRegistry({ contentAllowed: localMatch(local) });

    registry.bind(content, { speed: cell(state, 'speed') });
    expect(registry.commands.list()).toEqual([]);
    expect(await registry.commands.set('weapon.speed', 5)).toHaveProperty(
      'error'
    );
    local.value = true;
    expect(registry.commands.list()).toHaveLength(1);
    expect(await registry.commands.set('weapon.speed', 5)).toHaveProperty('ok');
  });

  test('binding a group without every lever throws', () => {
    const { registry } = setup();

    expect(() => registry.bind(group, {} as never)).toThrow();
  });
});
