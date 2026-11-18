import { describe, expect, test } from 'bun:test';

import {
  compareVersions,
  parseRange,
  parseVersion,
  satisfies,
  type SemVer,
  SemVerError
} from './semver.ts';

/** Parses a version the test knows is valid. */
const v = (text: string): SemVer => {
  const parsed = parseVersion(text);

  if (parsed instanceof SemVerError) {
    throw parsed;
  }

  return parsed;
};

/** Whether `version` satisfies `range`, both known valid. */
const fits = (version: string, range: string) => {
  const parsed = parseRange(range);

  if (parsed instanceof SemVerError) {
    throw parsed;
  }

  return satisfies(v(version), parsed);
};

// spec: docs/specs/release/versions.md#the-three-versions
/** An error's message, or a marker when the value is not an error. */
const messageOf = (value: unknown) =>
  value instanceof Error ? value.message : 'not an error';

describe('versions', () => {
  test('parse MAJOR.MINOR.PATCH with an optional prerelease and build, and refuse anything else', () => {
    expect(v('0.4.2')).toEqual({
      major: 0,
      minor: 4,
      patch: 2,
      prerelease: []
    });
    expect(v('0.4.2-t365.1+abc')).toEqual({
      major: 0,
      minor: 4,
      patch: 2,
      prerelease: ['t365', '1']
    });

    for (const bad of [
      '1.2.3-a..b',
      `${'9'.repeat(16)}.0.0`,
      `1.2.3-${'a'.repeat(260)}`,
      '0.4',
      '01.4.2',
      '0.4.2-01',
      'v0.4.2',
      '0.4.2-',
      'dev',
      ''
    ]) {
      expect(parseVersion(bad)).toBeInstanceOf(SemVerError);
    }
  });

  test('order by precedence: numbers, then a prerelease before its release, numeric identifiers first', () => {
    const order = [
      '0.4.2-alpha',
      '0.4.2-alpha.1',
      '0.4.2-alpha.beta',
      '0.4.2-beta.2',
      '0.4.2-beta.11',
      '0.4.2',
      '0.4.10',
      '0.5.0',
      '1.0.0'
    ];

    for (let index = 1; index < order.length; index += 1) {
      expect(
        compareVersions(v(order[index - 1] ?? ''), v(order[index] ?? ''))
      ).toBe(-1);
      expect(
        compareVersions(v(order[index] ?? ''), v(order[index - 1] ?? ''))
      ).toBe(1);
    }

    expect(compareVersions(v('0.4.2+a'), v('0.4.2+b'))).toBe(0);
  });
});

// spec: docs/specs/release/versions.md#who-requires-whom
describe('client ranges', () => {
  test("the spec's range admits its minor line and nothing outside it", () => {
    expect(fits('0.4.0', '>=0.4.0 <0.5.0')).toBe(true);
    expect(fits('0.4.9', '>=0.4.0 <0.5.0')).toBe(true);
    expect(fits('0.3.9', '>=0.4.0 <0.5.0')).toBe(false);
    expect(fits('0.5.0', '>=0.4.0 <0.5.0')).toBe(false);
  });

  test('every comparator operator', () => {
    expect(fits('1.2.3', '1.2.3')).toBe(true);
    expect(fits('1.2.4', '=1.2.3')).toBe(false);
    expect(fits('1.2.4', '>1.2.3')).toBe(true);
    expect(fits('1.2.3', '>1.2.3')).toBe(false);
    expect(fits('1.2.3', '<=1.2.3')).toBe(true);
    expect(fits('1.2.4', '<=1.2.3')).toBe(false);
  });

  test('caret and tilde as npm reads them', () => {
    expect(fits('1.9.9', '^1.2.3')).toBe(true);
    expect(fits('2.0.0', '^1.2.3')).toBe(false);
    expect(fits('0.2.9', '^0.2.3')).toBe(true);
    expect(fits('0.3.0', '^0.2.3')).toBe(false);
    expect(fits('0.0.3', '^0.0.3')).toBe(true);
    expect(fits('0.0.4', '^0.0.3')).toBe(false);
    expect(fits('1.2.9', '~1.2.3')).toBe(true);
    expect(fits('1.3.0', '~1.2.3')).toBe(false);
  });

  test("a prerelease is in only when a comparator names a prerelease of the same version (npm's rule)", () => {
    expect(fits('0.4.2-t365', '>=0.4.0 <0.5.0')).toBe(false);
    expect(fits('0.4.2-t365', '>=0.4.2-t365 <0.5.0')).toBe(true);
    expect(fits('0.4.3-rc', '>=0.4.2-t365 <0.5.0')).toBe(false);
    expect(fits('2.0.0-beta', '^1.2.3')).toBe(false);
  });

  test('forms this client does not read are errors, never a guess', () => {
    for (const bad of [
      '>=0.4.0, <0.5.0',
      '1.x',
      '*',
      '>=0.4.0 || 1.0.0',
      '',
      'latest'
    ]) {
      expect(parseRange(bad)).toBeInstanceOf(SemVerError);
    }
  });

  test('commas and alternatives are refused by name, so the release author sees what to change', () => {
    expect(messageOf(parseRange('>=0.4.0, <0.5.0'))).toContain(
      'separate comparators with spaces, not commas'
    );
    expect(messageOf(parseRange('>=0.4.0 || 1.0.0'))).toContain(
      'alternatives (||)'
    );
  });

  test("npm's prerelease rule: a prerelease is out of a range none of whose comparators names one of its version", () => {
    expect(fits('0.4.2-rc', '<=0.4.2')).toBe(false);
    expect(fits('0.4.2-rc', '<=0.4.2-rc')).toBe(true);
  });

  test("a caret's upper bound excludes the next major's prereleases (`<2.0.0-0`), not only the release", () => {
    expect(fits('2.0.0-alpha', '^1.2.3 >=2.0.0-alpha')).toBe(false);
    expect(fits('0.3.0-alpha', '~0.2.3 >=0.3.0-alpha')).toBe(false);
  });

  test("npm's limits, at their edges: 256 characters and Number.MAX_SAFE_INTEGER in each of the three numbers", () => {
    const max = String(Number.MAX_SAFE_INTEGER);
    const over = '9007199254740992';
    const at256 = `1.2.3-${'a'.repeat(250)}`;

    expect(at256.length).toBe(256);
    expect(parseVersion(at256)).not.toBeInstanceOf(SemVerError);
    expect(parseVersion(`${at256}a`)).toBeInstanceOf(SemVerError);

    for (const accepted of [`${max}.0.0`, `0.${max}.0`, `0.0.${max}`]) {
      expect(parseVersion(accepted)).not.toBeInstanceOf(SemVerError);
    }

    for (const refused of [`${over}.0.0`, `0.${over}.0`, `0.0.${over}`]) {
      expect(parseVersion(refused)).toBeInstanceOf(SemVerError);
    }
  });
});
