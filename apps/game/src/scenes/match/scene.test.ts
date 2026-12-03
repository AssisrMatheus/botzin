import { InvalidRelayUrlError } from '@botzin/relay-transport/relay';
import { describe, expect, test } from 'bun:test';

import type { EngineContext } from '../../engine/engine.ts';
import type {
  ResolveContext,
  Scene,
  SceneContext
} from '../../engine/scenes/scene-definition.ts';
import type { MatchParams } from '../params.ts';
import type { MatchData } from './resolve.ts';

import { matchSceneOf } from './scene.ts';

const PARAMS: MatchParams = {
  debug: {
    aim: false,
    camera: null,
    clock: 'real',
    fogStart: null,
    fullTerrain: false,
    idle: 0,
    inspector: false,
    interiorHazeOnly: false,
    labels: false,
    lagJitterMs: 0,
    lagLoss: 0,
    lagMs: 0,
    leak: null,
    performance: false,
    pose: null,
    preset: null,
    script: false,
    shots: 1,
    skyCloudPreview: 0
  },
  map: 'world_1',
  room: null,
  setup: {
    botsPerPlayer: 1,
    difficulty: 'novice',
    items: ['SingleCannon'],
    scenario: null,
    seed: [2, 3]
  },
  versions: { assets: 'dev', client: 'dev', sim: 'dev' }
};

/** A fake body and the contexts a manager would hand the definition, with one log of what happened. */
const harness = (exposed?: Map<string, unknown>) => {
  const log: string[] = [];
  const scene: Scene = {
    /** Logs. */
    activate: () => {
      log.push('activate');
    },
    /** Logs. */
    dispose: () => {
      log.push('dispose');
    },
    /** Logs. */
    frame: () => {
      log.push('frame');
    }
  };
  const seams = {
    match: { seam: 'match' },
    net: { seam: 'net' },
    resources: { seam: 'resources' }
  };
  const engine = {
    debug:
      exposed === undefined
        ? undefined
        : {
            /** Records what the scene exposes. */
            expose: (name: string, seam: unknown) => {
              exposed.set(name, seam);
            },
            inspector: false
          },
    /** No scenario is fetched in these tests. */
    fetchText: () => Promise.reject(new Error('not fetched')),
    versions: { assets: 'dev', client: 'dev' }
  } as unknown as EngineContext;
  const resolveContext = {
    ...engine,
    signal: new AbortController().signal
  } as ResolveContext<EngineContext>;
  const sceneContext = {
    ...engine,
    signal: new AbortController().signal
  } as SceneContext<EngineContext>;

  return { log, resolveContext, scene, sceneContext, seams };
};

// spec: docs/specs/game/scenes/match.md#the-scene
describe('the match scene definition', () => {
  test('resolve, planAssets and create run in the manager order over a body; the scene it returns is the body one', async () => {
    const { log, resolveContext, scene, sceneContext, seams } = harness();
    const definition = matchSceneOf((context, data) => {
      log.push(`create ${data.params.map} ${data.room.kind}`);
      expect(context).toBe(sceneContext);

      return Promise.resolve({ ...seams, scene });
    });

    const data = await definition.resolve(resolveContext, PARAMS);

    log.push('resolved');

    if (data instanceof Error) {
      throw data;
    }

    const plan = definition.planAssets(data);

    log.push('planned');

    const created = await definition.create(sceneContext, data);

    expect(plan).toEqual({ blocking: [], prefetch: [] });
    expect(created).toBe(scene);
    expect(log).toEqual(['resolved', 'planned', 'create world_1 local']);
    // Nothing is activated, drawn or released by the definition: the manager drives the scene.
    (created as Scene).activate();
    expect(log.at(-1)).toBe('activate');
  });

  test('the match is exclusive', () => {
    expect(
      matchSceneOf(() => Promise.resolve(new Error('unused'))).exclusive
    ).toBe(true);
  });

  test('resolve is the scene own: input that is not params is refused, and a networked match plans its transport', async () => {
    const { resolveContext } = harness();
    const definition = matchSceneOf(() => Promise.resolve(new Error('unused')));

    expect(
      await definition.resolve(resolveContext, { map: '../x' })
    ).toBeInstanceOf(Error);

    // The definition adds the page's transport plan: a room whose relay is not secure fails in resolve.
    const insecure = await definition.resolve(resolveContext, {
      ...PARAMS,
      room: { fragment: '', host: true, relay: 'ws://relay.example/' }
    });

    // The plan's own refusal of a relay that is not `wss://`, by its class: not a stand-in error.
    expect(insecure).toBeInstanceOf(InvalidRelayUrlError);
  });

  test('a body that fails to boot is the failure, and nothing is exposed', async () => {
    const exposed = new Map<string, unknown>();
    const { resolveContext, sceneContext } = harness(exposed);
    const failure = new Error('the dev server has no match assets');
    const definition = matchSceneOf(() => Promise.resolve(failure));
    const data = (await definition.resolve(
      resolveContext,
      PARAMS
    )) as MatchData;

    expect(await definition.create(sceneContext, data)).toBe(failure);
    expect(exposed.size).toBe(0);
  });

  test('in a debug session the body seams are exposed under their names; without one nothing is', async () => {
    const exposed = new Map<string, unknown>();
    const debug = harness(exposed);
    const definition = matchSceneOf(() =>
      Promise.resolve({ ...debug.seams, scene: debug.scene })
    );
    const data = (await definition.resolve(
      debug.resolveContext,
      PARAMS
    )) as MatchData;

    await definition.create(debug.sceneContext, data);
    expect([...exposed.keys()].toSorted()).toEqual([
      'match',
      'net',
      'resources'
    ]);
    expect(exposed.get('match')).toBe(debug.seams.match);
    expect(exposed.get('net')).toBe(debug.seams.net);
    expect(exposed.get('resources')).toBe(debug.seams.resources);

    const plain = harness();

    // No debug record: `create` still returns the scene and touches no seam holder.
    expect(await definition.create(plain.sceneContext, data)).toBe(debug.scene);
  });
});
