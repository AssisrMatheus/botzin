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

test('other methods, ranges, queries, origins and unlisted files go to the network', () => {
  expect(route('/sim/s/botzin_sim.wasm', 'cors', 'POST')).toEqual({
    kind: 'network'
  });
  expect(route('/sim/s/botzin_sim.wasm', 'cors', 'GET', true)).toEqual({
    kind: 'network'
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
