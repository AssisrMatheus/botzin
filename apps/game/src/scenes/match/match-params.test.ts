import { createRegistry } from '@botzin/levers/registry';
import { describe, expect, test } from 'bun:test';

import type { EngineContext } from '../../engine/engine.ts';
import type {
  Scene,
  SceneContext
} from '../../engine/scenes/scene-definition.ts';
import type { MatchData } from './resolve.ts';

import { installLevers } from '../../debug/levers.ts';
import { createTestState, testLevers } from '../../debug/test-levers.ts';
import { createDisposer } from '../../engine/disposer.ts';
import { cell } from '../../engine/lever-cell.ts';
import {
  materialMapBindings,
  materialMapLevers
} from '../../engine/textures/material-map-params.ts';
import { groundDropParams } from '../../render-kit/animation/ground-drop-params.ts';
import { audioParams } from '../../render-kit/audio/audio-params.ts';
import { detailFadeParams } from '../../render-kit/shapes/detail-fade.ts';
import { bloomParams } from '../../render-kit/stack/features/bloom-params.ts';
import { lensParams } from '../../render-kit/stack/features/lens-params.ts';
import {
  gradeParams,
  toneParams
} from '../../render-kit/stack/features/tone-params.ts';
import { modernLookParams } from '../../render-kit/stack/modern-look.ts';
import { skyCloudParams } from '../../render-kit/stack/sky-cloud-params.ts';
import { skyBansParams } from '../../render-kit/stack/sky-params.ts';
import { missionWallParams } from '../../render-kit/world/mission-area-wall-params.ts';
import { cameraParams } from '../../renderer/camera-params.ts';
import { lightningParams } from '../../renderer/lightning-params.ts';
import { netSmoothingParams } from './correction-params.ts';
import { effectsParams } from './data/effects-params.ts';
import { radarParams } from './hud/radar-params.ts';
import { trajectoryAidParams } from './hud/trajectory-aid-params.ts';
import { bindMatchLevers, MATCH_LEVER_GROUPS } from './match-params.ts';
import { matchSceneOf } from './scene.ts';
import { sunFlareParams } from './world/sun-flare-params.ts';

/** The engine groups installed by the debug registry before any scene activates. */
const ENGINE_GROUPS = ['materialMaps', 'test'];

/** The group names a registry holds, in first-seen order, from its console `list()`. */
const groupsOf = (registry: ReturnType<typeof createRegistry>) => [
  ...new Set(registry.commands.list().map((row) => row.path.split('.')[0]))
];

/** A registry holding the engine's group, and scenes over it (with or without the binder in the debug record). */
const rig = (withRegistry: boolean, withDebug = true) => {
  const registry = createRegistry();
  const log: string[] = [];
  const state = createTestState();
  const body: Scene = {
    /** Logs the groups bound at the moment the body activates. */
    activate: () => {
      log.push('activate ' + groupsOf(registry).join(','));
    },
    /** Logs. */
    dispose: () => {
      log.push('dispose');
    },
    /** Nothing to draw. */
    frame: () => undefined
  };

  registry.bind(materialMapLevers, materialMapBindings);
  registry.bind(testLevers, {
    gain: cell(state, 'gain'),
    mode: cell(state, 'mode'),
    muted: cell(state, 'muted'),
    tint: cell(state, 'tint')
  });

  const definition = matchSceneOf(() =>
    Promise.resolve({ match: {}, net: {}, resources: {}, scene: body })
  );
  /** Creates the scene on a fresh scope, as the manager does for each load. */
  const load = async () => {
    const disposer = createDisposer();
    const context = {
      debug: withDebug
        ? {
            /** The seams are not under test. */
            expose: () => undefined,
            inspector: false,
            ...(withRegistry ? { levers: { bind: registry.bind } } : {})
          }
        : undefined,
      disposer
    } as unknown as SceneContext<EngineContext>;
    const scene = await definition.create(context, {} as MatchData);

    if (scene instanceof Error) {
      throw scene;
    }

    return { body, disposer, scene };
  };

  return { load, log, registry };
};

// spec: docs/specs/game/engine/scene-levers.md#rules
describe('the match binds its lever groups with the scene', () => {
  test('bindMatchLevers binds exactly the groups of MATCH_LEVER_GROUPS, each once, and returns one unbinder each', () => {
    const registry = createRegistry();
    const unbinds = bindMatchLevers({ bind: registry.bind });

    expect(groupsOf(registry)).toEqual([...MATCH_LEVER_GROUPS]);
    expect(unbinds).toHaveLength(MATCH_LEVER_GROUPS.length);
    expect(new Set(MATCH_LEVER_GROUPS).size).toBe(MATCH_LEVER_GROUPS.length);

    for (const unbind of unbinds) {
      unbind();
    }

    expect(registry.commands.list()).toEqual([]);
  });

  test('the group names and lever keys are the ones `?levers=` and the console address', () => {
    const registry = createRegistry();

    bindMatchLevers({ bind: registry.bind });

    const paths = registry.commands.list().map((row) => row.path);

    expect(paths.filter((path) => path.startsWith('lens.dof'))).toEqual([]);
    expect(MATCH_LEVER_GROUPS).toEqual([
      'camera',
      'effects',
      'trajectoryAid',
      'lightning',
      'missionAreaWall',
      'skyBans',
      'skyClouds',
      'sunFlare',
      'bloom',
      'tone',
      'look',
      'grade',
      'lens',
      'radar',
      'detailFade',
      'netSmoothing',
      'groundDrop',
      'audio'
    ]);

    for (const path of [
      'camera.botMaxDist',
      'camera.orbitRotPitch',
      'effects.shakeScale',
      'trajectoryAid.opacity',
      'lightning.intensity',
      'missionAreaWall.fadeDistance',
      'skyBans.encodedBlend',
      'skyClouds.preview',
      'sunFlare.encodedBlend',
      'bloom.strength',
      'tone.curve',
      'look.sunGain',
      'grade.lut',
      'lens.motionSamples',
      'radar.show',
      'detailFade.enabled',
      'detailFade.seconds',
      'netSmoothing.tauMs',
      'netSmoothing.snapDistance',
      'groundDrop.mode',
      'groundDrop.clearance',
      'audio.positional'
    ]) {
      expect(paths).toContain(path);
    }
  });

  test('every match lever writes the params key of its own name, in its group’s params and nowhere else', async () => {
    /** The params object each group's levers write. */
    const paramsOf: Record<string, Record<string, unknown>> = {
      audio: audioParams,
      bloom: bloomParams,
      camera: cameraParams,
      detailFade: detailFadeParams,
      effects: effectsParams,
      grade: gradeParams,
      groundDrop: groundDropParams,
      lens: lensParams,
      lightning: lightningParams,
      look: modernLookParams,
      missionAreaWall: missionWallParams,
      netSmoothing: netSmoothingParams,
      radar: radarParams,
      skyBans: skyBansParams,
      skyClouds: skyCloudParams,
      sunFlare: sunFlareParams,
      tone: toneParams,
      trajectoryAid: trajectoryAidParams
    };

    expect(Object.keys(paramsOf).toSorted()).toEqual(
      [...MATCH_LEVER_GROUPS].toSorted()
    );

    const saved = Object.entries(paramsOf).map(
      ([name, params]) => [name, { ...params }] as const
    );
    const registry = createRegistry();
    const unbinds = bindMatchLevers({ bind: registry.bind });

    try {
      const rows = registry.commands
        .list()
        .filter((row) => row.kind !== 'readout');
      const record: Record<string, boolean | number | string> = {};
      const wanted = new Map<string, unknown>();

      for (const row of rows) {
        const [group = '', key = ''] = row.path.split('.');
        // The params key's own value, not the lever's reading: a lever bound to the wrong key reads the wrong one.
        const own = paramsOf[group]?.[key];
        const candidates: (boolean | number | string)[] =
          row.kind === 'boolean'
            ? [true, false]
            : row.kind === 'colour'
              ? ['#123456', '#654321']
              : row.kind === 'number'
                ? [
                    row.min ?? 0,
                    row.max ?? 0,
                    ((row.min ?? 0) + (row.max ?? 0)) / 2
                  ]
                : [...(row.options ?? [])];
        const value =
          candidates.find(
            (candidate) => candidate !== own && candidate !== row.value
          ) ?? candidates.find((candidate) => candidate !== own);

        // A lever whose new value equals its old one would pass a mislabelled write.
        expect(value).toBeDefined();

        if (value === undefined) continue;
        record[row.path] = value;
        wanted.set(row.path, value);
      }

      const result = await registry.commands.setMany(record);

      expect(result).toMatchObject({ ok: true });

      for (const row of rows) {
        const [group = '', key = ''] = row.path.split('.');

        expect([row.path, paramsOf[group]?.[key]]).toEqual([
          row.path,
          wanted.get(row.path)
        ]);
      }

      expect(rows.length).toBeGreaterThanOrEqual(60);
    } finally {
      for (const unbind of unbinds) {
        unbind();
      }

      for (const [name, before] of saved) {
        Object.assign(paramsOf[name] ?? {}, before);
      }
    }
  });

  test('applies starting settings before awaiting the initial bake and returning the scene', async () => {
    const log: string[] = [];
    const registry = createRegistry();
    const definition = matchSceneOf(() =>
      Promise.resolve({
        /** Records the settings-to-bake order. */
        bakeInitial: () => {
          log.push('bake');

          return Promise.resolve();
        },
        match: {},
        net: {},
        resources: {},
        scene: {
          /** Records when the manager can activate the scene. */
          activate: () => {
            log.push('activate');
          },
          /** Nothing to release. */
          dispose: () => undefined,
          /** Nothing to draw. */
          frame: () => undefined
        }
      })
    );
    const disposer = createDisposer();
    const context = {
      debug: {
        /** Seams are not under test. */
        expose: () => undefined,
        levers: {
          /** Startup settings can access the scoped match groups. */
          applyInitial: () => {
            expect(groupsOf(registry)).toEqual([...MATCH_LEVER_GROUPS]);
            log.push('settings');

            return Promise.resolve();
          },
          bind: registry.bind
        }
      },
      disposer,
      signal: new AbortController().signal
    } as unknown as SceneContext<EngineContext>;

    try {
      const scene = await definition.create(context, {} as MatchData);

      if (scene instanceof Error) throw scene;
      expect(log).toEqual(['settings', 'bake']);
      scene.activate();
      expect(log).toEqual(['settings', 'bake', 'activate']);
      expect(disposer.size()).toBe(MATCH_LEVER_GROUPS.length);
    } finally {
      disposer.dispose();
    }
  });

  test('nothing is bound before activate; activate binds the groups, then the body activates', async () => {
    const { load, log, registry } = rig(true);
    const { scene } = await load();

    expect(groupsOf(registry)).toEqual(ENGINE_GROUPS);

    scene.activate();

    const all = [...ENGINE_GROUPS, ...MATCH_LEVER_GROUPS];

    expect(groupsOf(registry)).toEqual(all);
    // The body saw its groups already bound when it activated.
    expect(log).toEqual(['activate ' + all.join(',')]);
  });

  test('a scene that never activates binds nothing, and its disposal leaves the engine groups alone', async () => {
    const { load, registry } = rig(true);
    const { disposer } = await load();

    disposer.dispose();

    expect(groupsOf(registry)).toEqual(ENGINE_GROUPS);
  });

  test('every group is unbound through the scope disposer; the registry then holds only the engine groups', async () => {
    const { load, registry } = rig(true);
    const { disposer, scene } = await load();

    scene.activate();

    expect(disposer.size()).toBe(MATCH_LEVER_GROUPS.length);

    scene.dispose();
    disposer.dispose();

    expect(groupsOf(registry)).toEqual(ENGINE_GROUPS);
    expect(disposer.size()).toBe(0);
  });

  test('a scene loaded again binds its groups again, once', async () => {
    const { load, registry } = rig(true);
    const first = await load();

    first.scene.activate();
    first.scene.dispose();
    first.disposer.dispose();

    const second = await load();

    // `bind` throws "group already bound" when a group is bound twice.
    second.scene.activate();

    expect(groupsOf(registry)).toEqual([
      ...ENGINE_GROUPS,
      ...MATCH_LEVER_GROUPS
    ]);

    second.scene.dispose();
    second.disposer.dispose();

    expect(groupsOf(registry)).toEqual(ENGINE_GROUPS);
  });

  test('without a registry (no debug record, or one with no binder) the match binds nothing, throws nothing and returns the body scene', async () => {
    for (const [withRegistry, withDebug] of [
      [false, true],
      [false, false]
    ] as const) {
      const { load, registry } = rig(withRegistry, withDebug);
      const { body, disposer, scene } = await load();

      expect(scene).toBe(body);
      expect(() => {
        scene.activate();
      }).not.toThrow();
      expect(disposer.size()).toBe(0);
      expect(groupsOf(registry)).toEqual(ENGINE_GROUPS);
    }
  });

  test('installLevers registers only the engine groups; the match groups come from the scene', () => {
    const levers = installLevers({ inspector: false, search: '' });

    try {
      const names = new Set(
        levers.commands.list().map((row) => row.path.split('.')[0])
      );

      expect(names).toEqual(new Set(ENGINE_GROUPS));

      // The binder it hands the scenes is the same registry: a scene's group shows in the console.
      const unbinds = bindMatchLevers(levers.levers);

      expect(levers.commands.list().map((row) => row.path)).toContain(
        'camera.botMaxDist'
      );

      for (const unbind of unbinds) {
        unbind();
      }
    } finally {
      levers.dispose();
    }
  });

  test('the match modules import no registry module as a value: a production bundle holds no registry', async () => {
    for (const file of ['match-params.ts', 'scene.ts']) {
      const text = await Bun.file(new URL(file, import.meta.url)).text();

      expect(text).not.toMatch(
        /^import (?!type)[^;]*@botzin\/levers\/registry/mu
      );
      expect(text).not.toMatch(/debug\/levers\.ts/u);
    }
  });
});
