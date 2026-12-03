// spec: docs/specs/release/offline.md#serving
import { expect, test } from 'bun:test';

import { manifestOf, ORIGIN } from '../../test/offline-site.ts';
import { indexRelease, routeRequest } from './worker-routes.ts';

const manifest = {
  ...(await manifestOf(
    '0123456789abcdef',
    {
      '/client/c/en/game/index.html': 'en',
      '/client/c/index.html': 'root',
      '/client/channels/stable.json': '{}',
      '/sim/s/botzin_sim.wasm': 'wasm'
    },
    { mutable: ['/client/channels/stable.json'] }
  )),
  client: 'c',
  navigation: {
    '/': '/client/c/index.html',
    '/client/c/en/game/': '/client/c/en/game/index.html'
  }
};
const index = indexRelease(manifest, '/offline.json');
/** The fake's `route`. */
const route = (url: string, mode = 'cors', method = 'GET', ranged = false) =>
  routeRequest(index, { method, mode, ranged, url: ORIGIN + url }, ORIGIN);

test('public and dated game landings check the network and retain their offline fallback', () => {
  expect(route('/', 'navigate')).toMatchObject({
    file: { url: '/client/c/index.html' },
    kind: 'entry'
  });
  expect(
    route('/client/c/en/game/?match&map=world_1', 'navigate')
  ).toMatchObject({
    file: { url: '/client/c/en/game/index.html' },
    kind: 'entry'
  });
  expect(route('/en?version=c', 'navigate')).toMatchObject({
    file: { url: '/client/c/en/game/index.html' },
    kind: 'entry'
  });
  expect(route('/en?lobby=x', 'navigate')).toMatchObject({
    kind: 'entry',
    offlineUrl: ORIGIN + '/en/game?lobby=x&version=c'
  });
  expect(route('/en?version=other', 'navigate')).toEqual({ kind: 'network' });
  expect(route('/client/other/en/', 'navigate')).toEqual({ kind: 'network' });
});

test('release files are cached, mutable ones network-first, the manifest is the worker’s own', () => {
  expect(route('/sim/s/botzin_sim.wasm')).toMatchObject({ kind: 'release' });
  expect(route('/client/channels/stable.json')).toMatchObject({
    kind: 'mutable'
  });
  expect(route('/offline.json')).toEqual({ kind: 'manifest' });
});

test('only release files can answer ranges, other methods and unlisted targets go to the network', () => {
  expect(route('/sim/s/botzin_sim.wasm', 'cors', 'POST')).toEqual({
    kind: 'network'
  });
  expect(route('/sim/s/botzin_sim.wasm', 'cors', 'GET', true)).toMatchObject({
    kind: 'range'
  });
  expect(route('/sim/s/botzin_sim.wasm?v=2')).toEqual({ kind: 'network' });
  expect(route('/classic-directory')).toEqual({ kind: 'network' });
  expect(
    routeRequest(
      index,
      { method: 'GET', mode: 'cors', ranged: false, url: 'https://cdn.test/x' },
      ORIGIN
    )
  ).toEqual({ kind: 'network' });
});

test('only exact external content entries are served from the offline cache', () => {
  const url = 'https://cdn.test/art/assets/v/sky.ktx2';
  const external = indexRelease(
    {
      ...manifest,
      files: [
        ...manifest.files,
        {
          bytes: 123,
          mutable: false,
          sha256: 'a'.repeat(64),
          shell: false,
          url
        }
      ]
    },
    '/offline.json'
  );
  /** Routes one external GET from the controlled page. */
  const get = (requested: string, mode = 'cors') =>
    routeRequest(
      external,
      { method: 'GET', mode, ranged: false, url: requested },
      ORIGIN
    );
  expect(get(url).kind).toBe('release');
  for (const other of [
    url + '?q=1',
    url.replace('cdn.test', 'other.test'),
    url + '/other'
  ])
    expect(get(other).kind).toBe('network');
  expect(get(url, 'navigate').kind).toBe('network');
});

test('only optional generated files in the exact pinned game bundle use its catalog', () => {
  const contentBase = 'https://cdn.test/botzin';
  const base = contentBase + '/assets/' + manifest.assets + '/game/';
  const catalog = {
    bytes: 1,
    mutable: false,
    sha256: 'a'.repeat(64),
    shell: true,
    url: base + 'manifest.json'
  };
  const indexed = indexRelease(
    { ...manifest, contentBase, files: [...manifest.files, catalog] },
    '/offline.json'
  );
  /** Routes a request from the controlled shell. */
  const get = (url: string, mode = 'cors') =>
    routeRequest(indexed, { method: 'GET', mode, ranged: false, url }, ORIGIN);
  for (const key of [
    'files/material-maps.json',
    'files/material-maps/xyz/abc.ktx2'
  ])
    expect(get(base + key)).toEqual({
      catalog,
      key,
      kind: 'material',
      url: base + key
    });
  for (const other of [
    base + 'files/other/abc.ktx2',
    base + 'files/material-maps/abc.ktx2?x',
    base.replace('cdn.test', 'outside.test') + 'files/material-maps.json',
    base.replace('/game/', '/maps/') + 'files/material-maps.json',
    base + 'files/material-maps/../outside.ktx2'
  ])
    expect(get(other).kind).toBe('network');
  expect(get(base + 'files/material-maps.json', 'navigate').kind).toBe(
    'network'
  );
});
