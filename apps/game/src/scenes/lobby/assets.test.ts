import { serve } from 'bun';
import { expect, test } from 'bun:test';

import { requireWorldAsset } from '../../engine/assets/world-asset-url.ts';
import { readLobbyAssets, readLobbyJson, readLobbyPack } from './assets.ts';
import { lobbyChoices, lobbyLocation } from './catalog.ts';

const version = '2026-11-21-22.30.0';
const older = '2026-11-21-22.29.0';
const prefix = '/private-lobby/assets/';
const bundle = 'lobby/world';
const indexPath = `${prefix}${version}/index.json`;
const packPath = `${prefix}${older}/${bundle}/`;
const paths = [
  'content.json',
  'data/missions/Islands.ter',
  'data/skies/ice/sky.json',
  'statics/bridge.ktx2.glb',
  'statics/bridge.dts',
  'data/interiors/station.glb',
  'data/shapes/player/botg2_01/player.ktx2.glb',
  'data/shapes/weapons/pistol/weapon.ktx2.glb'
];
const hash = 'b'.repeat(64);

/** A static host with an index that reuses an older manifest, as asset-pack writes it. */
const fixture = (manifestRef = `../${older}/${bundle}/manifest.json`) => {
  const requests: string[] = [];
  const content = { maps: { Islands: { spawns: [{ position: [1, 2, 3] }] } } };
  const files = Object.fromEntries(
    paths.map((path) => [
      path,
      {
        bytes: 4,
        kind: path.endsWith('.json')
          ? 'json'
          : path.endsWith('.glb')
            ? 'gltf'
            : 'binary',
        sha256: hash
      }
    ])
  );
  const server = serve({
    /** Only the release paths are served on this host. */
    fetch: (request) => {
      const { pathname } = new URL(request.url);
      requests.push(pathname);
      if (pathname === indexPath)
        return Response.json({
          assets: version,
          bundles: { [bundle]: manifestRef }
        });
      if (pathname === `${packPath}manifest.json`)
        return Response.json({
          bundle,
          dependencies: [],
          files,
          roles: { world: paths }
        });
      if (pathname === `${packPath}content.json`) return Response.json(content);
      if (paths.some((path) => pathname === `${packPath}${path}`))
        return new Response('data');
      return new Response(null, { status: 404 });
    },
    hostname: '127.0.0.1',
    port: 0
  });
  return { base: new URL(prefix, server.url).href, requests, server };
};

// spec: docs/specs/game/scenes/lobby.md#private-release-assets
test('the release lobby reads content, world and appearances from a private static pack', async () => {
  const { base, requests, server } = fixture();
  try {
    const { content, pack } = await readLobbyAssets(
      readLobbyJson,
      new AbortController().signal,
      { base, version }
    );
    if (pack === undefined) throw new Error('expected a release pack');
    expect(lobbyLocation(content, 'Islands').spawn).toEqual([1, 2, 3]);
    expect(lobbyChoices(undefined, pack.paths)).toMatchObject({
      bots: ['botg2_01'],
      guns: ['pistol']
    });

    for (const path of paths.slice(1)) {
      const url = requireWorldAsset(pack.url, path.toLowerCase());
      expect(new URL(url).pathname).toBe(`${packPath}${path}`);
      expect(await pack.hashOf(url)).toBe(hash);
      expect(await (await fetch(url)).text()).toBe('data');
    }
    expect(() => requireWorldAsset(pack.url, 'missing.glb')).toThrow(
      'Missing lobby asset: missing.glb'
    );
    expect(requests).toEqual([
      indexPath,
      `${packPath}manifest.json`,
      ...paths.map((path) => `${packPath}${path}`)
    ]);
  } finally {
    await server.stop(true);
  }
});

// spec: docs/specs/game/scenes/lobby.md#private-release-assets
test('an unavailable private release never falls back to dev and a manifest cannot redirect there', async () => {
  const { base, requests, server } = fixture('/__dev/assets/dev/shapes.json');
  const signal = new AbortController().signal;
  try {
    const missing = '2026-11-21-22.31.0';
    const reports = await Promise.allSettled([
      readLobbyPack({ base, version: missing }, readLobbyJson, signal),
      readLobbyPack({ base, version }, readLobbyJson, signal)
    ]);
    /** Reads the failure as text so assertions do not depend on the HTTP port. */
    const messageOf = (report: PromiseSettledResult<unknown>) => {
      if (report.status === 'fulfilled') return 'unexpected success';
      const reason: unknown = report.reason;
      return reason instanceof Error ? reason.message : String(reason);
    };
    expect(messageOf(reports[0])).toContain('returned 404');
    expect(messageOf(reports[1])).toContain(
      'Invalid private lobby manifest reference'
    );
    expect(requests.toSorted()).toEqual(
      [`${prefix}${missing}/index.json`, indexPath].toSorted()
    );
  } finally {
    await server.stop(true);
  }
});
