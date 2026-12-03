// spec: docs/specs/release/offline.md#readiness
import { expect, test } from 'bun:test';

import type { OfflineState } from '../../pwa/offline-client.ts';

import { offlineActions, soloMap } from './offline-view.ts';

const release = {
  assets: 'a',
  client: 'c',
  id: '0123456789abcdef',
  maps: ['world_1'],
  sim: 's',
  totalBytes: 64 * 1_048_576
};
const base: OfflineState = {
  online: true,
  phase: 'shell',
  release,
  updateReady: false
};

test('background preparation needs no menu controls', () => {
  for (const phase of [
    'unsupported',
    'unavailable',
    'preparing',
    'downloading'
  ] as const)
    expect(offlineActions({ ...base, phase })).toEqual([]);
});

test('solo, retry and update stay available when actionable', () => {
  expect(
    offlineActions({
      ...base,
      online: false,
      phase: 'ready',
      updateReady: true
    })
  ).toEqual(['update', 'solo']);
  expect(offlineActions(base)).toEqual(['download']);
  expect(offlineActions({ ...base, online: false })).toEqual([]);
  expect(offlineActions({ ...base, phase: 'failed' })).toEqual(['retry']);
  expect(offlineActions({ ...base, online: false, phase: 'failed' })).toEqual(
    []
  );
  expect(
    offlineActions({
      ...base,
      phase: 'ready',
      release: { ...release, maps: [] }
    })
  ).toEqual([]);
});

test('solo prefers world_1', () => {
  expect(soloMap(['swamp', 'world_1'])).toBe('world_1');
  expect(soloMap(['swamp'])).toBe('swamp');
  expect(soloMap([])).toBeUndefined();
});
