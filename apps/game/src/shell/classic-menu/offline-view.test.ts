// spec: docs/specs/release/offline.md#readiness
import { expect, test } from 'bun:test';

import type { OfflineState } from '../../pwa/offline-client.ts';

import { megabytes, offlineView, soloMap } from './offline-view.ts';

const release = {
  assets: 'a',
  client: 'c',
  id: '0123456789abcdef',
  maps: ['world_1'],
  sim: 's',
  totalBytes: 64 * 1_048_576
};
const base: OfflineState = {
  installable: false,
  installed: false,
  online: true,
  phase: 'shell',
  release,
  updateReady: false
};

test('hidden where offline play cannot run', () => {
  expect(offlineView({ ...base, phase: 'unsupported' })).toBeUndefined();
  expect(offlineView({ ...base, phase: 'unavailable' })).toBeUndefined();
});

test('a cached shell offers the download with its size; offline it offers nothing to download', () => {
  expect(offlineView(base)).toMatchObject({
    actions: ['download'],
    size: 64,
    status: { key: 'shell' }
  });
  expect(offlineView({ ...base, online: false })?.actions).toEqual([]);
});

test('a download shows its progress in megabytes', () => {
  expect(
    offlineView({
      ...base,
      phase: 'downloading',
      progress: { doneBytes: 16 * 1_048_576, totalBytes: 64 * 1_048_576 }
    })
  ).toMatchObject({
    progress: { done: 16, fraction: 0.25, total: 64 },
    status: { key: 'downloading' }
  });
});

test('ready offers solo; with no connection it says only solo plays', () => {
  expect(offlineView({ ...base, phase: 'ready' })).toMatchObject({
    actions: ['solo'],
    status: { key: 'ready', size: 64 }
  });
  expect(
    offlineView({ ...base, online: false, phase: 'ready' })?.status
  ).toEqual({ key: 'no_connection' });
  expect(
    offlineView({ ...base, phase: 'ready', release: { ...release, maps: [] } })
      ?.actions
  ).toEqual([]);
});

test('a failure is an error that can be retried; install and update come first', () => {
  expect(
    offlineView({ ...base, error: 'quota', phase: 'failed' })
  ).toMatchObject({
    actions: ['retry'],
    status: { key: 'failed', reason: 'quota' },
    tone: 'error'
  });
  expect(
    offlineView({
      ...base,
      installable: true,
      phase: 'ready',
      updateReady: true
    })?.actions
  ).toEqual(['update', 'install', 'solo']);
});

test('sizes round to whole megabytes, at least one; solo prefers world_1', () => {
  expect(megabytes(0)).toBe(0);
  expect(megabytes(10)).toBe(1);
  expect(megabytes(3 * 1_048_576)).toBe(3);
  expect(soloMap(['swamp', 'world_1'])).toBe('world_1');
  expect(soloMap(['swamp'])).toBe('swamp');
  expect(soloMap([])).toBeUndefined();
});
