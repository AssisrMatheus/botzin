import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createDevShapeManifest } from './dev-shape-manifest.ts';

/** The sha256 of a text, in hex. */
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

// spec: docs/specs/game/engine/asset-bundles.md#cdn-layout
describe('createDevShapeManifest', () => {
  let tree = '';
  /** Writes a file, making its folders. */
  const put = (path: string, text: string) => {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, text);
  };
  /** The manifest over the temp tree's roots. */
  const manifestOf = () =>
    createDevShapeManifest({
      bot: join(tree, 'bot', 'player.ktx2.glb'),
      converted: join(tree, 'shapes'),
      particles: join(tree, 'shapes', 'particles'),
      scene: join(tree, 'scenes'),
      weapons: join(tree, 'weapons'),
      windArrow: join(tree, 'arrow.glb')
    });

  beforeEach(() => {
    tree = mkdtempSync(join(tmpdir(), 'dev-shapes-'));
  });
  afterEach(() => {
    rmSync(tree, { force: true, recursive: true });
  });

  test('hashes the bytes, so equal files under two routes share one hash', () => {
    put(join(tree, 'shapes', 'a', 'one.glb'), 'same bytes');
    put(join(tree, 'shapes', 'b', 'two.glb'), 'same bytes');
    put(join(tree, 'shapes', 'b', 'three.glb'), 'other bytes');
    put(join(tree, 'shapes', 'b', 'notes.txt'), 'not a shape');
    const { files } = manifestOf()();

    expect(files['/__dev/a/one.glb']?.sha256).toBe(sha('same bytes'));
    expect(files['/__dev/b/two.glb']?.sha256).toBe(sha('same bytes'));
    expect(files['/__dev/b/three.glb']?.sha256).toBe(sha('other bytes'));
    expect(files['/__dev/b/two.glb']?.bytes).toBe(10);
    expect(files['/__dev/b/two.glb']?.kind).toBe('gltf');
  });

  test('serves exactly the dev server routes, with the weapons and particles prefixes', () => {
    put(join(tree, 'scenes', 'rock.glb'), 'r');
    put(join(tree, 'shapes', 'tree.glb'), 't');
    put(join(tree, 'weapons', 'Cannon', 'weapon.ktx2.glb'), 'w');
    put(join(tree, 'shapes', 'particles', 'shockwave.glb'), 's');
    put(join(tree, 'bot', 'player.ktx2.glb'), 'b');
    put(join(tree, 'arrow.glb'), 'a');
    const manifest = manifestOf()();

    expect(Object.keys(manifest.files).sort()).toEqual([
      '/__dev/bot01.ktx2.glb',
      '/__dev/particles/shockwave.glb',
      '/__dev/rock.glb',
      '/__dev/tree.glb',
      '/__dev/weapons/Cannon/weapon.ktx2.glb',
      '/__dev/windarrow.glb'
    ]);
    expect(manifest.roles.shapes).toEqual(Object.keys(manifest.files));
    expect(manifest.bundle).toBe('dev/shapes');
    expect(
      manifest.files['/__dev/weapons/Cannon/weapon.ktx2.glb']?.sha256
    ).toBe(sha('w'));
  });

  test('the first root wins a route', () => {
    put(join(tree, 'scenes', 'rock.glb'), 'scene copy');
    put(join(tree, 'shapes', 'rock.glb'), 'converted copy');

    expect(manifestOf()().files['/__dev/rock.glb']?.sha256).toBe(
      sha('scene copy')
    );
  });

  test('a rewritten file gets a new hash, whether its size or only its time changed', () => {
    const path = join(tree, 'shapes', 'a.glb');
    const pinned = new Date(1_700_000_000_000);
    const manifest = manifestOf();
    put(path, 'aaaa');
    utimesSync(path, pinned, pinned);
    expect(manifest().files['/__dev/a.glb']?.sha256).toBe(sha('aaaa'));

    // The size changes and the time does not.
    writeFileSync(path, 'bbbbbb');
    utimesSync(path, pinned, pinned);
    expect(manifest().files['/__dev/a.glb']?.sha256).toBe(sha('bbbbbb'));

    // The time changes and the size does not.
    writeFileSync(path, 'cccccc');
    const later = new Date(1_700_000_100_000);
    utimesSync(path, later, later);
    expect(manifest().files['/__dev/a.glb']?.sha256).toBe(sha('cccccc'));
  });

  test('an unchanged file is not read again', () => {
    const path = join(tree, 'shapes', 'a.glb');
    const pinned = new Date(1_700_000_000_000);
    const manifest = manifestOf();
    put(path, 'aaaa');
    utimesSync(path, pinned, pinned);
    const first = manifest().files['/__dev/a.glb']?.sha256;

    // Same size and time but other bytes: the cache answers, which is how it saves reads.
    writeFileSync(path, 'zzzz');
    utimesSync(path, pinned, pinned);
    expect(manifest().files['/__dev/a.glb']?.sha256).toBe(first);
  });
});
