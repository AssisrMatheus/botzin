// T-214: the pure site extraction of the allocation gate, on a hand-built profile.
import { describe, expect, test } from 'bun:test';

import {
  acceptedFor,
  moduleOf,
  portSites,
  type ProfileNode,
  sourcePath,
  unacceptedSites
} from './allocation-profile.ts';

/** A call-tree node. */
const node = (
  id: number,
  url: string,
  functionName: string,
  selfSize: number,
  children: ProfileNode[] = []
): ProfileNode => ({
  callFrame: { columnNumber: 0, functionName, lineNumber: 9, url },
  children,
  id,
  selfSize
});

const hud = 'http://127.0.0.1:4321/src/match/match-hud.ts';
const three =
  'http://127.0.0.1:4321/node_modules/.vite-e2e-1/deps/three_webgpu.js';

describe('allocation sites', () => {
  test('maps urls to repository paths without the per-run cache directory', () => {
    expect(sourcePath(hud)).toBe('src/match/match-hud.ts');
    expect(sourcePath(three)).toBe('vite-deps/three_webgpu.js');
    expect(sourcePath('file:///x/botzin/packages/sim/src/a/b.ts')).toBe(
      'packages/sim/src/a/b.ts'
    );
    expect(moduleOf('src/match/match-hud.ts')).toBe('game/match');
  });

  test('lists sites with a port frame and ignores the rest', () => {
    const profile = {
      head: node(1, '', '(root)', 0, [
        node(2, hud, 'toMatchHud', 100, [node(3, '', 'Array', 40)]),
        node(4, three, 'render', 500)
      ])
    };
    const sites = portSites(profile);

    expect(sites.map((site) => [site.module, site.bytes, site.origin])).toEqual(
      [
        ['game/match', 100, 'port'],
        ['game/match', 40, 'browser']
      ]
    );
    expect(unacceptedSites(sites)).toHaveLength(2);
    expect(
      unacceptedSites(sites, [{ key: sites[0]?.key ?? '', reason: 'x' }])
    ).toHaveLength(1);
  });

  const pipeline = 'http://127.0.0.1:4321/src/renderer/pipeline.ts';
  const lighting = 'http://127.0.0.1:4321/src/renderer/scene-lighting.ts';

  const radar = 'http://127.0.0.1:4321/src/renderer/radar.ts';

  test('attributes a port call into a listed engine render path to the engine', () => {
    const profile = {
      head: node(1, '', '(root)', 0, [
        node(2, pipeline, 'render', 0, [
          node(3, three, 'render', 0, [
            node(4, three, '_renderScene', 0, [
              node(5, three, 'getCacheKey', 900)
            ])
          ])
        ]),
        // Another `render` of three.js with no `_renderScene` below it is not the engine path.
        node(6, radar, 'render', 0, [node(7, three, 'render', 70)])
      ])
    };
    const sites = portSites(profile);
    const engine = sites.find((site) => site.frame.includes('pipeline.ts'));
    const other = sites.find((site) => site.frame.includes('radar.ts'));

    expect(engine?.origin).toBe('three');
    expect(
      engine === undefined ? undefined : acceptedFor(engine)
    ).toBeDefined();
    expect(other?.bytes).toBe(70);
    expect(other === undefined ? true : acceptedFor(other) === undefined).toBe(
      true
    );
    expect(unacceptedSites(sites)).toHaveLength(1);
  });

  test('decides engine-or-port per allocation, whatever order the engine entry allocates in', () => {
    const profile = {
      head: node(1, '', '(root)', 0, [
        node(2, pipeline, 'render', 0, [
          // The entry allocates itself first; its later call reaches `_renderScene`.
          node(3, three, 'render', 50, [
            node(4, three, '_renderScene', 0, [
              node(5, three, 'getCacheKey', 900)
            ])
          ])
        ])
      ])
    };
    const sites = portSites(profile);

    expect(sites).toHaveLength(1);
    expect(sites[0]?.engine).toBe(true);
    expect(sites[0]?.bytes).toBe(950);
    expect(unacceptedSites(sites)).toHaveLength(0);
  });

  test('keeps the port allocation of a pair apart from its engine allocation', () => {
    const profile = {
      head: node(1, '', '(root)', 0, [
        node(2, pipeline, 'render', 0, [
          node(3, three, 'render', 70),
          node(4, three, 'render', 0, [node(5, three, '_renderScene', 900)])
        ])
      ])
    };
    const sites = portSites(profile);

    expect(sites.map((site) => [site.engine, site.bytes]).sort()).toEqual([
      [false, 70],
      [true, 900]
    ]);
    expect(unacceptedSites(sites)).toHaveLength(1);
  });

  test('keeps a port callback below an engine render a port site', () => {
    const profile = {
      head: node(1, '', '(root)', 0, [
        node(2, pipeline, 'render', 0, [
          node(3, three, 'render', 0, [
            node(4, three, '_renderScene', 0, [
              node(5, lighting, 'update', 300)
            ])
          ])
        ])
      ])
    };
    const sites = portSites(profile);

    expect(sites).toHaveLength(1);
    expect(sites[0]?.origin).toBe('port');
    expect(sites[0]?.module).toBe('game/renderer');
    expect(unacceptedSites(sites)).toHaveLength(1);
  });
});
