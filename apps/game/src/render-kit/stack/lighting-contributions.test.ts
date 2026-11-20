import { expect, test } from 'bun:test';

import {
  createLightingContributions,
  LIGHTING_SLOTS
} from './lighting-contributions.ts';

/** A chained hook that appends its name to the string it receives. */
const mark =
  (name: string) =>
  /** Appends the name. */
  (input: unknown) =>
    `${String(input)}>${name}`;

// spec: docs/modern-rendering/frame.md#how-features-plug-in
test('the lighting contributions merge shadow, ao, gi, volume', () => {
  expect([...LIGHTING_SLOTS]).toEqual(['shadow', 'ao', 'gi', 'volume']);
});

// spec: docs/modern-rendering/frame.md#how-features-plug-in
test('with no contribution there is no context: the scene pass draws as Classic does', () => {
  const list = createLightingContributions();

  expect(list.merge()).toBeUndefined();
  expect(
    list.add({ context: { getAO: mark('ao') }, id: 'ao', slot: 'ao' })
  ).toBeUndefined();
  expect(list.remove('ao')).toBeUndefined();
  expect(list.merge()).toBeUndefined();
  expect(list.remove('ao')).toBeInstanceOf(Error);
});

test('chained hooks compose in slot order, whatever the order they were added in', () => {
  const list = createLightingContributions();

  expect(
    list.add({ context: { getAO: mark('gi') }, id: 'gi', slot: 'gi' })
  ).toBeUndefined();
  expect(
    list.add({ context: { getAO: mark('ssao') }, id: 'ssao', slot: 'ao' })
  ).toBeUndefined();
  expect(list.list()).toEqual([
    { id: 'ssao', slot: 'ao' },
    { id: 'gi', slot: 'gi' }
  ]);

  const merged = list.merge() as { getAO: (input: unknown) => unknown };

  expect(merged.getAO('base')).toBe('base>ssao>gi');
});

test('a duplicate id, or a single-owner key given twice, is refused and changes nothing', () => {
  const list = createLightingContributions();
  /** A single-owner context value (a fog volume's texture, by name). */
  const volume = { name: 'volume' };
  /** A second value under the same key, which clashes. */
  const other = { name: 'other' };

  expect(
    list.add({
      context: { fogVolume: volume },
      id: 'fog-volume',
      slot: 'volume'
    })
  ).toBeUndefined();
  expect(
    list.add({ context: {}, id: 'fog-volume', slot: 'ao' })
  ).toBeInstanceOf(Error);
  expect(
    list.add({ context: { fogVolume: other }, id: 'other', slot: 'volume' })
  ).toBeInstanceOf(Error);
  expect(list.list()).toEqual([{ id: 'fog-volume', slot: 'volume' }]);
  expect(list.merge()).toEqual({ fogVolume: volume });
});

// T-458: the contact shadows and the static sun shadow both act on the sun's shadow, in slot then add order.
test('two getShadow hooks chain: the later one sees the earlier result, the light and its colour', () => {
  const list = createLightingContributions();
  const light = { name: 'sun' };

  list.add({
    context: {
      /** A fake shadow hook that records its input. */
      getShadow: (node: { shadowColorNode: string }) =>
        `${node.shadowColorNode}>contact`
    },
    id: 'contact',
    slot: 'shadow'
  });
  list.add({
    context: {
      /** A fake shadow hook that records its input. */
      getShadow: (node: {
        colorNode: string;
        light: unknown;
        shadowColorNode: string;
      }) =>
        `${node.shadowColorNode}>static(${node.colorNode},${node.light === light ? 'sun' : '?'})`
    },
    id: 'static-sun-shadow',
    slot: 'shadow'
  });

  const merged = list.merge() as { getShadow: (node: unknown) => unknown };

  expect(
    merged.getShadow({ colorNode: 'c', light, shadowColorNode: 'cascade' })
  ).toBe('cascade>contact>static(c,sun)');
});
