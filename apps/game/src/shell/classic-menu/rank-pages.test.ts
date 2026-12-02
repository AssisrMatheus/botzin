// spec: docs/specs/ui/classic-menu.md#rank
import { expect, test } from 'bun:test';

import type { RankingPage } from '../../account/account-api.ts';

import { entryAt, missingPages, pageOf } from './rank-pages.ts';

/** A page of `size` rows from `offset`, the row at `n` named `n<index>`. */
const page = (offset: number, size = 50): RankingPage => ({
  entries: Array.from({ length: size }, (_, i) => ({
    level: 1,
    patent: 1,
    points: 0,
    position: offset + i + 1,
    username: `n${String(offset + i)}`
  })),
  offset,
  pageSize: 50,
  total: 120
});

test('rows map to pages of 50 and entries come from the loaded page only', () => {
  expect(pageOf(0)).toBe(0);
  expect(pageOf(49)).toBe(0);
  expect(pageOf(50)).toBe(1);
  const pages = new Map([[1, page(50)]]);
  expect(entryAt(pages, 55)?.username).toBe('n55');
  expect(entryAt(pages, 49)).toBeUndefined();
  expect(entryAt(pages, 100)).toBeUndefined();
});

test('lazy loading asks for the pages above and below the rows in view, never loaded or in-flight ones', () => {
  const base = {
    failed: new Set<number>(),
    inflight: new Set<number>(),
    loaded: new Map([[1, page(50)]]),
    total: 120
  };
  // Rows 45..105 span pages 0, 1 and 2; page 1 is loaded.
  expect(missingPages({ ...base, first: 45, last: 105 })).toEqual([0, 2]);
  // Page 0 is on the way: only page 2 is new.
  expect(
    missingPages({ ...base, first: 45, inflight: new Set([0]), last: 105 })
  ).toEqual([2]);
  // A failed page waits for an explicit retry.
  expect(
    missingPages({ ...base, failed: new Set([0, 2]), first: 45, last: 105 })
  ).toEqual([]);
});

test('the page under the middle of the view comes first and rows past the end are never asked for', () => {
  const base = {
    failed: new Set<number>(),
    inflight: new Set<number>(),
    loaded: new Map<number, RankingPage>(),
    total: 1000
  };
  expect(missingPages({ ...base, first: 40, last: 160 })).toEqual([1, 2, 0, 3]);
  expect(missingPages({ ...base, first: 990, last: 1100 })).toEqual([19]);
  expect(missingPages({ ...base, first: 1200, last: 1300 })).toEqual([]);
});
