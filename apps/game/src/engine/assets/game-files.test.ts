// The game files seam: the dev routes for the version `dev`, the pinned version's lower-cased `game/files` bundle for a
// release, and the shape-URL prefix both roots share.
// spec: docs/specs/game/engine/asset-bundles.md#game-files-bundle
import { describe, expect, test } from 'bun:test';

import {
  DEV_FILES_ROOT,
  GAME_FILE_PREFIX,
  gameFilesRoot,
  gameFileUrlIn
} from './game-files.ts';

describe('the game files root', () => {
  test('a dev build reads the dev routes whatever its assets base', () => {
    expect(gameFilesRoot('dev', '/assets')).toBe(DEV_FILES_ROOT);
    expect(gameFilesRoot('dev', 'https://cdn.example/assets/')).toBe('/__dev/');
  });

  test('a release reads its pinned version under the assets base, one slash between parts', () => {
    expect(gameFilesRoot('2026-11-24-9.0.0', '/assets')).toBe(
      '/assets/2026-11-24-9.0.0/game/files/'
    );
    expect(
      gameFilesRoot('2026-11-24-9.0.0', 'https://cdn.example/assets//')
    ).toBe('https://cdn.example/assets/2026-11-24-9.0.0/game/files/');
  });
});

describe('a game file URL', () => {
  const release = gameFilesRoot('2026-11-24-9.0.0', '/assets');

  test('keeps the route as written on the dev routes, with or without its slash', () => {
    expect(gameFileUrlIn(DEV_FILES_ROOT, 'hud/reticleSpot.png')).toBe(
      '/__dev/hud/reticleSpot.png'
    );
    expect(gameFileUrlIn(DEV_FILES_ROOT, '/Islands.ter')).toBe(
      '/__dev/Islands.ter'
    );
  });

  test('lower-cases the route in a release, as the stager stores it', () => {
    expect(gameFileUrlIn(release, '/gui-font/Arial_14.json')).toBe(
      '/assets/2026-11-24-9.0.0/game/files/gui-font/arial_14.json'
    );
    expect(gameFileUrlIn(release, 'Rocks/Rock1/rock1.ktx2.glb')).toBe(
      '/assets/2026-11-24-9.0.0/game/files/rocks/rock1/rock1.ktx2.glb'
    );
  });

  test('shape parsers recognise either root', () => {
    const bot = new RegExp(`${GAME_FILE_PREFIX}(bot\\d+)\\.ktx2\\.glb$`, 'u');

    expect(bot.exec('/__dev/bot01.ktx2.glb')?.[1]).toBe('bot01');
    expect(bot.exec(gameFileUrlIn(release, 'bot01.ktx2.glb'))?.[1]).toBe(
      'bot01'
    );
    expect(bot.exec('/assets/bot01.ktx2.glb')).toBeNull();
  });
});
