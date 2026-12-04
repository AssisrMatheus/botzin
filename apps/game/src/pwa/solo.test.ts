// spec: docs/specs/release/offline.md#solo-offline
import { expect, test } from 'bun:test';

import { matchParamsFromUrl } from '../pages/_page-params.ts';
import { soloMatchUrl } from './solo.ts';

test('a solo match is a local match on the release’s sim: no fragment, the player’s bot in both seats', () => {
  const href = soloMatchUrl(
    'https://botzin.test/client/c/en/?preset=classic#r=x&s=y',
    {
      botDef: 'Bot03Shape',
      channel: 1,
      items: ['SingleCannon'],
      map: 'world_1',
      sim: '2026-11-24-9.0.0'
    }
  );
  const url = new URL(href);
  expect(url.pathname).toBe('/client/c/en/');
  expect(url.hash).toBe('');
  const params = matchParamsFromUrl({ hash: url.hash, search: url.search });
  expect(params.room).toBeNull();
  expect(params.map).toBe('world_1');
  expect(params.versions.sim).toBe('2026-11-24-9.0.0');
  expect(params.setup.roster).toMatchObject([
    { botDef: 'Bot03Shape', team: 1 },
    { botDef: 'Bot03Shape', cpu: 'novice', team: 2 }
  ]);
});

test('a second-generation bot plays the G2 room', () => {
  const url = new URL(
    soloMatchUrl('https://botzin.test/', {
      botDef: 'BotG201Shape',
      channel: 1,
      items: ['SingleCannon'],
      map: 'world_1',
      sim: 's'
    })
  );
  expect(url.searchParams.get('difficulty')).toBe('g2');
});
