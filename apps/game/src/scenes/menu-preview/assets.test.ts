import { expect, test } from 'bun:test';

import { loadPreviewAsset } from './assets.ts';

const BASE = 'https://assets.example.test/game/';
const VERSION = '2026-11-24-12.0.0';

test('development requests the converted preview through the narrow dev route', async () => {
  const signal = new AbortController().signal;
  const asset = await loadPreviewAsset('bot01', signal, {
    base: BASE,
    dev: true,
    /** Serves the local preview file. */
    fetch: (url, options) => {
      expect(url).toBe('/__dev/player/bot01/player_view.ktx2.glb');
      expect(options.signal).toBe(signal);
      return Promise.resolve(new Response('glb'));
    },
    version: 'dev'
  });
  expect(asset?.data.byteLength).toBe(3);
});

// INV-RELEASE-002
test('release follows the pinned index and fetches only the preview file listed in the bot manifest', async () => {
  const bundle = 'bots/botg2_02';
  const index = new URL(`${VERSION}/index.json`, BASE).href;
  const manifest = new URL(
    '2026-11-21-12.0.0/bots/botg2_02/manifest.json',
    BASE
  ).href;
  const path = 'data/shapes/player/botg2_02/player_view.ktx2.glb';
  const body = 'data/shapes/player/botg2_02/player.ktx2.glb';
  const file = { bytes: 3, kind: 'gltf', sha256: '0'.repeat(64) };
  const preview = new URL(path, manifest).href;
  const versions = [VERSION, '2026-11-23-12.0.0'];
  for (const assets of versions) {
    const urls: string[] = [];
    const asset = await loadPreviewAsset(
      'botg2_02',
      new AbortController().signal,
      {
        base: BASE,
        dev: false,
        /** Stubs just the index, manifest and preview, recording every file read. */
        fetch: (url) => {
          urls.push(url);
          if (url === index)
            return Promise.resolve(
              Response.json({
                assets,
                bundles: {
                  [bundle]: '../2026-11-21-12.0.0/bots/botg2_02/manifest.json'
                }
              })
            );
          if (url === manifest)
            return Promise.resolve(
              Response.json({
                bundle,
                dependencies: ['effects/common'],
                files: { [body]: file, [path]: file },
                roles: { player: [body], preview: [path] }
              })
            );
          return Promise.resolve(new Response('glb'));
        },
        version: VERSION
      }
    );
    if (assets === VERSION) {
      expect(urls).toEqual([index, manifest, preview]);
      expect(asset?.directory).toBe(new URL('.', preview).href);
      expect(asset?.data.byteLength).toBe(3);
    } else {
      expect(urls).toEqual([index]);
      expect(asset).toBeUndefined();
    }
  }
});

test('a current release reads only the indexed tier and skips the older bot preview manifest', async () => {
  const index = new URL(`${VERSION}/index.json`, BASE).href;
  const preview = new URL(
    `${VERSION}/game/files/player/bot01/player_view.low.ktx2.glb`,
    BASE
  ).href;
  const urls: string[] = [];
  const asset = await loadPreviewAsset('bot01', new AbortController().signal, {
    base: BASE,
    dev: false,
    /** Only the index and selected tier should be fetched. */
    fetch: (url) => {
      urls.push(url);
      return Promise.resolve(
        url === index
          ? Response.json({
              assets: VERSION,
              bundles: {
                'bots/bot01': 'bots/bot01/manifest.json',
                'game/files': 'game/files/manifest.json'
              }
            })
          : new Response('glb')
      );
    },
    /** Represents the renderer's resolved low tier URL. */
    pickUrl: () => preview,
    version: VERSION
  });
  expect(urls).toEqual([index, preview]);
  expect(asset?.data.byteLength).toBe(3);
});
