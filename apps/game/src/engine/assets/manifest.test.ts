import { describe, expect, test } from 'bun:test';

import {
  manifestBytes,
  ManifestError,
  parseAssetsIndex,
  parseBundleManifest
} from './manifest.ts';

const HASH = 'f'.repeat(64);
const MANIFEST = {
  bundle: 'maps/world_1',
  dependencies: ['effects/common'],
  files: {
    'river.ogg': { bytes: 5, kind: 'audio', sha256: HASH },
    'sky.ktx2': { bytes: 10, colour: 'srgb', kind: 'ktx2', sha256: HASH }
  },
  roles: { ambient: ['river.ogg'], sky: ['sky.ktx2'] }
};

// spec: docs/specs/game/engine/asset-bundles.md#validation
describe('parseAssetsIndex', () => {
  test('accepts a released version and the development build`s dev', () => {
    expect(
      parseAssetsIndex({
        assets: '2026-11-17-22.4.9',
        bundles: { 'maps/world_1': 'maps/world_1/manifest.json' }
      })
    ).not.toBeInstanceOf(Error);
    expect(
      parseAssetsIndex({
        assets: 'dev',
        bundles: { 'bots/bot01': '../x/manifest.json' }
      })
    ).not.toBeInstanceOf(Error);
  });

  test('refuses anything off its schema', () => {
    for (const bad of [
      null,
      [],
      { assets: '1.0', bundles: { 'maps/a': 'm' } },
      { assets: 'dev', bundles: {} },
      { assets: 'dev', bundles: { Maps: 'm' } },
      { assets: 'dev', bundles: { 'maps/a': '' } },
      { assets: 'dev', bundles: { 'maps/a': 'm' }, extra: 1 }
    ]) {
      expect(parseAssetsIndex(bad)).toBeInstanceOf(ManifestError);
    }
  });
});

// spec: docs/specs/game/engine/asset-bundles.md#validation
describe('parseBundleManifest', () => {
  test('accepts a manifest and counts its bytes', () => {
    const parsed = parseBundleManifest(MANIFEST, 'maps/world_1');

    expect(parsed).not.toBeInstanceOf(Error);
    expect(parsed instanceof Error ? 0 : manifestBytes(parsed)).toBe(15);
  });

  test('refuses a manifest for another bundle, a bad file entry, or a role naming a missing file', () => {
    expect(parseBundleManifest(MANIFEST, 'maps/other')).toBeInstanceOf(
      ManifestError
    );
    expect(
      parseBundleManifest(
        {
          ...MANIFEST,
          files: { 'a.png': { bytes: -1, kind: 'image', sha256: HASH } }
        },
        'maps/world_1'
      )
    ).toBeInstanceOf(ManifestError);
    expect(
      parseBundleManifest(
        {
          ...MANIFEST,
          files: { 'a.png': { bytes: 1, kind: 'exe', sha256: HASH } }
        },
        'maps/world_1'
      )
    ).toBeInstanceOf(ManifestError);
    expect(
      parseBundleManifest(
        { ...MANIFEST, roles: { sky: ['nowhere.ktx2'] } },
        'maps/world_1'
      )
    ).toBeInstanceOf(ManifestError);
    expect(
      parseBundleManifest(
        { ...MANIFEST, dependencies: ['a/b', 'a/b'] },
        'maps/world_1'
      )
    ).toBeInstanceOf(ManifestError);
    expect(
      parseBundleManifest({ ...MANIFEST, extra: true }, 'maps/world_1')
    ).toBeInstanceOf(ManifestError);
  });
});
