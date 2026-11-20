// T-214: the pure site extraction of the allocation gate, on a hand-built profile.
import { describe, expect, test } from 'bun:test';

import {
  acceptedFor,
  citesRecordedRun,
  classOf,
  frameMarks,
  invalidLine,
  invalidReasons,
  keyPath,
  moduleOf,
  noteOf,
  portSites,
  type ProfileNode,
  type ProfileSample,
  reportedChecks,
  sourcePath,
  totalBytes,
  unacceptedSites,
  verdictOf
} from './allocation-profile.ts';
import { ACCEPTED_SITES, ENGINE_ENTRYPOINTS } from './allocation-sites.ts';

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

const hud = 'http://127.0.0.1:4321/src/scenes/match/match-hud.ts';
const three =
  'http://127.0.0.1:4321/node_modules/.vite-e2e-1/deps/three_webgpu.js';

describe('allocation sites', () => {
  test('maps urls to repository paths without the per-run cache directory', () => {
    expect(sourcePath(hud)).toBe('src/scenes/match/match-hud.ts');
    expect(sourcePath(three)).toBe('vite-deps/three_webgpu.js');
    expect(sourcePath('file:///x/botzin/packages/sim/src/a/b.ts')).toBe(
      'packages/sim/src/a/b.ts'
    );
    expect(moduleOf('src/scenes/match/match-hud.ts')).toBe('game/scenes/match');
    expect(moduleOf('src/scenes/match/sim/tick-driver.ts')).toBe(
      'game/scenes/match'
    );
    expect(moduleOf('src/scenes/registry.ts')).toBe('game/scenes');
    expect(moduleOf('apps/game/src/scenes/match/sim/sim-wasm.ts')).toBe(
      'game/scenes/match'
    );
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
        ['game/scenes/match', 100, 'port'],
        ['game/scenes/match', 40, 'browser']
      ]
    );
    expect(unacceptedSites(sites)).toHaveLength(2);
    expect(
      unacceptedSites(sites, [{ key: sites[0]?.key ?? '', reason: 'x' }])
    ).toHaveLength(1);
  });

  const pipeline = 'http://127.0.0.1:4321/src/render-kit/stack/pipeline.ts';
  const lighting =
    'http://127.0.0.1:4321/src/render-kit/stack/scene-lighting.ts';

  const radar = 'http://127.0.0.1:4321/src/scenes/match/hud/radar.ts';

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

  // V14 G16, G18, G19 (T-400 group B): the three.tsl chunk's updateBefore, hashed in its URL, is the listed engine
  // entry only with `_renderScene` below it.
  test('a call into the hashed three.tsl updateBefore is the engine with _renderScene below it, and judged without', () => {
    const tsl =
      'http://127.0.0.1:4321/node_modules/.vite-e2e-1/deps/three.tsl-C8SLHuoe.js';
    const pass =
      'http://127.0.0.1:4321/src/render-kit/stack/features/additive-pass.ts';
    const withRender = portSites({
      head: node(1, '', '(root)', 0, [
        node(2, pass, 'particlePass.updateBefore', 0, [
          node(3, tsl, 'updateBefore', 0, [node(4, three, '_renderScene', 900)])
        ])
      ])
    });
    const without = portSites({
      head: node(1, '', '(root)', 0, [
        node(2, pass, 'particlePass.updateBefore', 0, [
          node(3, tsl, 'updateBefore', 900)
        ])
      ])
    });

    expect(withRender.map((site) => site.engine)).toEqual([true]);
    expect(withRender[0]?.calleeKey).toBe(
      'vite-deps/three.tsl.js updateBefore'
    );
    expect(unacceptedSites(withRender)).toHaveLength(0);
    expect(without.map((site) => site.engine)).toEqual([false]);
    expect(unacceptedSites(without)).toHaveLength(1);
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
    expect(sites[0]?.module).toBe('game/render-kit');
    expect(unacceptedSites(sites)).toHaveLength(1);
  });
});

describe('allocation rule v2 (T-333)', () => {
  /** The marker's node. */
  const marker = (id: number) => node(id, '', '__allocFrameMark', 820_000);
  /** A port allocation site. */
  const siteNode = (id: number, name = 'update', size = 516) =>
    node(id, hud, name, size);
  /** A profile with a marker (node 10) and the given site nodes (ids 20...), and the samples. */
  const profileOf = (nodes: ProfileNode[], samples: ProfileSample[]) => ({
    head: node(1, '', '(root)', 0, [marker(10), ...nodes]),
    samples
  });
  /** One marker sample per frame 1..frames, ordinals 10, 20, ...; a site sample in frame f has ordinal 10*f - 5. */
  const marks = (frames: number): ProfileSample[] =>
    Array.from({ length: frames }, (_, i) => ({
      nodeId: 10,
      ordinal: 10 * (i + 1),
      size: 8200
    }));
  /** One sample of a site in frame `frame`. */
  const at = (nodeId: number, frame: number): ProfileSample => ({
    nodeId,
    ordinal: 10 * frame - 5,
    size: 516
  });
  /** The one site of a profile. */
  const only = (profile: ReturnType<typeof profileOf>) => {
    const site = portSites(profile).at(0);

    if (site === undefined) throw new Error('no site');

    return site;
  };

  test('splits the samples into frames at the marker and keeps the marker out of the sites', () => {
    const profile = profileOf(
      [siteNode(20)],
      [...marks(100), at(20, 5), at(20, 5), at(20, 60)]
    );
    const sites = portSites(profile);

    expect(frameMarks(profile).ordinals).toHaveLength(100);
    expect(sites).toHaveLength(1);
    expect(sites[0]?.samples).toBe(3);
    // The frame index is the number of marker samples before the sample.
    expect(sites[0]?.frames).toBe(2);
    expect(sites[0]?.firstFrame).toBe(4);
    expect(sites[0]?.lastFrame).toBe(59);
    expect(sites[0]?.sizes).toEqual({ '516': 3 });
    expect(sites[0]?.bins.reduce((a, b) => a + b, 0)).toBe(3);
    expect(sites[0]?.bins[0]).toBe(2);
    expect(sites[0]?.bins[5]).toBe(1);
    // The marker's bytes are not in the totals.
    expect(totalBytes(profile)).toBe(516);
  });

  test('ONE-OFF: two samples in one frame print and never fail', () => {
    const site = only(
      profileOf([siteNode(20)], [...marks(50), at(20, 7), at(20, 7)])
    );

    expect(classOf(site)).toBe('ONE-OFF');
    expect(verdictOf(site).fail).toBe(false);
    expect(unacceptedSites([site])).toHaveLength(0);
  });

  // Owner, 2026-11-19 (T-400): a single sample is an event's allocation, accepted as a kind.
  test('SINGLE: one sample passes as its own kind, and an accepted entry still applies', () => {
    const site = only(profileOf([siteNode(20)], [...marks(50), at(20, 7)]));

    expect(classOf(site)).toBe('SINGLE');
    expect(verdictOf(site)).toEqual({ fail: false, why: 'single' });
    expect(unacceptedSites([site])).toHaveLength(0);
    expect(
      verdictOf(site, [
        { key: site.key, maxFrames: 1, reason: 'lazy init', trigger: 'a.ts:1' }
      ]).fail
    ).toBe(false);
  });

  // Owner, 2026-11-19 (T-400): the allocation rule covers the three.js canvas only.
  test('a recurring site in the Solid UI passes as ui; the same site in the canvas code fails', () => {
    const site = only(
      profileOf(
        [siteNode(20)],
        [...marks(50), at(20, 7), at(20, 8), at(20, 9), at(20, 10), at(20, 11)]
      )
    );

    expect(classOf(site)).toBe('RECURRING');
    expect(verdictOf({ ...site, module: 'game/shell' })).toEqual({
      fail: false,
      why: 'ui'
    });
    expect(verdictOf({ ...site, module: 'game/pages' }).fail).toBe(false);
    // T-415: the UI's packages (`@botzin/ui`, `@botzin/ui-behaviours`) are the same UI; a canvas package is not.
    expect(verdictOf({ ...site, module: 'ui/motion' }).why).toBe('ui');
    expect(verdictOf({ ...site, module: 'ui-behaviours/scale' }).why).toBe(
      'ui'
    );
    expect(verdictOf({ ...site, module: 'ui-kit/x' }).fail).toBe(true);
    expect(verdictOf({ ...site, module: 'game/render-kit' }).fail).toBe(true);
  });

  // Owner, 2026-11-19 (T-400): a minimal amount is accepted; MINIMAL_SAMPLES (4) samples pass, a fifth fails.
  test('RECURRING: up to four samples pass as minimal; five fail', () => {
    const two = only(
      profileOf([siteNode(20)], [...marks(50), at(20, 7), at(20, 8)])
    );

    expect(classOf(two)).toBe('RECURRING');
    expect(verdictOf(two)).toEqual({ fail: false, why: 'minimal' });

    const four = only(
      profileOf(
        [siteNode(20)],
        [...marks(50), at(20, 7), at(20, 8), at(20, 9), at(20, 10)]
      )
    );

    expect(verdictOf(four)).toEqual({ fail: false, why: 'minimal' });

    const five = only(
      profileOf(
        [siteNode(20)],
        [...marks(50), at(20, 7), at(20, 8), at(20, 9), at(20, 10), at(20, 11)]
      )
    );

    expect(classOf(five)).toBe('RECURRING');
    expect(verdictOf(five).fail).toBe(true);
    expect(verdictOf(five).why).toBe('unaccepted RECURRING');
  });

  // V14 G12: the minimal floor counts samples, not frames.
  test('five samples in two frames fail; the floor counts samples, not frames', () => {
    const site = only(
      profileOf(
        [siteNode(20)],
        [...marks(50), at(20, 7), at(20, 7), at(20, 7), at(20, 8), at(20, 8)]
      )
    );

    expect(site.frames).toBe(2);
    expect(verdictOf(site)).toEqual({
      fail: true,
      why: 'unaccepted RECURRING'
    });
  });

  test('notes a RECURRING site that decays or starts late, and the verdict stays', () => {
    const early = only(
      profileOf(
        [siteNode(20)],
        [...marks(100), at(20, 3), at(20, 5), at(20, 9), at(20, 12), at(20, 20)]
      )
    );
    const late = only(
      profileOf(
        [siteNode(20)],
        [
          ...marks(100),
          at(20, 60),
          at(20, 70),
          at(20, 75),
          at(20, 80),
          at(20, 90)
        ]
      )
    );

    expect(noteOf(early)).toBe('DECAYING');
    expect(noteOf(late)).toBe('LATE');
    expect(verdictOf(early).fail).toBe(true);
    expect(verdictOf(late).fail).toBe(true);
  });

  test('an accepted site fails above its maxFrames and without a bound', () => {
    const site = only(
      profileOf(
        [siteNode(20)],
        [...marks(100), at(20, 3), at(20, 9), at(20, 20)]
      )
    );
    const entry = { key: site.key, reason: 'once per turn', trigger: 'a.ts:1' };

    expect(verdictOf(site, [{ ...entry, maxFrames: 3 }]).fail).toBe(false);
    expect(verdictOf(site, [{ ...entry, maxFrames: 2 }]).fail).toBe(true);
    expect(verdictOf(site, [{ ...entry, maxFrames: 2 }]).why).toContain(
      'maxFrames'
    );
    expect(verdictOf(site, [entry]).fail).toBe(true);
    expect(
      verdictOf(site, [{ key: site.key, maxFrames: 9, reason: 'x' }]).why
    ).toBe('accepted without maxFrames and trigger');
  });

  test('warm-up: passes when decayed, fails on a sample in the second half', () => {
    /** A warm-up entry citing a recorded run. */
    const entry = (key: string) => ({
      key,
      kind: 'warm-up' as const,
      reason: 'JIT warm-up; absent in work/t-333/diagnostic-120s'
    });
    const decayed = only(
      profileOf([siteNode(20)], [...marks(100), at(20, 3), at(20, 30)])
    );
    const flat = only(
      profileOf(
        [siteNode(20)],
        [...marks(100), at(20, 3), at(20, 30), at(20, 80)]
      )
    );

    expect(verdictOf(decayed, [entry(decayed.key)]).fail).toBe(false);
    expect(verdictOf(flat, [entry(flat.key)]).fail).toBe(true);
    expect(verdictOf(flat, [entry(flat.key)]).why).toContain('second half');
  });

  test('warm-up: fails when the reason cites no recorded run under work/', () => {
    const site = only(
      profileOf([siteNode(20)], [...marks(100), at(20, 3), at(20, 30)])
    );
    const verdict = verdictOf(site, [
      { key: site.key, kind: 'warm-up', reason: 'V8 tier-up' }
    ]);

    expect(verdict.fail).toBe(true);
    expect(verdict.why).toContain('recorded run');
  });

  test('maxFrames: a bound of 1 fails a site that recurs, one of 12 passes a per-turn site', () => {
    const site = only(
      profileOf(
        [siteNode(20)],
        [...marks(200), ...[5, 40, 90, 150].map((f) => at(20, f))]
      )
    );
    const base = { key: site.key, reason: 'r', trigger: 't' };

    expect(verdictOf(site, [{ ...base, maxFrames: 1 }]).fail).toBe(true);
    expect(verdictOf(site, [{ ...base, maxFrames: 12 }]).fail).toBe(false);
  });

  test('INVALID: a Vite update, a reload or a HUD status other than ready', () => {
    const good = {
      startOrigin: 5,
      status: 'ready',
      stopOrigin: 5,
      updates: ['[vite] connected.', '[vite] connecting...']
    };

    expect(invalidReasons(good)).toEqual([]);
    expect(
      invalidReasons({
        ...good,
        updates: ['[vite] hot updated: /src/scenes/match/hud/radar.ts']
      })
    ).toHaveLength(1);
    expect(
      invalidReasons({
        ...good,
        updates: ['[vite] css hot updated: /x.css', '[hmr] a failed']
      })
    ).toHaveLength(2);
    expect(
      invalidReasons({
        ...good,
        updates: ['[vite] server connection lost. Polling for restart...']
      })
    ).toHaveLength(1);
    expect(invalidReasons({ ...good, stopOrigin: 6 })[0]).toContain('reloaded');
    expect(invalidReasons({ ...good, status: 'loading' })[0]).toContain(
      'HUD status'
    );
  });

  test('an INVALID run prints INVALID lines and no line starting FAIL (T-334)', () => {
    const line = invalidLine(
      'real-clock',
      ['page reloaded', 'no shot'],
      'work/p.json'
    );

    expect(line.startsWith('INVALID ')).toBe(true);
    expect(line).toContain('page reloaded; no shot');
    expect(line.startsWith('FAIL')).toBe(false);

    const failing = [
      { detail: '{}', name: 'a valid window failed', ok: false }
    ];

    // The run ended INVALID: the valid window's FAIL check is not reported, so run.ts prints no `FAIL [dev] ...` line.
    expect(reportedChecks(failing, true)).toEqual([]);
    expect(reportedChecks(failing, false)).toEqual(failing);
  });
});

describe('keyPath (owner, 2026-11-19, T-400)', () => {
  test('drops a pre-bundled chunk hash and the checkout directory of a package file', () => {
    expect(keyPath('vite-deps/three.tsl-C8SLHuoe.js')).toBe(
      'vite-deps/three.tsl.js'
    );
    expect(keyPath('vite-deps/three_webgpu.js')).toBe(
      'vite-deps/three_webgpu.js'
    );
    // V14 G13: only an 8-character hash goes; `solid-js` keeps its name (a real chunk of this app).
    expect(keyPath('vite-deps/solid-js-BoPXwvc5.js')).toBe(
      'vite-deps/solid-js.js'
    );
    expect(keyPath('vite-deps/@solidjs_web-By4OHlVS.js')).toBe(
      'vite-deps/@solidjs_web.js'
    );
    expect(keyPath('vite-deps/three-mesh-bvh.js')).toBe(
      'vite-deps/three-mesh-bvh.js'
    );
    expect(
      keyPath(
        'home/user/botzin/work/wt/gate400/packages/terrain-view/src/terrain-factory.ts'
      )
    ).toBe('packages/terrain-view/src/terrain-factory.ts');
    expect(keyPath('packages/terrain/src/terrain-wasm.ts')).toBe(
      'packages/terrain/src/terrain-wasm.ts'
    );
    expect(keyPath('src/scenes/match/driver.ts')).toBe(
      'src/scenes/match/driver.ts'
    );
  });
});

// V14 G20, G21 (T-400): every accepted entry is well formed, whether or not a run shows its site.
describe('the accepted list', () => {
  /** A key with each part's path in its `keyPath` form. */
  const normal = (key: string) =>
    key
      .split(' => ')
      .map((part) => {
        const space = part.lastIndexOf(' ');

        return keyPath(part.slice(0, space)) + part.slice(space);
      })
      .join(' => ');

  test('every entry has a bound and a trigger, or a recorded warm-up run; keys are unique and normal', () => {
    for (const entry of ACCEPTED_SITES) {
      if (entry.kind === 'warm-up') {
        expect(citesRecordedRun(entry)).toBe(true);
      } else {
        expect(entry.maxFrames ?? 0).toBeGreaterThan(0);
        expect(entry.trigger ?? '').not.toBe('');
      }
      expect(entry.reason).not.toBe('');
      expect(normal(entry.key)).toBe(entry.key);
    }
    for (const entry of ENGINE_ENTRYPOINTS)
      expect(normal(entry.key)).toBe(entry.key);

    const keys = [...ACCEPTED_SITES, ...ENGINE_ENTRYPOINTS].map(
      (entry) => entry.key
    );

    expect(new Set(keys).size).toBe(keys.length);
  });

  test('the three.tsl engine entry keeps its _renderScene condition', () => {
    expect(
      ENGINE_ENTRYPOINTS.find(
        (entry) => entry.key === 'vite-deps/three.tsl.js updateBefore'
      )?.requiresBelow
    ).toBe('_renderScene');
  });
});
