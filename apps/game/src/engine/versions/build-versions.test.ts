import { describe, expect, test } from 'bun:test';

import { FRAME_LAYOUT, INPUT_LAYOUT } from './abi.ts';
import {
  baseMismatch,
  baseValue,
  buildRelease,
  buildValue
} from './build-versions.ts';

// spec: docs/specs/release/versions.md#when-versions-do-not-fit
describe('a build-time version', () => {
  test('is the value a release build was given', () => {
    expect(buildValue('0.4.2', false)).toBe('0.4.2');
  });

  test('is always `dev` in the dev server, whatever it was given', () => {
    expect(buildValue('0.4.2', true)).toBe('dev');
  });

  test('is `dev` when the build has none, an empty one or a non-string', () => {
    expect(buildValue(undefined, false)).toBe('dev');
    expect(buildValue('', false)).toBe('dev');
    expect(buildValue(5, false)).toBe('dev');
  });
});

// spec: docs/specs/release/versions.md#release-files
// spec: docs/specs/release/versions.md#when-versions-do-not-fit
describe("a build's declaration from its environment", () => {
  test('is `dev` for the client and the assets in the dev server, whatever the env holds', () => {
    const release = buildRelease({
      DEV: true,
      PUBLIC_BOTZIN_ASSETS_VERSION: 'y',
      PUBLIC_BOTZIN_CLIENT_VERSION: 'x'
    });

    expect(release.client).toBe('dev');
    expect(release.assets).toBe('dev');
  });

  test("is a release env's client version and assets pin, with this code's layouts", () => {
    expect(
      buildRelease({
        DEV: false,
        PUBLIC_BOTZIN_ASSETS_VERSION: '2026.11.17.1',
        PUBLIC_BOTZIN_CLIENT_VERSION: '0.4.2'
      })
    ).toEqual({
      abi: { frame: [FRAME_LAYOUT], input: [INPUT_LAYOUT] },
      assets: '2026.11.17.1',
      client: '0.4.2'
    });
  });

  test('takes each version from its own variable', () => {
    const release = buildRelease({
      DEV: false,
      PUBLIC_BOTZIN_CLIENT_VERSION: '0.4.2'
    });

    expect(release.client).toBe('0.4.2');
    expect(release.assets).toBe('dev');
  });
});

// spec: docs/specs/release/versions.md#serving
// spec: docs/specs/release/versions.md#serving
describe("a build's base against its declaration", () => {
  test('a release build fits only <client base>/<client>/, the base trimmed of trailing slashes', () => {
    expect(baseMismatch('0.4.2', '/client', '/client/0.4.2/')).toBeUndefined();
    expect(baseMismatch('0.4.2', '/game//', '/game/0.4.2/')).toBeUndefined();
    expect(baseMismatch('0.4.2', '/client', '/')).toBe(
      'client 0.4.2 is built at /, but is served at /client/0.4.2/'
    );
    expect(baseMismatch('0.4.2', '/client', '/client/0.4.1/')).toBeDefined();
  });

  test('a development build fits only the root', () => {
    expect(baseMismatch('dev', '/client', '/')).toBeUndefined();
    expect(baseMismatch('dev', '/client', '/client/dev/')).toBe(
      'client dev is built at /client/dev/, but is served at /'
    );
  });
});

describe('a base from the build configuration', () => {
  test('is the configured base, else the fallback for none, an empty one or a non-string', () => {
    expect(baseValue('/game/', '/client')).toBe('/game/');
    expect(baseValue(undefined, '/client')).toBe('/client');
    expect(baseValue('', '/assets')).toBe('/assets');
    expect(baseValue(5, '/assets')).toBe('/assets');
  });
});
