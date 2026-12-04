import { resolve } from '@botzin/graphics-presets/preset';
// The match's world (`world.ts`): what it builds and in which order, how it releases it (last created first, and
// part-way on a failure), what an optional part left out looks like, the order of the frame's world updates, the P4
// cells, the debug switches and the preset switch. The GPU-bound parts are fakes that record their calls.
import {
  afterAll,
  afterEach,
  describe,
  expect,
  mock,
  spyOn,
  test
} from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BoxGeometry,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  Texture
} from 'three/webgpu';

import type { MatchData } from './resolve.ts';
import type { SimFiles } from './sim/sim-files.ts';
import type { MatchWorldInputs, WorldParts } from './world.ts';

import CONTENT from '../../../../../packages/game-schema/fixtures/content.mvp.json';
import {
  readPlayerSettings,
  writePlayerSettings
} from '../../engine/player-settings.ts';
import {
  createWorldTextures,
  NO_TEXTURE_VARIANTS
} from '../../engine/textures/world-textures.ts';
import { readMapEnvironment } from '../../render-kit/world/map-environment.ts';
import {
  WORLD_CANVAS_HEIGHT,
  WORLD_CLOCK_MS,
  WORLD_DETAIL_HEIGHT
} from '../../render-kit/world/world-view-cells.ts';
import {
  createMatchWorld,
  MatchWorldError,
  readWorldSwitches
} from './world.ts';

/** The renderer's texture loader over a stub KTX2 loader: no index, every URL loads as named. */
const STUB_TEXTURES = createWorldTextures({
  /** No index. */
  fetchVariants: () => Promise.resolve(NO_TEXTURE_VARIANTS),
  ktx: {} as never
});

/** The debug params a test turns; every other switch is off. */
type DebugParams = Partial<MatchData['params']['debug']>;

/** The fakes' events, in order: `+name` when a part is built, `-name` when it is released, `name.update` on a frame. */
type Events = string[];

const DEBUG_OFF: MatchData['params']['debug'] = {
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
  shots: 0,
  skyCloudPreview: 0
};

/** The match data of one map: the world reads the map, the debug params and the setup's map id. */
const dataOf = (map: string, debug: DebugParams = {}) =>
  ({
    params: { debug: { ...DEBUG_OFF, ...debug }, map },
    setup: { clients: [{ botDef: 'Bot01Shape' }], mapId: map }
  }) as never as MatchData;

/** The files of one map: the real content and environment, with a one-sample height field. */
const filesOf = (map: string, content: unknown = CONTENT) => {
  const mapEnvironment = readMapEnvironment(content, map);

  if (mapEnvironment instanceof Error) throw mapEnvironment;

  return {
    content,
    mapEnvironment,
    terrainData: { alphaMaps: [], heights: new Uint16Array(4), materials: [] }
  } as never as SimFiles;
};

/** Which part a test makes fail: it answers with an error (or a rejection) instead of a value. */
type Failing =
  | 'botModel'
  | 'foliage'
  | 'foliageTexture'
  | 'mapWorld'
  | 'replicas'
  | 'sceneObjects'
  | 'selections'
  | 'stack';

/** A fake world builder around `events`. */
const rig = (events: Events, failing?: Failing) => {
  const camerasSeen: unknown[] = [];
  const shadowViews: number[] = [];
  const sceneSeconds: number[] = [];
  const dropFovs: number[] = [];
  const weather: string[] = [];
  const worldViews: Float64Array[] = [];
  const features: unknown[] = [];
  const refuse: { setFeatures: Error | undefined } = { setFeatures: undefined };
  const filter = { calls: 0 };
  const environment = {
    background: undefined,
    /** Fake: eyeFilter. */
    eyeFilter: () => {
      filter.calls += 1;
      events.push('environment.eyeFilter');

      return 'none' as const;
    },
    /** Fake: the liquid blocks (T-461). */
    liquids: [],
    objects: [new Object3D()],
    /** Fake: the reflection parts (T-459). */
    reflections: { sky: [], surfaces: [] },
    tuning: { sky: { layers: { box: true, clouds: true } } }
  };
  /** Fake: group. */
  const group = (name: string) => {
    const object = new Object3D();

    object.name = name;

    return object;
  };
  const parts = {
    /** Fake: createFoliage. */
    createFoliage: () => {
      events.push('+foliage');

      return Promise.resolve(
        failing === 'foliage'
          ? new Error('foliage failed')
          : { items: [], mesh: group('foliage') }
      );
    },
    /** Fake: createPrecipitation. */
    createPrecipitation: () => {
      events.push('+precipitation');

      return {
        /** Fake: describe. */
        describe: () => ({}),
        /** Fake: dispose. */
        dispose: () => {
          events.push('-precipitation');
        },
        mesh: group('drops'),
        /** Fake: update. */
        update: (
          _renderer: unknown,
          _seconds: number,
          _camera: unknown,
          _wind: unknown,
          horizontalFov: number
        ) => {
          dropFovs.push(horizontalFov);
          events.push('precipitation.update');
        }
      };
    },
    /** Fake: createProjectedShadows. */
    createProjectedShadows: () => {
      events.push('+shadows');

      return {
        /** Fake: dispose. */
        dispose: () => {
          events.push('-shadows');
        },
        receiver: undefined,
        /** Fake: setEnabled. */
        setEnabled: (enabled: boolean) => {
          events.push(`shadows.enabled:${String(enabled)}`);
        },
        /** Fake: update. */
        update: (_camera: unknown, view: Float64Array) => {
          events.push('shadows.update');
          shadowViews.push(view[WORLD_CLOCK_MS] ?? -1);
        }
      };
    },
    /** Fake: createRenderStack. */
    createRenderStack: (context: {
      disposer: { add: (f: () => void) => void };
    }) => {
      if (failing === 'stack') return new Error('stack failed');
      events.push('+stack');
      context.disposer.add(() => {
        events.push('-stack');
      });

      return {
        fog: {
          /** Fake: the fog colour, linear (T-458: the ambient's horizon). */
          colorLinear: { b: 0.5, g: 0.5, r: 0.5 },
          /** Fake: hazeInto. */
          hazeInto: () => undefined,
          modern: {
            /** Fake: setSubmerged. */
            setSubmerged: () => undefined
          }
        },
        /** Fake: fogModel (Classic). */
        fogModel: () => 'original',
        lighting: {
          objects: [group('light')],
          /** Fake: register. */
          register: () => undefined,
          /** Fake: the scene's generated-map binder. */
          setMaterialMapBinder: () => undefined,
          sunDirection: [0, 0, 1]
        },
        pipeline: {
          /** Accepts the match's persistent liquid filter. */
          addStage: () => undefined,
          /** Fake: the liquids feature (T-461); attaching returns its detach. */
          liquids: {
            /** Fake: attach, returning its detach. */
            attach: () => () => undefined
          },
          /** Fake: the local lights' static emitters (T-463). */
          localLights: {
            /** Fake: setStatics. */
            setStatics: () => undefined
          },
          /** Fake: the particle feature (T-465); attaching the rain returns its detach. */
          particles: {
            /** Fake: attachRain, returning its detach. */
            attachRain: () => {
              weather.push('rain');
              return () => undefined;
            },
            /** Fake: attachSnow, returning its detach. */
            attachSnow: () => {
              weather.push('snow');
              return () => undefined;
            },
            /** Fake: attachStorm, returning its detach. */
            attachStorm: () => () => undefined
          },
          /** Fake: the reflection feature (T-459); attaching returns its detach. */
          reflections: {
            /** Fake: attach, returning its detach. */
            attach: () => () => undefined
          },
          /** Prepares the additive composite for the match. */
          setExactAdditive: () => undefined,
          /** Fake: setFeatures. */
          setFeatures: (next: unknown) => {
            features.push(next);

            return refuse.setFeatures;
          },
          /** Fake: setSkyHost (T-460). */
          setSkyHost: () => undefined,
          /** Fake: setStaticWorld (T-458). */
          setStaticWorld: () => undefined,
          /** Fake: the volumetrics feature's ground fog inputs (T-541). */
          volumetrics: {
            /** Fake: setDisturbers. */
            setDisturbers: () => undefined,
            /** Fake: setGroundFogTerrain. */
            setGroundFogTerrain: () => undefined
          }
        },
        /** Fake: scaleWithView (T-465), returning its detach. */
        scaleWithView: () => () => undefined
      };
    },
    /** Fake: loadBotModel. */
    loadBotModel: (...args: unknown[]) => {
      events.push('+botModel');
      botModelArgs.push(args);

      return failing === 'botModel'
        ? Promise.reject(new Error('bot model failed'))
        : Promise.resolve({
            /** This fixture has no animation clips. */
            clip: () => undefined,
            /** Release the fixture lease. */
            dispose: () => {
              events.push('-botModel');
            }
          });
    },
    /** Fake: loadMapWorld. */
    loadMapWorld: (
      _stack: unknown,
      disposer: { add: (f: () => void) => void }
    ) => {
      if (failing === 'mapWorld')
        return Promise.resolve(new Error('map failed'));
      events.push('+mapWorld');
      disposer.add(() => {
        events.push('-mapWorld');
      });

      return Promise.resolve({
        environment,
        interiors: { group: group('interiors') },
        statics: { group: group('statics') },
        terrain: { mesh: new Mesh() },
        /** Fake: update. */
        update: (camera: unknown, _clock: unknown, view: Float64Array) => {
          events.push('mapWorld.update');
          camerasSeen.push(camera);
          worldViews.push(view);
        }
      });
    },
    /** Fake: loadMatchReplicas. */
    loadMatchReplicas: () => {
      events.push('+replicas');

      return Promise.resolve(
        failing === 'replicas'
          ? new Error('replicas failed')
          : {
              /** Fake: dispose. */
              dispose: () => {
                events.push('-replicas');
              }
            }
      );
    },
    /** Fake: loadMatchSceneObjects. */
    loadMatchSceneObjects: () => {
      events.push('+sceneObjects');

      return Promise.resolve(
        failing === 'sceneObjects'
          ? new Error('scene objects failed')
          : {
              /** Fake: dispose. */
              dispose: () => {
                events.push('-sceneObjects');
              },
              group: group('sceneObjects'),
              staticEmitters: [],
              /** Fake: update. */
              updateFrom: (cells: Float64Array, cell: number) => {
                events.push('sceneObjects.update');
                sceneSeconds.push(cells[cell] ?? -1);
              }
            }
      );
    },
    /** Fake: loadPackTexture. */
    loadPackTexture: (_ktx: unknown, url: string) => {
      if (url.includes('foliage') || url.includes('foliage3')) {
        if (failing === 'foliageTexture')
          return Promise.reject(new Error('foliage texture failed'));
      }
      events.push('+texture');

      const texture = new Texture();

      texture.name = url;
      /** Fake: texture. */
      texture.dispose = () => {
        events.push('-texture');
      };

      return Promise.resolve(texture);
    },
    /** Fake: loadTextureSelections. */
    loadTextureSelections: () => {
      events.push('+selections');

      return failing === 'selections'
        ? Promise.reject(new Error('selections failed'))
        : Promise.resolve(
            new Proxy(
              {},
              {
                /** Fake: get. */
                get: (_target, key) => String(key)
              }
            )
          );
    }
  };

  return {
    camerasSeen,
    dropFovs,
    features,
    filter,
    parts: parts as never as WorldParts,
    refuse,
    sceneSeconds,
    shadowViews,
    weather,
    worldViews
  };
};

/** The inputs of one map's world around a fake renderer and clock. */
/** The engine's cache stand-in: the world only hands it to the bot template's loader. */
const GPU = { stand: 'in' };
/** The arguments the world gave `loadBotModel`, last call. */
const botModelArgs: unknown[][] = [];

/** The inputs of one map's world around a fake renderer and clock. */
const inputsOf = (
  map: string,
  debug: DebugParams = {},
  more: Partial<MatchWorldInputs> = {}
) =>
  ({
    clock: { seconds: 0 },
    data: dataOf(map, debug),
    debugBuild: false,
    debugPerformance: false,
    files: more.files ?? filesOf(map),
    gpu: GPU,
    manifest: { lightmaps: [] },
    preset: resolve({ base: 'classic' }, {}),
    renderer: { domElement: { height: 720 } },
    textures: STUB_TEXTURES,
    ...more
  }) as never as MatchWorldInputs;

/** A snapshot of the parts the world reads. */
const SNAPSHOT = {
  alpha: 1,
  entities: [],
  hud: { windDirection: [1, 0, 0], windSpeed: 4 }
} as never;

const warn = spyOn(console, 'warn').mockImplementation(() => undefined);

afterEach(() => {
  warn.mockClear();
});

describe('the world leases the bot template from the engine cache (T-390)', () => {
  // spec: docs/specs/game/engine/asset-loading.md#gpu-content-caches
  test('the bot template is loaded with the engine cache, and its lease goes back with the world', async () => {
    const events: Events = [];

    botModelArgs.length = 0;

    const built = await createMatchWorld(
      inputsOf('world_1'),
      rig(events).parts
    );

    if (built instanceof Error) throw built;
    expect(botModelArgs).toHaveLength(1);
    expect(botModelArgs[0]?.[3]).toBe(GPU);
    events.length = 0;
    built.dispose();
    expect(events).toContain('-botModel');
  });

  test('mixed clients load exactly one template per selected datablock and release every lease', async () => {
    const inputs = inputsOf('world_1');
    const client = inputs.data.setup.clients[0];
    if (!client) throw new Error('missing client');
    const clients = [client, { ...client, botDef: 'BotG201Shape' }, client];
    const events: Events = [];
    botModelArgs.length = 0;
    const built = await createMatchWorld(
      {
        ...inputs,
        data: { ...inputs.data, setup: { ...inputs.data.setup, clients } }
      },
      rig(events).parts
    );
    if (built instanceof Error) throw built;
    expect([...built.botModels.keys()]).toEqual(['Bot01Shape', 'BotG201Shape']);
    expect(botModelArgs.map(([url]) => url)).toEqual([
      '/__dev/player/bot01/player.ktx2.glb',
      '/__dev/player/botg2_01/player.ktx2.glb'
    ]);
    built.dispose();
    expect(events.filter((event) => event === '-botModel')).toHaveLength(2);
  });

  // spec: docs/specs/game/scenes/match.md#sandbox-controls
  test('a sandbox leases the other bot shapes and releases every template', async () => {
    const events: Events = [];
    const inputs = inputsOf('world_1');
    botModelArgs.length = 0;
    const built = await createMatchWorld(
      {
        ...inputs,
        data: {
          ...inputs.data,
          setup: { ...inputs.data.setup, type: 'sandbox' }
        },
        files: {
          ...inputs.files,
          keys: { bots: Object.keys(CONTENT.bots), items: [], weapons: [] }
        }
      },
      rig(events).parts
    );
    if (built instanceof Error) throw built;
    expect([...built.botModels.keys()]).toEqual(Object.keys(CONTENT.bots));
    built.dispose();
    expect(events.filter((event) => event === '-botModel')).toHaveLength(
      Object.keys(CONTENT.bots).length
    );
  });

  test('the foliage billboards geometry and material are freed with the world', async () => {
    const events: Events = [];
    const parts = rig(events).parts;
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
    const freed: string[] = [];

    mesh.geometry.addEventListener('dispose', () => freed.push('geometry'));
    mesh.material.addEventListener('dispose', () => freed.push('material'));

    const built = await createMatchWorld(inputsOf('world_1'), {
      ...parts,
      /** The foliage with a real mesh. */
      createFoliage: () => Promise.resolve({ items: [], mesh })
    } as never);

    if (built instanceof Error) throw built;
    expect(freed).toEqual([]);
    built.dispose();
    expect(freed).toEqual(['geometry', 'material']);
  });
});

describe('the world is built in the body’s order and released last created first', () => {
  test('world_1 (foliage, no rain): selections, stack, shadows, map world, bot model, replicas, scene objects, foliage', async () => {
    const events: Events = [];
    const built = await createMatchWorld(
      inputsOf('world_1'),
      rig(events).parts
    );

    if (built instanceof Error) throw built;
    expect(events).toEqual([
      '+selections',
      '+stack',
      '+shadows',
      '+mapWorld',
      '+botModel',
      '+replicas',
      '+sceneObjects',
      '+texture',
      '+foliage'
    ]);
    events.length = 0;
    built.dispose();
    expect(events).toEqual([
      '-texture',
      '-sceneObjects',
      '-replicas',
      '-botModel',
      '-mapWorld',
      '-shadows',
      '-stack'
    ]);
  });

  test('iceland (snow, no foliage): the drops are built after the replicas and released after the scene objects', async () => {
    const events: Events = [];
    const fakes = rig(events);
    const built = await createMatchWorld(inputsOf('iceland'), fakes.parts);

    expect(fakes.weather).toEqual(['snow']);

    if (built instanceof Error) throw built;
    expect(events).toEqual([
      '+selections',
      '+stack',
      '+shadows',
      '+mapWorld',
      '+botModel',
      '+replicas',
      '+texture',
      '+precipitation',
      '+sceneObjects'
    ]);
    expect(built.precipitation).toHaveLength(1);
    events.length = 0;
    built.dispose();
    expect(events).toEqual([
      '-sceneObjects',
      '-precipitation',
      '-replicas',
      '-botModel',
      '-mapWorld',
      '-shadows',
      '-stack'
    ]);
  });

  test('releasing twice releases once', async () => {
    const events: Events = [];
    const built = await createMatchWorld(
      inputsOf('world_1'),
      rig(events).parts
    );

    if (built instanceof Error) throw built;
    built.dispose();
    events.length = 0;
    built.dispose();
    expect(events).toEqual([]);
  });

  /** What each failing part leaves built, in the order it was built. */
  const BUILT_BEFORE: Record<Failing, string[]> = {
    botModel: ['stack', 'shadows', 'mapWorld'],
    foliage: [
      'stack',
      'shadows',
      'mapWorld',
      'botModel',
      'replicas',
      'sceneObjects',
      'texture'
    ],
    foliageTexture: [
      'stack',
      'shadows',
      'mapWorld',
      'botModel',
      'replicas',
      'sceneObjects'
    ],
    mapWorld: ['stack', 'shadows'],
    replicas: ['stack', 'shadows', 'mapWorld', 'botModel'],
    sceneObjects: ['stack', 'shadows', 'mapWorld', 'botModel', 'replicas'],
    selections: [],
    stack: []
  };

  for (const failing of Object.keys(BUILT_BEFORE) as Failing[]) {
    test(
      'a ' +
        failing +
        ' that fails returns its error and releases what was built, last created first',
      async () => {
        const events: Events = [];
        const built = await createMatchWorld(
          inputsOf('world_1'),
          rig(events, failing).parts
        );

        expect(built).toBeInstanceOf(Error);
        expect((built as Error).message).toMatch(/failed/);

        const created = events
          .filter((event) => event.startsWith('+'))
          .map((event) => event.slice(1))
          .filter((name) => name !== 'selections');
        const released = events
          .filter((event) => event.startsWith('-'))
          .map((event) => event.slice(1));

        expect(created.filter((name) => name !== failing)).toEqual(
          BUILT_BEFORE[failing]
        );
        expect(released).toEqual(BUILT_BEFORE[failing].toReversed());
      }
    );
  }
});

describe('a map without an optional part builds without it', () => {
  test('world_4 (no rain, no foliage) builds no drops and no foliage and adds no placeholder', async () => {
    const events: Events = [];
    const built = await createMatchWorld(
      inputsOf('world_4'),
      rig(events).parts
    );

    if (built instanceof Error) throw built;
    expect(events).not.toContain('+precipitation');
    expect(events).not.toContain('+foliage');
    expect(events).not.toContain('+texture');
    expect(built.precipitation).toHaveLength(0);
    expect(built.foliage).toBeUndefined();
    expect(built.scene.children.map((child) => child.name)).not.toContain(
      'foliage'
    );
    expect(built.scene.children.map((child) => child.name)).not.toContain(
      'drops'
    );
    // Exactly the parts the body added, in its order, and nothing else (an unnamed extra object fails here).
    expect(built.scene.children).toHaveLength(
      built.lighting.objects.length + 4 + built.environment.objects.length
    );
    if (built.terrain === undefined)
      throw new Error('the test map has no terrain');
    expect([...built.scene.children]).toEqual([
      ...built.lighting.objects,
      built.terrain.mesh,
      built.statics.group,
      built.interiors.group,
      built.sceneObjects.group,
      ...built.environment.objects
    ]);
  });

  test('a part that rejects with a string is a MatchWorldError carrying it', async () => {
    const fakes = rig([]);
    const built = await createMatchWorld(inputsOf('world_1'), {
      ...fakes.parts,
      /** Fake: loadBotModel, rejecting with a bare string. */
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- the case under test is a non-Error rejection
      loadBotModel: () => Promise.reject('plain string')
    });

    expect(built).toBeInstanceOf(MatchWorldError);
    expect(built).toMatchObject({
      message: 'plain string',
      name: 'MatchWorldError'
    });
  });

  test('a drop texture that cannot be loaded leaves the map without drops and does not stop it', async () => {
    const events: Events = [];
    const fakes = rig(events);
    const built = await createMatchWorld(inputsOf('iceland'), {
      ...fakes.parts,
      /** Fake: loadPackTexture. */
      loadPackTexture: () => Promise.reject(new Error('no texture'))
    });

    if (built instanceof Error) throw built;
    expect(built.precipitation).toHaveLength(0);
    expect(events).not.toContain('+precipitation');
  });

  test('a map with foliage and rain adds both to the scene, and the world adds every part the body added', async () => {
    const built = await createMatchWorld(inputsOf('world_1'), rig([]).parts);

    if (built instanceof Error) throw built;

    const names = built.scene.children.map((child) => child.name);

    expect(names).toContain('foliage');
    expect(names).toContain('sceneObjects');
    expect(names).toContain('statics');
    expect(names).toContain('interiors');
    expect(names).toContain('light');
  });
});

describe('the world part of a frame', () => {
  /** A world at `seconds` of animation clock, and the events its frame produces. */
  const framed = async (map: string, seconds: number) => {
    const events: Events = [];
    const fakes = rig(events);
    const clock = { seconds };
    const built = await createMatchWorld(
      inputsOf(map, {}, { clock }),
      fakes.parts
    );

    if (built instanceof Error) throw built;
    events.length = 0;

    return { built, events, fakes };
  };
  /** The scene view the match builds, counted. */
  const viewOf = (events: Events) => () => {
    events.push('sceneView');

    return {} as never;
  };

  test('calls the map world, the scene objects and the drops once each, in that order, and the view after the map world', async () => {
    const { built, events } = await framed('iceland', 1);

    built.update(
      SNAPSHOT,
      viewOf(events),
      { deviceHeight: 600, deviceWidth: 800 },
      90
    );
    expect(events).toEqual([
      'mapWorld.update',
      'sceneView',
      'sceneObjects.update',
      'precipitation.update'
    ]);
  });

  test('each drop set is updated once per frame, in the sky wind scaled by its speed, zero without wind', async () => {
    const events: Events = [];
    const fakes = rig(events);
    const winds: number[][] = [];
    const environment = CONTENT.environments.iceland;
    const snow = environment.objects.find(
      (item) => item.class === 'Precipitation'
    );
    const atlas = environment.datablocks.find(
      (item) => item.name === snow?.fields.dataBlock
    );

    if (!snow || !atlas)
      throw new Error('missing shipped precipitation fixture');

    const content = {
      bots: CONTENT.bots,
      environments: {
        mixed: {
          ...environment,
          datablocks: [
            { ...atlas, name: 'Flakes' },
            {
              ...atlas,
              fields: {
                ...atlas.fields,
                dropTexture: '~/data/environment/deathrain'
              }
            }
          ],
          objects: [
            ...environment.objects.filter((item) => item !== snow),
            {
              ...snow,
              fields: { ...snow.fields, dataBlock: 'Flakes' },
              name: 'Renamed'
            },
            snow
          ]
        }
      },
      maps: { mixed: CONTENT.maps.iceland }
    };
    const files = filesOf('mixed', content);

    expect(
      files.mapEnvironment.precipitation.map(({ rule }) => [
        rule.name,
        rule.dropTexture,
        rule.snow
      ])
    ).toEqual([
      ['Renamed', 'data/environment/rain', true],
      ['Rainz', 'data/environment/deathrain', false]
    ]);
    const built = await createMatchWorld(inputsOf('mixed', {}, { files }), {
      ...fakes.parts,
      /** Fake: two drop sets that record the wind they were given. */
      createPrecipitation: () =>
        ({
          /** Fake: describe. */
          describe: () => ({}),
          /** Fake: dispose. */
          dispose: () => undefined,
          mesh: new Object3D(),
          /** Fake: update. */
          update: (
            _renderer: unknown,
            _seconds: unknown,
            _camera: unknown,
            wind: Iterable<number>
          ) => {
            winds.push([...wind]);
          }
        }) as never
    });

    if (built instanceof Error) throw built;
    expect(built.precipitation).toHaveLength(2);
    expect(fakes.weather).toEqual(['snow', 'rain']);

    /** Fake: view. */
    const view = () => ({}) as never;
    const viewport = { deviceHeight: 600, deviceWidth: 800 };

    built.update(
      {
        alpha: 1,
        entities: [],
        hud: { windDirection: [1, 2, 3], windSpeed: 4 }
      } as never,
      view,
      viewport,
      90
    );
    expect(winds).toEqual([
      [4, 8, 12],
      [4, 8, 12]
    ]);
    winds.length = 0;
    built.update(
      {
        alpha: 1,
        entities: [],
        hud: { windDirection: [1, 2, 3], windSpeed: 0 }
      } as never,
      view,
      viewport,
      90
    );
    expect(winds).toEqual([
      [0, 0, 0],
      [0, 0, 0]
    ]);
  });

  test('finishes with the projected shadows, after the filter, once', async () => {
    const { built, events } = await framed('world_1', 1);

    built.syncFilter();
    built.finish();
    expect(events).toEqual(['environment.eyeFilter', 'shadows.update']);
  });

  test('P4: the detail height and the canvas height go to the map world through the view cells, and the shadows’ milliseconds through the clock cell', async () => {
    const { built, events, fakes } = await framed('world_1', 2.5);

    built.update(
      SNAPSHOT,
      viewOf(events),
      { deviceHeight: 600, deviceWidth: 1000 },
      90
    );
    built.finish();
    expect(fakes.worldViews[0]).toBe(built.view);
    expect(built.view[WORLD_CANVAS_HEIGHT]).toBe(720);
    // `800 * 600 / 1000`: the original's detail viewport, 800 wide at the canvas aspect.
    expect(built.view[WORLD_DETAIL_HEIGHT]).toBe(480);
    expect(fakes.shadowViews).toEqual([2500]);
    expect(fakes.sceneSeconds).toEqual([2.5]);
  });

  // spec: docs/specs/game/scenes/match.md#the-scene
  test('T-400: updateFrom reads the field of view from the applied rig and does what update does for the same value', async () => {
    const direct = await framed('iceland', 1);
    const fromField = await framed('iceland', 1);
    const view = { deviceHeight: 600, deviceWidth: 1000 };

    direct.built.update(SNAPSHOT, viewOf(direct.events), view, 77.25);
    fromField.built.updateFrom(SNAPSHOT, viewOf(fromField.events), view, {
      horizontal: 77.25
    });
    expect(fromField.events).toEqual(direct.events);
    expect(fromField.fakes.dropFovs).toEqual([77.25]);
    expect(direct.fakes.dropFovs).toEqual([77.25]);
    expect([...fromField.built.view]).toEqual([...direct.built.view]);
  });

  test('the detail height is 600 while the viewport has no width', async () => {
    const { built, events } = await framed('world_1', 0);

    built.update(
      SNAPSHOT,
      viewOf(events),
      { deviceHeight: 0, deviceWidth: 0 },
      90
    );
    expect(built.view[WORLD_DETAIL_HEIGHT]).toBe(600);
  });
});

describe('the debug switches are params, none read from a URL', () => {
  const ON = {
    fogStart: 120,
    fullTerrain: true,
    interiorHazeOnly: true,
    preset: 'modern',
    skyCloudPreview: 3
  };

  test('a debug session in a debug build turns every switch on', () => {
    expect(readWorldSwitches(ON, { debug: true, performance: true })).toEqual({
      devFogStart: 120,
      fullTerrain: true,
      interiorHazeOnly: true,
      modern: true,
      previewLayers: 3
    });
  });

  test('the fog and terrain switches need the debug session, the interior haze and the preset a debug build', () => {
    expect(readWorldSwitches(ON, { debug: true, performance: false })).toEqual({
      devFogStart: undefined,
      fullTerrain: false,
      interiorHazeOnly: true,
      modern: true,
      previewLayers: 3
    });
    expect(readWorldSwitches(ON, { debug: false, performance: true })).toEqual({
      devFogStart: 120,
      fullTerrain: true,
      interiorHazeOnly: false,
      modern: false,
      previewLayers: 3
    });
  });

  test('a fog start of zero is a fog start, an absent one leaves the map’s', () => {
    expect(
      readWorldSwitches(
        { ...ON, fogStart: 0 },
        { debug: true, performance: true }
      ).devFogStart
    ).toBe(0);
    expect(
      readWorldSwitches(
        { ...ON, fogStart: null },
        { debug: true, performance: true }
      ).devFogStart
    ).toBeUndefined();
  });

  test('the world reads no address: its source has no location, URLSearchParams or history', () => {
    const source = readFileSync(join(import.meta.dir, 'world.ts'), 'utf8');

    expect(source).not.toMatch(/\blocation\b|URLSearchParams|\bhistory\b/);
  });

  test('the switches reach the map world and the stack: the fog start, the full terrain, the haze readout and the cloud preview', async () => {
    const seen: Record<string, unknown> = {};
    const events: Events = [];
    const fakes = rig(events);
    const built = await createMatchWorld(
      inputsOf(
        'world_1',
        { ...ON, preset: null },
        { debugBuild: true, debugPerformance: true }
      ),
      {
        ...fakes.parts,
        createRenderStack: ((
          context: unknown,
          preset: unknown,
          environment: unknown
        ) => {
          seen.environment = environment;

          return (
            fakes.parts.createRenderStack as never as (
              ...args: unknown[]
            ) => unknown
          )(context, preset, environment);
        }) as never,
        loadMapWorld: ((
          stack: unknown,
          disposer: unknown,
          worldInputs: unknown
        ) => {
          seen.world = worldInputs;

          return (
            fakes.parts.loadMapWorld as never as (...args: unknown[]) => unknown
          )(stack, disposer, worldInputs);
        }) as never
      }
    );

    if (built instanceof Error) throw built;
    expect(seen.environment).toMatchObject({ fogStart: 120 });
    expect(seen.world).toMatchObject({
      fullTerrain: true,
      interiorHazeOnly: true,
      previewLayers: 3
    });
    built.dispose();
  });

  test('an unknown preset param is ignored with a warning in a debug build, and not otherwise', async () => {
    await createMatchWorld(
      inputsOf('world_4', { preset: 'bogus' }, { debugBuild: true }),
      rig([]).parts
    ).then((built) => {
      if (!(built instanceof Error)) built.dispose();
    });
    expect(warn).toHaveBeenCalledWith('preset parameter ignored', {
      requested: 'bogus'
    });
    warn.mockClear();
    await createMatchWorld(
      inputsOf('world_4', { preset: 'bogus' }),
      rig([]).parts
    ).then((built) => {
      if (!(built instanceof Error)) built.dispose();
    });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('the preset param warning', () => {
  test('modern and classic are known presets: no warning in a debug build', async () => {
    for (const preset of ['modern', 'classic']) {
      warn.mockClear();

      const built = await createMatchWorld(
        inputsOf('world_4', { preset }, { debugBuild: true }),
        rig([]).parts
      );

      if (built instanceof Error) throw built;
      built.dispose();
      expect(warn).not.toHaveBeenCalledWith(
        'preset parameter ignored',
        expect.anything()
      );
    }
  });
});

describe('the Modern switch', () => {
  /** A world on `map` with `preset` asked for in a debug build (or not). */
  const built = async (preset: null | string, debugBuild: boolean) => {
    const fakes = rig([]);
    const world = await createMatchWorld(
      inputsOf('world_4', { preset }, { debugBuild }),
      fakes.parts
    );

    if (world instanceof Error) throw world;

    return { fakes, world };
  };

  test('a debug build asked for Modern starts on it, with its features set on the pipeline', async () => {
    const { fakes, world } = await built('modern', true);

    expect(world.activePresetId()).toBe('modern');
    expect(fakes.features).toHaveLength(1);
  });

  test('a build that was not asked, or is not a debug build, stays on Classic and sets no features', async () => {
    for (const [preset, debugBuild] of [
      [null, true],
      ['classic', true],
      ['modern', false]
    ] as const) {
      const { fakes, world } = await built(preset, debugBuild);

      expect(world.activePresetId()).toBe('classic');
      expect(fakes.features).toHaveLength(0);
    }
  });

  // spec: docs/modern-rendering/quality-tiers.md#player-preferences
  test('a live quality edit returns to the match while replacement textures are pending', async () => {
    const levels: string[] = [];
    const pending = Promise.withResolvers<boolean>();
    const finished: string[] = [];
    const { parts } = rig([]);
    const world = await createMatchWorld(
      inputsOf(
        'world_4',
        {},
        {
          textures: {
            ...STUB_TEXTURES,
            /** Records the requested quality while the network is stalled. */
            setQuality: (level) => {
              levels.push(level);
              void pending.promise.then(() => finished.push(level));
            }
          }
        }
      ),
      parts
    );
    if (world instanceof Error) throw world;
    try {
      const result = world.graphics.set('textureQuality', 'ultra');
      expect(result).not.toBeInstanceOf(Error);
      expect(world.graphics.get('textureQuality')).toBe('ultra');
      expect(levels.at(-1)).toBe('ultra');
      world.graphics.set('textureQuality', 'low');
      expect(levels.at(-1)).toBe('low');
      expect(finished).toHaveLength(0);
    } finally {
      pending.resolve(true);
      world.dispose();
    }
  });

  // spec: docs/modern-rendering/quality-tiers.md#player-preferences
  test('a normal match applies saved graphics and disables projected shadows', async () => {
    const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    let saved: null | string = null;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        /** Reads the saved preferences in this browser profile. */
        getItem: () => saved,
        /** Stores the lobby's preferences for the next match. */
        setItem: (_key: string, value: string) => {
          saved = value;
        }
      }
    });
    try {
      writePlayerSettings({
        ...readPlayerSettings(),
        graphicsQuality: 'high',
        postProcessing: true,
        shadows: false
      });
      const events: Events = [];
      const { features, parts } = rig(events);
      const world = await createMatchWorld(
        inputsOf('world_4', {}, { debugBuild: false }),
        parts
      );
      if (world instanceof Error) throw world;
      try {
        expect(world.graphics.get('particleQuality')).toBe('high');
        expect(world.graphics.get('shadowQuality')).toBe('classic');
        expect(features).toEqual([
          // T-517: Bloom intensity 1 resolves to the Modern preset's accent values.
          { bloom: { radius: 0.3, strength: 0.5, threshold: 0.9 } }
        ]);
        expect(events).toContain('shadows.enabled:false');
      } finally {
        world.dispose();
      }
    } finally {
      if (storage === undefined)
        Reflect.deleteProperty(globalThis, 'localStorage');
      else Object.defineProperty(globalThis, 'localStorage', storage);
    }
  });

  test('a pipeline that refuses the Modern features leaves the match on Classic', async () => {
    const fakes = rig([]);

    fakes.refuse.setFeatures = new Error('refused');

    const world = await createMatchWorld(
      inputsOf('world_4', { preset: 'modern' }, { debugBuild: true }),
      fakes.parts
    );

    if (world instanceof Error) throw world;
    expect(world.activePresetId()).toBe('classic');
  });

  test('the seam switches by id, answers the active id, and refuses an unknown or refused preset with a warning', async () => {
    const { fakes, world } = await built(null, false);

    expect(world.setPreset()).toBe('classic');
    expect(world.setPreset('modern')).toBe('modern');
    expect(fakes.features).toHaveLength(1);
    // Asking for the active preset again does nothing.
    expect(world.setPreset('modern')).toBe('modern');
    expect(fakes.features).toHaveLength(1);
    expect(world.setPreset('classic')).toBe('classic');
    expect(world.setPreset('nonsense')).toBe('classic');
    expect(warn).toHaveBeenCalledWith('preset ignored', {
      requested: 'nonsense'
    });
    warn.mockClear();
    fakes.refuse.setFeatures = new Error('refused');
    expect(world.setPreset('modern')).toBe('classic');
    expect(warn).toHaveBeenCalledWith('preset ignored', {
      requested: 'modern'
    });
  });

  test('the tone grade is absent until its module has arrived, and a closed world drops it', async () => {
    const { world } = await built(null, false);

    expect(world.toneGrade()).toBeUndefined();
    world.dispose();
    expect(world.toneGrade()).toBeUndefined();
  });
});

const TONE_GRADE = '../../render-kit/stack/features/tone-grade.ts';
const realToneGrade = {
  ...(await import('../../render-kit/stack/features/tone-grade.ts'))
};

/** What the stand-in tone grade saw. */
type GradeLog = { disposed: number; synced: boolean[] };

/** Replaces the tone grade module with one whose controller reports to `log` (the real one needs a GPU pipeline). */
const standInGrade = async (log: GradeLog) => {
  await mock.module(TONE_GRADE, () => ({
    ...realToneGrade,
    /** Fake: createToneGrade. */
    createToneGrade: () => ({
      /** Fake: dispose. */
      dispose: () => {
        log.disposed += 1;
      },
      /** Fake: sync. */
      sync: (modern: boolean) => {
        log.synced.push(modern);
      }
    })
  }));
};

afterAll(async () => {
  await mock.module(TONE_GRADE, () => realToneGrade);
});

/** Lets the dynamic import of the stand-in module and its `then` run. */
const settle = async () => {
  for (let turn = 0; turn < 20; turn += 1) await Bun.sleep(0);
};

describe('the tone grade of a debug build', () => {
  /** A debug-build world on world_4 around the stand-in module. */
  const debugWorld = async (preset: null | string) => {
    const log: GradeLog = { disposed: 0, synced: [] };

    await standInGrade(log);

    const world = await createMatchWorld(
      inputsOf('world_4', { preset }, { debugBuild: true }),
      rig([]).parts
    );

    if (world instanceof Error) throw world;

    return { log, world };
  };

  test('it arrives, is synced every frame with whether Modern is active, and is released with the world', async () => {
    const classic = await debugWorld(null);

    await settle();
    expect(classic.world.toneGrade()).toBeDefined();
    classic.world.finish();
    expect(classic.log.synced).toEqual([false]);
    expect(classic.log.disposed).toBe(0);
    classic.world.dispose();
    expect(classic.log.disposed).toBe(1);
    expect(classic.world.toneGrade()).toBeUndefined();
    classic.world.dispose();
    expect(classic.log.disposed).toBe(1);

    const modern = await debugWorld('modern');

    await settle();
    modern.world.finish();
    expect(modern.log.synced).toEqual([true]);
    modern.world.dispose();
  });

  test('a world closed before the module arrives releases the grade the moment it is made', async () => {
    const log: GradeLog = { disposed: 0, synced: [] };

    await standInGrade(log);

    const world = await createMatchWorld(
      inputsOf('world_4', {}, { debugBuild: true }),
      rig([]).parts
    );

    if (world instanceof Error) throw world;
    // No turn has passed since the build: the dynamic import has not resolved yet.
    expect(world.toneGrade()).toBeUndefined();
    world.dispose();
    await settle();
    expect(log.disposed).toBe(1);
    expect(world.toneGrade()).toBeUndefined();
  });
});
