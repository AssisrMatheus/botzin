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
  /** The contact shadow's hook. */
  const shadow = () => 'contact';
  /** A second shadow hook, which clashes. */
  const other = () => 'other';

  expect(
    list.add({ context: { getShadow: shadow }, id: 'contact', slot: 'shadow' })
  ).toBeUndefined();
  expect(list.add({ context: {}, id: 'contact', slot: 'ao' })).toBeInstanceOf(
    Error
  );
  expect(
    list.add({ context: { getShadow: other }, id: 'other', slot: 'volume' })
  ).toBeInstanceOf(Error);
  expect(list.list()).toEqual([{ id: 'contact', slot: 'shadow' }]);
  expect(list.merge()).toEqual({ getShadow: shadow });
});
