import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { staleContentMaps } from './release-content.ts';

/** A manifest as `sim-derive` writes it, derived from content with hash `source`. */
const manifestOf = (source: string) => ({
  content: { sha256: source, sourceSha256: source }
});

describe('staleContentMaps', () => {
  // spec: docs/specs/release/versions.md#static-release-staging
  test('packs derived from the shipped content are current', () => {
    expect(
      staleContentMaps('aa'.repeat(32), {
        swamp: manifestOf('aa'.repeat(32)),
        world_1: manifestOf('aa'.repeat(32))
      })
    ).toEqual([]);
  });

  // spec: docs/specs/release/versions.md#static-release-staging
  test('a pack derived from older content, or with no recorded source, is named', () => {
    expect(
      staleContentMaps('aa'.repeat(32), {
        broken: {},
        swamp: manifestOf('bb'.repeat(32)),
        world_1: manifestOf('aa'.repeat(32))
      })
    ).toEqual([
      `broken was derived from content of unknown origin, not ${'aa'.repeat(6)}`,
      `swamp was derived from content ${'bb'.repeat(6)}, not ${'aa'.repeat(6)}`
    ]);
  });
});

/** Resolves a path from the repository root. */
const fromRoot = (path: string) =>
  fileURLToPath(new URL(`../../../../../${path}`, import.meta.url));

/** The hosted release's browser inputs: an LFS object, so a checkout without `git lfs pull` holds a pointer. */
const ARCHIVE = fromRoot('originals/release/browser-inputs.tar.zst');

/** Whether the archive is hydrated and `tar` reads zstd. */
const readable = () => {
  try {
    return (
      statSync(ARCHIVE).size > 1_000_000 &&
      Bun.spawnSync([
        'tar',
        '--zstd',
        '-tf',
        ARCHIVE,
        'work/sim/dev/world_1/manifest.json'
      ]).exitCode === 0
    );
  } catch {
    return false;
  }
};

describe('the hosted release inputs', () => {
  // spec: docs/specs/release/versions.md#static-release-staging
  test.skipIf(!readable())(
    'every derived map in the browser inputs archive was derived from the committed content',
    () => {
      const content = createHash('sha256')
        .update(
          readFileSync(
            fromRoot('packages/game-schema/fixtures/content.mvp.json')
          )
        )
        .digest('hex');
      const entries = new TextDecoder()
        .decode(Bun.spawnSync(['tar', '--zstd', '-tf', ARCHIVE]).stdout)
        .split('\n')
        .filter((entry) =>
          /^work\/sim\/dev\/[^/]+\/manifest\.json$/u.test(entry)
        );
      const manifests = Object.fromEntries(
        entries.map((entry) => [
          entry.split('/')[3] ?? entry,
          JSON.parse(
            new TextDecoder().decode(
              Bun.spawnSync(['tar', '--zstd', '-xOf', ARCHIVE, entry]).stdout
            )
          ) as unknown
        ])
      );

      expect(entries.length).toBeGreaterThan(0);
      expect(staleContentMaps(content, manifests)).toEqual([]);
    }
  );
});
