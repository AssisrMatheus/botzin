import { describe, expect, test } from 'bun:test';

import { FRAME_LAYOUT, INPUT_LAYOUT } from './abi.ts';
import {
  assetsBaseOf,
  baseMismatch,
  baseValue,
  buildRelease,
  buildValue,
  devAssetsBase
} from './build-versions.ts';

// spec: docs/specs/release/versions.md#when-versions-do-not-fit
describe('a build-time version', () => {
  test('is the value a release build was given', () => {
    expect(buildValue('2026-11-17-22.6.0', false)).toBe('2026-11-17-22.6.0');
  });

  test('is always `dev` in the dev server, whatever it was given', () => {
    expect(buildValue('2026-11-17-22.6.0', true)).toBe('dev');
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
        PUBLIC_BOTZIN_ASSETS_VERSION: '2026-11-17-22.4.9',
        PUBLIC_BOTZIN_CLIENT_VERSION: '2026-11-17-22.6.0'
      })
    ).toEqual({
      abi: { frame: [FRAME_LAYOUT], input: [1, INPUT_LAYOUT] },
      assets: '2026-11-17-22.4.9',
      client: '2026-11-17-22.6.0'
    });
  });

  test('takes each version from its own variable', () => {
    const release = buildRelease({
      DEV: false,
      PUBLIC_BOTZIN_CLIENT_VERSION: '2026-11-17-22.6.0'
    });

    expect(release.client).toBe('2026-11-17-22.6.0');
    expect(release.assets).toBe('dev');
  });
});

// spec: docs/specs/release/versions.md#serving
// spec: docs/specs/release/versions.md#serving
describe("a build's base against its declaration", () => {
  test('a release build fits only <client base>/<client>/, the base trimmed of trailing slashes', () => {
    expect(
      baseMismatch('2026-11-17-22.6.0', '/client', '/client/2026-11-17-22.6.0/')
    ).toBeUndefined();
    expect(
      baseMismatch('2026-11-17-22.6.0', '/game//', '/game/2026-11-17-22.6.0/')
    ).toBeUndefined();
    expect(baseMismatch('2026-11-17-22.6.0', '/client', '/')).toBe(
      'client 2026-11-17-22.6.0 is built at /, but is served at /client/2026-11-17-22.6.0/'
    );
    expect(
      baseMismatch('2026-11-17-22.6.0', '/client', '/client/2026-11-17-22.5.0/')
    ).toBeDefined();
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

// spec: docs/specs/release/versions.md#local-now-cdn-later
describe('the dev assets base', () => {
  test("is the dev server's route in Vite's dev mode and nothing outside it", () => {
    expect(devAssetsBase({ DEV: true })).toBe('/__dev/assets');
    expect(devAssetsBase({ DEV: false })).toBeUndefined();
  });
});

// spec: docs/specs/release/versions.md#static-release-staging
test('resolves assets under the configured CDN prefix and preserves explicit subtree overrides', () => {
  const env = { PUBLIC_ASSETS_BASE_URL: 'https://example.test/game/' };
  expect(assetsBaseOf(env)).toBe('https://example.test/game');
  expect(assetsBaseOf({ ...env, PUBLIC_BOTZIN_ASSETS_BASE: '/fixture' })).toBe(
    '/fixture'
  );
  expect(assetsBaseOf({})).toBe('/assets');
  expect(assetsBaseOf({ PUBLIC_BOTZIN_ASSETS_BASE: '/' })).toBe('/');
});
