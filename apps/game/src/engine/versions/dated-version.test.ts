import { describe, expect, test } from 'bun:test';

import {
  compareVersions,
  DEV,
  formatVersion,
  isVersion,
  listsClient,
  parseVersion,
  VersionError
} from './dated-version.ts';

/** The parsed version of `text`, failing the test when it does not parse. */
const parsed = (text: string) => {
  const version = parseVersion(text);

  if (version instanceof VersionError) {
    throw version;
  }

  return version;
};

// spec: docs/specs/release/versions.md#the-three-versions
describe('a dated version', () => {
  test('parses into year, month, day, hour, minute and second', () => {
    expect(parseVersion('2026-11-17-22.4.9')).toEqual([2026, 11, 17, 22, 4, 9]);
    expect(parseVersion('2026-1-2-0.0.0')).toEqual([2026, 1, 2, 0, 0, 0]);
    expect(parseVersion('2024-2-29-23.59.59')).toEqual([
      2024, 2, 29, 23, 59, 59
    ]);
  });

  test('formats back to the same text, without zero padding', () => {
    expect(formatVersion([2026, 11, 17, 22, 4, 9])).toBe('2026-11-17-22.4.9');
    expect(formatVersion(parsed('2026-1-2-0.0.0'))).toBe('2026-1-2-0.0.0');
  });

  test('refuses zero padding in every field', () => {
    for (const padded of [
      '2026-11-17-22.04.9',
      '2026-11-17-22.4.09',
      '2026-11-17-02.4.9',
      '2026-11-07-22.4.9',
      '2026-01-17-22.4.9',
      '2026-11-17-00.4.9',
      '02026-11-17-22.4.9'
    ]) {
      const refused = parseVersion(padded);

      expect(refused).toBeInstanceOf(VersionError);
      expect((refused as Error).message).toContain('zero padding');
    }
  });

  test('refuses anything that is not the form, `dev` and semantic versions included', () => {
    for (const bad of [
      '',
      'dev',
      '0.4.2',
      '2026.11.17.1',
      '2026-11-17-22.4',
      '2026-11-17-22.4.9.1',
      '2026-11-17-22-4.9',
      '2026-11-17.22.4.9',
      '2026-11-17-+2.4.9',
      '2026-11-17-22.4.9 ',
      ' 2026-11-17-22.4.9',
      '2026-11-17-22.4.-9',
      '2026-11-17-22.4.9\n'
    ]) {
      expect(parseVersion(bad)).toBeInstanceOf(VersionError);
    }
  });

  test('refuses a date or time that does not exist', () => {
    for (const bad of [
      '2026-13-17-22.4.9',
      '2026-0-17-22.4.9',
      '2026-11-0-22.4.9',
      '2026-11-31-22.4.9',
      '2026-2-29-22.4.9',
      '1900-2-29-22.4.9',
      '2026-11-17-24.4.9',
      '2026-11-17-22.60.9',
      '2026-11-17-22.4.60',
      '10000-11-17-22.4.9',
      '0-11-17-22.4.9'
    ]) {
      const refused = parseVersion(bad);

      expect(refused).toBeInstanceOf(VersionError);
      expect((refused as Error).message).toContain('real date');
    }

    expect(parseVersion('2000-2-29-0.0.0')).not.toBeInstanceOf(VersionError);
    expect(parseVersion('2024-2-29-0.0.0')).not.toBeInstanceOf(VersionError);
    expect(parseVersion('2026-2-28-0.0.0')).not.toBeInstanceOf(VersionError);
    expect(parseVersion('2026-4-30-0.0.0')).not.toBeInstanceOf(VersionError);
  });

  test('compares field by field on the numbers, never as text', () => {
    const order = [
      '2026-11-17-9.0.0',
      '2026-11-17-10.0.0',
      '2026-11-17-22.9.0',
      '2026-11-17-22.10.0',
      '2026-11-17-22.10.9',
      '2026-11-17-22.10.10',
      '2026-11-30-0.0.0',
      '2026-12-1-0.0.0',
      '2027-1-1-0.0.0'
    ];

    for (let index = 1; index < order.length; index += 1) {
      const earlier = parsed(order[index - 1] ?? '');
      const later = parsed(order[index] ?? '');

      expect(compareVersions(earlier, later)).toBeLessThan(0);
      expect(compareVersions(later, earlier)).toBeGreaterThan(0);
      expect(compareVersions(later, later)).toBe(0);
    }

    // As text, each of these pairs sorts the other way.
    /** The version at `index` of the ordered list, as text. */
    const text = (index: number) => order[index] ?? '';

    expect(text(0) < text(1)).toBe(false);
    expect(text(2) < text(3)).toBe(false);
  });

  test('every field takes part in the comparison', () => {
    const base = [2026, 6, 15, 12, 30, 30] as const;

    for (let field = 0; field < 6; field += 1) {
      const bumped = base.map((value, index) =>
        index === field ? value + 1 : value
      ) as unknown as typeof base;

      expect(compareVersions(base, bumped)).toBeLessThan(0);
      expect(compareVersions(bumped, base)).toBeGreaterThan(0);
    }
  });

  test('`dev` is a version field value but not a dated version', () => {
    expect(isVersion(DEV)).toBe(true);
    expect(isVersion('2026-11-17-22.4.9')).toBe(true);
    expect(isVersion('2026-11-17-22.04.9')).toBe(false);
    expect(isVersion('0.4.2')).toBe(false);
    expect(isVersion('')).toBe(false);
    expect(parseVersion(DEV)).toBeInstanceOf(VersionError);
  });
});

// spec: docs/specs/release/versions.md#who-requires-whom
describe('a sim listing its clients', () => {
  test('accepts exactly the listed versions', () => {
    const list = ['2026-11-17-22.5.0', '2026-11-17-22.10.0'];

    expect(listsClient(list, '2026-11-17-22.5.0')).toBe(true);
    expect(listsClient(list, '2026-11-17-22.10.0')).toBe(true);
    expect(listsClient(list, '2026-11-17-22.9.0')).toBe(false);
    expect(listsClient(list, '2026-11-18-9.0.0')).toBe(false);
    expect(listsClient([], '2026-11-17-22.5.0')).toBe(false);
  });

  test('a malformed client or list entry is an error, not a miss', () => {
    expect(listsClient(['2026-11-17-22.5.0'], '0.4.2')).toBeInstanceOf(
      VersionError
    );
    expect(listsClient(['0.4.2'], '2026-11-17-22.5.0')).toBeInstanceOf(
      VersionError
    );
    expect(
      listsClient(['2026-11-17-22.5.0', 'junk'], '2026-11-17-22.5.0')
    ).toBeInstanceOf(VersionError);
  });
});
