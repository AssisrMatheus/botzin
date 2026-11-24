// spec: docs/specs/release/offline.md#the-offline-manifest
import { expect, test } from 'bun:test';

import {
  OfflineManifestError,
  parseOfflineManifest,
  releaseMaps,
  serializeOfflineManifest
} from './offline-manifest.ts';

const SHA = 'a'.repeat(64);
const VALID = {
  assets: '2026-11-20-8.0.0',
  client: '2026-11-24-10.0.0',
  files: [
    {
      bytes: 10,
      sha256: SHA,
      shell: true,
      url: '/client/2026-11-24-10.0.0/index.html'
    },
    {
      bytes: 4,
      mutable: true,
      sha256: SHA,
      shell: true,
      url: '/client/channels/stable.json'
    },
    {
      bytes: 9,
      sha256: SHA,
      url: '/sim/2026-11-24-9.0.0/maps/world_1/terrain.ter'
    },
    {
      bytes: 9,
      sha256: SHA,
      url: '/sim/2026-11-24-9.0.0/maps/swamp/shapes.blob'
    }
  ],
  format: 1,
  id: '0123456789abcdef',
  navigation: { '/': '/client/2026-11-24-10.0.0/index.html' },
  sim: '2026-11-24-9.0.0',
  worker: '/client/2026-11-24-10.0.0/pwa-sw.js'
};

test('reads the pwa-stage document, defaulting the flags to false', () => {
  const manifest = parseOfflineManifest(VALID);
  if (manifest instanceof Error) throw manifest;
  expect(manifest.files[2]).toEqual({
    bytes: 9,
    mutable: false,
    sha256: SHA,
    shell: false,
    url: '/sim/2026-11-24-9.0.0/maps/world_1/terrain.ter'
  });
  expect(manifest.files[1]?.mutable).toBe(true);
  expect(releaseMaps(manifest)).toEqual(['swamp', 'world_1']);
});

test.each([
  ['another format', { ...VALID, format: 2 }],
  ['a short id', { ...VALID, id: 'abc' }],
  ['no files', { ...VALID, files: [] }],
  [
    'a URL with ..',
    { ...VALID, files: [{ bytes: 1, sha256: SHA, url: '/a/../b' }] }
  ],
  [
    'another origin',
    { ...VALID, files: [{ bytes: 1, sha256: SHA, url: '//evil.test/a' }] }
  ],
  ['a bad hash', { ...VALID, files: [{ bytes: 1, sha256: 'x', url: '/a' }] }],
  ['a URL twice', { ...VALID, files: [VALID.files[0], VALID.files[0]] }],
  [
    'a page to an unlisted file',
    { ...VALID, navigation: { '/': '/missing.html' } }
  ]
])('refuses %s', (_name, value) => {
  expect(parseOfflineManifest(value)).toBeInstanceOf(OfflineManifestError);
});

test('the form the worker serves and a cache keeps reads back as the same manifest', () => {
  const manifest = parseOfflineManifest(VALID);
  if (manifest instanceof Error) throw manifest;
  expect(
    parseOfflineManifest(JSON.parse(serializeOfflineManifest(manifest)))
  ).toEqual(manifest);
});
