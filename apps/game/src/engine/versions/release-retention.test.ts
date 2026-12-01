import { describe, expect, test } from 'bun:test';

import { VersionError } from './dated-version.ts';
import { foldersToCarry, parseRetainClients } from './release-retention.ts';

const A = '2026-11-17-22.4.9';
const B = '2026-11-18-1.0.0';
const C = '2026-11-19-2.3.4';

describe('parseRetainClients', () => {
  // spec: docs/specs/release/versions.md#static-release-staging
  test('the empty string retains no client and a list keeps its order without repeats', () => {
    expect(parseRetainClients('')).toEqual([]);
    expect(parseRetainClients(`${B},${A},${B}`)).toEqual([B, A]);
  });

  // spec: docs/specs/release/versions.md#static-release-staging
  test('a malformed or padded entry is refused', () => {
    for (const bad of [`${A},`, 'dev', '2026-11-17-22.04.9', '../x', ' ' + A])
      expect(() => parseRetainClients(bad)).toThrow(VersionError);
  });
});

describe('foldersToCarry', () => {
  // spec: docs/specs/release/versions.md#static-release-staging
  test('without a retain list every folder is carried', () => {
    for (const kind of ['assets', 'client', 'sim'] as const)
      expect(foldersToCarry(kind, [A, B, C], undefined, [])).toEqual([A, B, C]);
  });

  // spec: docs/specs/release/versions.md#static-release-staging
  test('a retain list keeps listed clients that exist, their pinned assets and every sim', () => {
    const ghost = '2025-1-1-0.0.0';
    expect(foldersToCarry('client', [A, B, C], [B, ghost], [])).toEqual([B]);
    expect(foldersToCarry('assets', [A, B, C], [B], [A])).toEqual([A]);
    expect(foldersToCarry('sim', [A, B, C], [B], [A])).toEqual([A, B, C]);
    expect(foldersToCarry('client', [A, B], [], [])).toEqual([]);
  });
});
