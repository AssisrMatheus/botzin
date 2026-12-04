// The match scene's composition (T-393): `composeMatch` over fake modules, so the order and the arguments of the scene's
// wiring are checked without a renderer. Each test names the line of the scene it pins; deleting or reordering that line
// fails it. These replace the source-text tests of the deleted one-file body.
// spec: docs/specs/game/scenes/match.md#the-scene
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { EngineContext } from '../../engine/engine.ts';
import type {
  SceneContext,
  SceneEvent
} from '../../engine/scenes/scene-definition.ts';
import type { MatchData } from './resolve.ts';

import { createDisposer } from '../../engine/disposer.ts';
import { createEventBus } from '../../engine/event-bus.ts';
import { fluidRegion } from '../../render-kit/world/water-depth.ts';
import { createGameBus } from '../../shell/game-bus.ts';
import { inFlightPeaks } from './data/in-flight-data.ts';
import { composeMatch, type MatchModules, matchModules } from './scene.ts';

/** The device storage the match reads (the active-match record), in a runtime that has none. */
const STORAGE = { storage: true };

beforeAll(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: STORAGE
  });
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, 'localStorage');
});

/** The content the fakes load: a weapon with 3 projectiles, a field-item limit of 7. */
const CONTENT = {
  bots: { b1: { armor: { boundingBox: [1, 2, 3] } } },
  fieldItems: { maxItems: 7 },
  weapons: { SingleCannon: { image: { numProjectiles: 3 } } }
};

/** The newest snapshot the fake sim loop holds. */
const SNAPSHOT_FAKE = { snapshot: true };

type Options = {
  readonly blimpDelay?: number;
  readonly debug?: boolean;
  readonly emitters?: boolean;
  readonly host?: boolean;
  readonly link?: boolean;
  readonly manualClock?: boolean;
  readonly presented?: () => boolean;
  readonly replicas?: boolean;
  readonly startFails?: boolean;
  readonly waters?: readonly { position: number[]; scale: number[] }[];
};

/** Builds the fake modules, the context, the data and the logs one composition runs over. */
const bed = (options: Options = {}) => {
  /** What happened, in order. */
  const order: string[] = [];
  /** The first argument of each factory call, by factory name. */
  const args: Record<string, unknown[]> = {};
  /** Records a factory call. */
  const note = (name: string, value?: unknown) => {
    (args[name] ??= []).push(value);
    order.push(name);
  };
  const waters = options.waters ?? [];
  const lightningRules = { rule: 'lightning' };
  const mapEnvironment = {
    lightning: lightningRules,
    sky: { visibleDistance: 9 },
    terrain: { position: [1, 2, 0], squareSize: 3 },
    waters
  };
  const files = {
    content: CONTENT,
    contentText: 'content-text',
    keys: 'keys',
    mapEnvironment,
    shapeBlob: 'shapes',
    simBytes: 'sim-bytes',
    terrainData: { heights: [1] },
    terrainFile: 'terrain'
  };
  /** A disposable that logs its release. */
  const releasable = (name: string) => ({
    /** Logs the release. */
    dispose: () => {
      order.push(`dispose ${name}`);
    }
  });
  /** What the scene added to the scene graph, in order. */
  const added: unknown[] = [];
  const sceneGroup = {
    /** Records what is added. */
    add: (...objects: unknown[]) => {
      added.push(...objects);
    }
  };
  const decalsGroup = { group: 'decals' };
  const effectsGroup = { group: 'effects' };
  const emittersGroup = { group: 'emitters' };
  const replicasGroup = { parent: null };
  const waterMeshes = waters.map((_water, index) => ({
    mesh: `water-${String(index)}`
  }));
  const bus = {
    ...createGameBus(),
    /** Records the event. */
    dispatch: (event: unknown) => {
      note('bus.dispatch', event);
    },
    /** The measured viewport. */
    getState: () => ({
      status: 'loading',
      viewport: { deviceHeight: 1, deviceWidth: 1, dpr: 1 }
    })
  };
  const world = {
    precipitation: [],
    ...releasable('world'),
    botModels: new Map([
      [
        'Bot01Shape',
        {
          model: {
            /** The create handler of this fake or option. */
            create: () => 'bot',
            hasIdle: false,
            /** The mesh count handler of this fake or option. */
            meshCount: () => 0
          }
        }
      ]
    ]),
    camera: { camera: true },
    environment: { tuning: { waters: waterMeshes } },
    /** Records the world's last frame step (the projected shadows). */
    finish: () => {
      order.push('world.finish');
    },
    lighting: { lighting: true },
    pipeline: {
      /** Records the initial bake during scene creation. */
      bakeInitial: () => {
        order.push('bakeInitial');

        return Promise.resolve();
      },
      /** Records the particle layers dressed before the warm-up draws (T-552). */
      dressParticles: () => {
        order.push('dressParticles');
      },
      overlays: { layers: [] },
      /** Records a stack render (the warm-up stage's frame, T-503). */
      render: () => {
        order.push('pipeline.render');
      },
      /** The set additive active handler of this fake or option. */
      setAdditiveActive: (active: boolean) => {
        note('setAdditiveActive', active);
      },
      /** The set exact additive handler of this fake or option. */
      setExactAdditive: () => undefined
    },
    /** Records the leak plant. */
    plantLeak: () => {
      order.push('plantLeak');
    },
    projectedShadows: { shadows: true },
    replicas: {
      any: options.replicas === true,
      /** Draws the replicated shapes. */
      draw: (shapes: unknown) => {
        note('replicas.draw', shapes);

        return { group: replicasGroup };
      }
    },
    scene: sceneGroup,
    sceneObjects: {
      /** The blimp position handler of this fake or option. */
      blimpPosition: () => 'blimp-position',
      engineSoundDelayMs: options.blimpDelay,
      wasm: 'wasm'
    },
    stack: { geometryDetail: { scale: 1 } },
    statics: { statics: true }
  };
  const hud = {
    ...releasable('hud'),
    /** Records the stage's feedback removal. */
    clearFeedback: () => {
      order.push('hud.clearFeedback');
    },
    labels: 'labels',
    /** The load aid handler of this fake or option. */
    loadAid: () => {
      order.push('hud.loadAid');

      return Promise.resolve();
    },
    plates: 'plates',
    /** The receive handler of this fake or option. */
    receive: () => undefined,
    /** Records an overlay render. */
    render: () => {
      order.push('hud.render');
    },
    /** Records the stage's feedback. */
    stageFeedback: (events: unknown) => {
      note('hud.stageFeedback', events);
    },
    /** Records the placement of the labels and the plates (it sets the plates' screen size). */
    update: () => {
      order.push('hud.update');
    },
    /** Records the overlays' warm frame. */
    warm: () => {
      order.push('hud.warm');
    },
    /** Records the wiring. */
    wire: (wired: unknown) => {
      note('hud.wire', wired);
    }
  };
  const simLoop = {
    ...releasable('simLoop'),
    /** Advancing the sim: only the frame may call it (T-503). */
    advance: () => {
      order.push('simLoop.advance');
    },
    /** The fail handler of this fake or option. */
    fail: () => undefined,
    /** The newest snapshot. */
    latest: () => SNAPSHOT_FAKE,
    rayCast: 'ray-cast',
    /** The ray t handler of this fake or option. */
    rayT: () => 1,
    /** Records the reset it was given. */
    reset: (clear: () => void) => {
      note('simLoop.reset');
      clear();
    },
    /** The session handler of this fake or option. */
    session: () => undefined,
    /** The start: a local match starts here. */
    start: () => {
      order.push('simLoop.start');

      return options.startFails === true
        ? new Error('start failed')
        : undefined;
    },
    terrainCast: 'terrain-cast'
  };
  const driver = {
    ...releasable('driver'),
    /** The clear handler of this fake or option. */
    clear: () => undefined,
    /** The holder of handler of this fake or option. */
    holderOf: () => undefined,
    /** Records the wait for the shapes started so far (the combat load before the warm-up, T-552). */
    loaded: () => {
      note('driverLoaded');

      return Promise.resolve();
    },
    presentation: { maxRenderDpr: 1.5 },
    /** The set dev pose handler of this fake or option. */
    setDevPose: () => null,
    /** Records the roster models the combat load starts. */
    weaponModelFor: (weapon: string) => {
      note('prefetchWeapon', weapon);
    }
  };
  const rig = {
    ...releasable('rig'),
    readout: {
      /** The local camera follows the bot. */
      mode: () => 'bot'
    },
    routeLook: 'look',
    /** The set dev camera handler of this fake or option. */
    setDevCamera: () => null,
    state: {
      /** A zero chase distance puts the camera at the eye. */
      pos: () => 0
    }
  };
  const matchNet = {
    ...releasable('matchNet'),
    /** The connect handler of this fake or option. */
    connect: (connect: (handlers: unknown) => unknown) => {
      order.push('matchNet.connect');
      connect({ handlers: true });
    },
    /** The match's net link, when one is up. */
    link: () => (options.link === true ? link : undefined),
    /** The local client handler of this fake or option. */
    localClient: () => 1,
    /** The session handler of this fake or option. */
    session: () => undefined
  };
  const sound = {
    ...releasable('sound'),
    /** The play one shot handler of this fake or option. */
    playOneShot: (...played: unknown[]) => {
      note('sound.playOneShot', played);
    },
    /** The stats handler of this fake or option. */
    stats: () => ({})
  };
  const effects = {
    ...releasable('effects'),
    /** The cannon's shake, recorded. */
    applyShake: (shaken: unknown) => {
      note('applyShake', shaken);
    },
    /** The exact additive state. */
    exactAdditive: () => true,
    group: effectsGroup,
    /** The warm handler of this fake or option. */
    warm: () => undefined
  };
  const decals = {
    /** The decal add hook. */
    add: () => undefined,
    /** Records when background footprint textures can be drawn. */
    attachTextures: () => {
      note('decals.attachTextures');
    },
    group: decalsGroup,
    /** The stats handler of this fake or option. */
    stats: () => ({})
  };
  const emitterSet = {
    /** Whether an emitter is alive. */
    additiveAlive: () => false,
    group: emittersGroup,
    /** The warm handler of this fake or option. */
    warm: () => undefined
  };
  const link = {
    /** Records the chat bytes. */
    sendReliable: (bytes: unknown) => {
      note('link.sendReliable', bytes);

      return true;
    }
  };
  const matchEffects = {
    ...releasable('matchEffects'),
    /** Records the emitters handed over. */
    attachCannon: (cannon: unknown) => {
      note('matchEffects.attachCannon', cannon);
    },
    /** Records the world emitters attached during composition. */
    attachWorldEmitters: (emitters: unknown) => {
      note('matchEffects.attachWorldEmitters', emitters);
    }
  };
  const activation = {
    /** The activate handler of this fake or option. */
    activate: () => undefined,
    /** The apply viewport handler of this fake or option. */
    applyViewport: () => {
      order.push('applyViewport');
    },
    /** The detach handler of this fake or option. */
    detach: () => undefined
  };
  const ticks = {
    /** Logs the clear. */
    clear: () => {
      order.push('ticks.clear');
    },
    /** Records the report. */
    onTick: (report: unknown) => {
      note('ticks.onTick', report);
    },
    /** Logs the stop. */
    stop: () => {
      order.push('ticks.stop');
    }
  };
  /** The const handler of this fake or option. */
  const frame = () => options.presented?.() ?? true;
  /** The const handler of this fake or option. */
  const draw = () => undefined;
  /** Wraps a fake so the call is recorded with its first argument and the fake's value returned. */
  const fake = (name: string, value: unknown) => (first?: unknown) => {
    note(name, first);

    return value;
  };
  const fakes = {
    ...matchModules,
    bindRenderer: fake('bindRenderer', () => undefined),
    clientIdsOf: fake('clientIdsOf', ['c0']),
    createActivation: fake('createActivation', activation),
    createControls: fake('createControls', {
      /** The attach of this fake. */ attach: () => () => undefined
    }),
    createDecals: fake('createDecals', decals),
    createDispose: fake('createDispose', () => undefined),
    createFootprints: fake('createFootprints', {
      /** The place of this fake. */ place: () => true
    }),
    /** The create hud handler of this fake or option. */
    createHud: (first: unknown) => {
      note('createHud', first);

      return Promise.resolve(hud);
    },
    createInputSource: fake('createInputSource', 'inputs'),
    createMatchAudio: fake('createMatchAudio', sound),
    createMatchDriver: fake('createMatchDriver', driver),
    createMatchEffects: fake('createMatchEffects', matchEffects),
    createMatchFrame: fake('createMatchFrame', { draw, frame }),
    createMatchLightning: fake('createMatchLightning', { lightning: true }),
    createMatchNet: fake('createMatchNet', matchNet),
    createMatchRig: fake('createMatchRig', rig),
    /** The create match world handler of this fake or option. */
    createMatchWorld: (first: unknown) => {
      note('createMatchWorld', first);

      return Promise.resolve(world);
    },
    createNetDriver: fake('createNetDriver', 'net-driver'),
    createNetLink: fake('createNetLink', 'link'),
    createShapeLoaders: fake('createShapeLoaders', 'loaders'),
    createSimLoop: fake('createSimLoop', simLoop),
    createTickFanout: fake('createTickFanout', ticks),
    createWaterVolume: fake('createWaterVolume', 'water-volume'),
    /** The dev manifest handler of this fake or option. */
    devManifest: () =>
      Promise.resolve({ environment: true, match: true, weapons: ['w'] }),
    /** The gpu idle handler of this fake or option. */
    gpuIdle: (renderer: unknown) => {
      note('gpuIdle', renderer);

      return Promise.resolve();
    },
    /** The hold render scale cap handler of this fake or option. */
    holdRenderScaleCap: (...held: unknown[]) => {
      note('holdRenderScaleCap', held);

      return { /** The apply of this fake. */ apply: () => undefined };
    },
    /** The debug-only parts: none unless the test asks for them. */
    loadDebugParts: () => {
      order.push('loadDebugParts');

      return Promise.resolve(
        options.debug === true ? debugParts : noDebugParts
      );
    },
    /** The load footprint textures handler of this fake or option. */
    loadFootprintTextures: () => Promise.resolve({}),
    /** The load sim files handler of this fake or option. */
    loadSimFiles: (...loaded: unknown[]) => {
      note('loadSimFiles', loaded);

      return Promise.resolve(files);
    },
    /** The load sim wasm handler of this fake or option. */
    loadSimWasm: (bytes: unknown) => {
      note('loadSimWasm', bytes);

      return Promise.resolve({
        /** The create lightning bridge handler of this fake or option. */
        createLightningBridge: () => 'bridge',
        /** The create net session handler of this fake or option. */
        createNetSession: () => 'net-session'
      });
    },
    /** The load single cannon effects handler of this fake or option. */
    loadSingleCannonEffects: (first: unknown) => {
      note('loadSingleCannonEffects', first);

      return Promise.resolve(effects);
    },
    /** The load world emitters handler of this fake or option. */
    loadWorldEmitters: (first: unknown) => {
      note('loadWorldEmitters', first);

      return Promise.resolve(
        options.emitters === true ? emitterSet : new Error('no emitters')
      );
    },
    /** The mission's emitter nodes: one, or a refusal. */
    readWorldEmitters: () =>
      options.emitters === true ? { nodes: [1] } : new Error('no emitters'),
    /** The warm up match handler of this fake or option. */
    warmUpMatch: (...warmed: unknown[]) => {
      note('warmUpMatch', warmed);

      return Promise.resolve();
    }
  } as unknown as MatchModules;
  const noDebugParts = {
    inspector: undefined,
    seamModule: undefined,
    timing: undefined,
    uniformTracker: undefined
  };
  const debugInspector = { inspector: true };
  const debugTracker = { tracker: true };
  const debugSeamModule = {
    /** Records the seam's inputs. */
    createDebugSeam: (seamDeps: unknown) => {
      note('createDebugSeam', seamDeps);

      return {
        match: 'seam-match',
        net: 'seam-net',
        /** The populate inspector of this fake. */ populateInspector: () => {
          order.push('populateInspector');
        },
        resources: 'seam-resources'
      };
    },
    /** The parse dev camera of this fake. */ parseDevCamera: () =>
      'parse-camera',
    /** The parse dev pose of this fake. */ parseDevPose: () => 'parse-pose'
  };
  const debugParts = {
    inspector: debugInspector,
    seamModule: debugSeamModule,
    timing: undefined,
    uniformTracker: debugTracker
  };
  const disposer = createDisposer();
  const renderer = { backend: {}, info: {} };
  const viewport = {
    /** The current handler of this fake or option. */
    current: () => ({}),
    /** The render width handler of this fake or option. */
    renderWidth: () => 5,
    /** The subscribe handler of this fake or option. */
    subscribe: () => () => undefined
  };
  const controller = new AbortController();
  const context = {
    audio: 'audio',
    bus,
    canvas: 'canvas',
    debug: undefined,
    disposer,
    events: createEventBus<SceneEvent>(),
    gpu: 'gpu',
    page: {
      /** The share room handler of this fake or option. */
      shareRoom: (room: unknown) => {
        note('page.shareRoom', room);
      }
    },
    renderer,
    signal: controller.signal,
    textures: {
      /** The scene owns its pending texture replacements. */
      scene: () => releasable('sceneTextures')
    },
    viewport
  } as unknown as SceneContext<EngineContext>;
  const params = {
    debug: {
      aim: false,
      camera: null,
      clock: options.manualClock === true ? 'manual' : 'real',
      inspector: false,
      labels: false,
      lagMs: 40,
      performance: false,
      pose: null,
      script: false,
      shots: 1
    },
    map: 'world_1',
    setup: { seed: [2, 3] },
    versions: { assets: 'a1', client: 'c1', sim: 's1' }
  };
  const data = {
    params,
    room:
      options.host === true
        ? { kind: 'host', roomId: 'room-1', secret: 'secret-1' }
        : { kind: 'local' },
    setup: {
      clients: [{ botDef: 'Bot01Shape', items: ['SingleCannon'] }],
      setup: true
    },
    transport:
      options.host === true
        ? {
            /** Records the connection's inputs. */
            connect: (connection: unknown) => {
              note('transport.connect', connection);

              return 'transport';
            },
            info: {}
          }
        : undefined
  } as unknown as MatchData;

  return {
    added,
    args,
    bus,
    context,
    controller,
    data,
    debugInspector,
    debugSeamModule,
    debugTracker,
    decals,
    decalsGroup,
    disposer,
    driver,
    effects,
    effectsGroup,
    emitterSet,
    emittersGroup,
    fakes,
    files,
    hud,
    link,
    mapEnvironment,
    matchEffects,
    matchNet,
    order,
    renderer,
    replicasGroup,
    rig,
    sceneGroup,
    simLoop,
    sound,
    ticks,
    waterMeshes,
    world
  };
};

/** The first recorded argument of a factory, failing the test when it never ran. */
const first = (args: Record<string, unknown[]>, name: string) => {
  const list = args[name];

  expect(list, name).toBeDefined();

  return list?.[0] as Record<string, unknown>;
};

/** Composes a match and returns it, failing the test on a refusal. */
const compose = async (options: Options = {}) => {
  const setup = bed(options);
  const composed = await composeMatch(setup.context, setup.data, setup.fakes);

  if (composed instanceof Error) {
    throw composed;
  }

  expect(setup.args.loadSingleCannonEffects).toBeUndefined();
  setup.context.events.emit({ type: 'scene:ready' });
  await Promise.resolve();
  await Promise.resolve();
  return { ...setup, composed };
};

describe('the boot order', () => {
  test('the sim version the params name is fetched, with the map, before the simulation is instantiated', async () => {
    const { args, order } = await compose();

    expect(args.loadSimFiles?.[0]).toEqual(['world_1', 's1']);
    expect(args.loadSimWasm?.[0]).toBe('sim-bytes');
    expect(order.indexOf('loadSimWasm')).toBeGreaterThan(
      order.indexOf('loadSimFiles')
    );
  });

  test('the world is built with the engine cache before the driver is created', async () => {
    const { args, order } = await compose();

    expect(first(args, 'createMatchWorld').gpu).toBe('gpu');
    expect(first(args, 'createMatchWorld').textures).toBe(
      first(args, 'createShapeLoaders').textures
    );
    expect(order.indexOf('createMatchDriver')).toBeGreaterThan(
      order.indexOf('createMatchWorld')
    );
  });

  test('the driver gets the shape loaders over the engine cache, the loader and the match lighting', async () => {
    const { args } = await compose();

    const { textures, ...options } = first(args, 'createShapeLoaders');
    expect(typeof (textures as { loadTexture: unknown }).loadTexture).toBe(
      'function'
    );
    expect(options).toEqual({
      geometryDetail: { scale: 1 },
      gpu: 'gpu',
      lighting: { lighting: true }
    });
    expect(first(args, 'createMatchDriver').loaders).toBe('loaders');
  });

  test('a local match starts its session before the scene is returned, and a hosted one does not', async () => {
    expect((await compose()).order).toContain('simLoop.start');
    expect((await compose({ host: true })).order).not.toContain(
      'simLoop.start'
    );
  });

  test('a start that fails returns the failure', async () => {
    const setup = bed({ startFails: true });
    const failed = await composeMatch(setup.context, setup.data, setup.fakes);

    expect(failed).toBeInstanceOf(Error);
    expect((failed as Error).message).toBe('start failed');
  });
});

describe('the pools', () => {
  test('the driver pools are sized from the content, and their growth is logged', async () => {
    const { args } = await compose();
    const driver = first(args, 'createMatchDriver');

    expect(driver.peaks).toEqual(inFlightPeaks(CONTENT));
    expect(driver.peaks).toEqual({ items: 7, projectiles: 3 });
    expect(typeof driver.log).toBe('function');
    expect(driver.maxRenderDpr).toBeGreaterThan(0);
  });
});

describe('the render-scale cap', () => {
  test('the cap is held on the scope disposer with the driver presentation, before the first applyViewport', async () => {
    const { args, order } = await compose();
    const [viewport, cap, disposer] = args.holdRenderScaleCap?.[0] as [
      unknown,
      () => number,
      unknown
    ];

    expect(typeof (viewport as { current: unknown }).current).toBe('function');
    expect(cap()).toBe(1.5);
    expect(disposer).toBeDefined();
    expect(order.indexOf('applyViewport')).toBeGreaterThan(
      order.indexOf('holdRenderScaleCap')
    );
  });

  test('the cap is held with the scene own disposer, so an aborted transition hands it back', async () => {
    const { args, disposer } = await compose();

    expect((args.holdRenderScaleCap?.[0] as unknown[])[2]).toBe(disposer);
  });

  test('the activation applies that cap handle, and the scene takes the size once before the warm-up', async () => {
    const { args, order } = await compose();

    expect(first(args, 'createActivation').cap).toBeDefined();
    expect(order.filter((name) => name === 'applyViewport')).toHaveLength(1);
    expect(order.indexOf('applyViewport')).toBeGreaterThan(
      order.indexOf('simLoop.start')
    );
  });
});

describe('the effects', () => {
  test('the strikes are built from the map rules, the scene and the session, then the effects over them, then the emitters are handed over', async () => {
    const { args, mapEnvironment, order, sceneGroup } = await compose();
    const lightning = first(args, 'createMatchLightning');
    const effects = first(args, 'createMatchEffects');

    expect(lightning.rules).toBe(mapEnvironment.lightning);
    expect(lightning.scene).toBe(sceneGroup);
    expect(lightning.seed).toEqual([2, 3]);
    expect(lightning.waters).toBe(mapEnvironment.waters);
    expect(lightning.terrainCast).toBe('terrain-cast');
    expect(typeof lightning.session).toBe('function');
    expect(effects.lightning).toEqual({ lightning: true });
    expect(effects.cannon).toBeUndefined();
    expect(args['matchEffects.attachCannon']?.[0]).toBeDefined();
    expect(effects.decals).toBeDefined();
    expect(effects.footprints).toBeDefined();
    expect(order.indexOf('createMatchEffects')).toBeGreaterThan(
      order.indexOf('createMatchLightning')
    );
    expect(order.indexOf('matchEffects.attachWorldEmitters')).toBeGreaterThan(
      order.indexOf('createMatchEffects')
    );
    // No emitter loaded here, so none is handed over.
    expect(args['matchEffects.attachWorldEmitters']?.[0]).toBeUndefined();
  });

  test('the thunder goes through the sound one-shot at the strike place', async () => {
    const { args } = await compose();
    const lightning = first(args, 'createMatchLightning') as {
      onThunder: (cue: unknown) => void;
    };

    lightning.onThunder({ delaySeconds: 2, position: [1, 2, 3], profile: 'p' });

    expect(args['sound.playOneShot']?.[0]).toEqual(['p', 2, [1, 2, 3]]);
  });

  test('the effects are built over the loaded cannon effects with the ray cast and the engine loader', async () => {
    const { args } = await compose();
    const cannon = first(args, 'loadSingleCannonEffects');

    expect(cannon.castRay).toBe('ray-cast');
    expect(
      typeof (cannon.textures as { loadTexture: unknown }).loadTexture
    ).toBe('function');
    expect(cannon.wasm).toBe('wasm');
  });
});

describe('the sound', () => {
  test('it is made on the engine audio context with the content and the map', async () => {
    const { args } = await compose();
    const audio = first(args, 'createMatchAudio');

    expect(audio.audio).toBe('audio');
    expect(audio.content).toBe(CONTENT);
    expect(audio.map).toBe('world_1');
  });

  test('a map without the blimp movie gets no engine loop, and one with it gets the delay and the blimp place', async () => {
    const without = first((await compose()).args, 'createMatchAudio');
    const withBlimp = first(
      (await compose({ blimpDelay: 250 })).args,
      'createMatchAudio'
    ) as { blimp: { delayMs: number; position: () => unknown } };

    expect(without.blimp).toBeUndefined();
    expect(withBlimp.blimp.delayMs).toBe(250);
    expect(withBlimp.blimp.position()).toBe('blimp-position');
  });

  test('a map without waters has no water volume, and one with waters gets the volume of its blocks', async () => {
    const dry = await compose();
    const wet = await compose({
      waters: [{ position: [0, 0, 0], scale: [1, 1, 1] }]
    });

    expect(first(dry.args, 'createMatchAudio').water).toBeNull();
    expect(dry.args.createWaterVolume).toBeUndefined();
    expect(first(wet.args, 'createMatchAudio').water).toBe('water-volume');
    expect(wet.args.createWaterVolume?.[0]).toBe(wet.mapEnvironment.waters);
  });
});

describe('the net session', () => {
  test('the active-match record and the sim version are the params, each field as it is', async () => {
    const { args } = await compose();
    const net = first(args, 'createMatchNet');

    expect(net.versions).toEqual({ assets: 'a1', client: 'c1', sim: 's1' });
    expect(net.storage).toBe(STORAGE);
    expect(net.roomId).toBeNull();
  });

  test('a hosted match shares its room and connects with the room secret and the params versions, once the scene is activated', async () => {
    const { args, composed, order } = await compose({ host: true });

    // T-503: the rollback session starts after the warm-up, so nothing connects while the scene is created and warmed.
    expect(order).not.toContain('matchNet.connect');
    await composed.scene.warmUp?.(new AbortController().signal);
    expect(order).not.toContain('matchNet.connect');
    composed.scene.activate();

    const link = first(args, 'createNetLink');

    expect(first(args, 'page.shareRoom')).toEqual({
      kind: 'host',
      roomId: 'room-1',
      secret: 'secret-1'
    });
    expect(first(args, 'createMatchNet').roomId).toBe('room-1');
    expect(link.lagMs).toBe(40);
    expect(link.transport).toBe('transport');
    expect(first(args, 'transport.connect')).toMatchObject({
      roomId: 'room-1',
      secret: 'secret-1',
      versions: { assets: 'a1', client: 'c1', sim: 's1' }
    });
    expect(order.indexOf('page.shareRoom')).toBeLessThan(
      order.indexOf('matchNet.connect')
    );
    expect(order.filter((entry) => entry === 'matchNet.connect')).toHaveLength(
      1
    );
    composed.scene.activate();
    expect(order.filter((entry) => entry === 'matchNet.connect')).toHaveLength(
      1
    );
  });

  test('a local match never advances the sim before the scene frames: the loop starts its session, nothing ticks it', async () => {
    const { args, composed, order } = await compose();

    await composed.scene.warmUp?.(new AbortController().signal);
    composed.scene.activate();

    // spec: docs/specs/game/engine/shader-warm-up.md#the-stage
    expect(order).toContain('simLoop.start');
    expect(order).not.toContain('simLoop.advance');
    expect(order).not.toContain('matchNet.connect');
    expect(args.createNetLink).toBeUndefined();
  });

  test('a local match connects to nobody', async () => {
    const { args } = await compose();

    expect(args.createNetLink).toBeUndefined();
    expect(args['page.shareRoom']).toBeUndefined();
  });
});

describe('the HUD', () => {
  test('the HUD is wired over the controls and the bus, and its terrain ray is the sim ray', async () => {
    const { args } = await compose();
    const wired = first(args, 'hud.wire') as {
      atPlayerEye: () => boolean;
      local: boolean;
      terrainT: (from: number[], to: number[]) => number;
    };

    expect(wired.local).toBe(true);
    expect(wired.terrainT([0, 0, 0], [1, 1, 1])).toBe(1);
    expect(wired.atPlayerEye()).toBe(true);
  });

  test('the HUD is built over the world camera and scene with the height field of the terrain', async () => {
    const { args, mapEnvironment } = await compose();
    const hud = first(args, 'createHud') as {
      field: { heights: number[]; origin: number[]; squareSize: number };
      visibleDistance: number;
    };

    expect(hud.field).toEqual({
      heights: [1],
      origin: [1, 2],
      squareSize: 3
    });
    expect(hud.visibleDistance).toBe(mapEnvironment.sky.visibleDistance);
  });
});

describe('the scene the loop drives', () => {
  // spec: docs/specs/game/engine/shader-warm-up.md#the-step
  test('keeps loading through activation and empty frames until the first live draw', async () => {
    let presented = false;
    const { args, composed } = await compose({
      /** Whether the fake frame submitted a snapshot. */
      presented: () => presented
    });
    const info = {
      deltaS: 0,
      elapsedS: 0,
      frame: 0,
      time: new Float64Array(2)
    };
    const ready = {
      backend: 'webgpu',
      sceneTerrain: true,
      type: 'renderer/ready'
    };

    await composed.scene.warmUp?.(new AbortController().signal);
    composed.scene.activate();
    composed.scene.frame(info);
    expect(args['bus.dispatch'] ?? []).not.toContainEqual(ready);

    presented = true;
    composed.scene.frame(info);
    composed.scene.frame(info);
    expect(
      args['bus.dispatch']?.filter(
        (event) => (event as { type: string }).type === ready.type
      )
    ).toEqual([ready]);
  });

  test('the activation, the frame and the dispose are the modules, and the scene has a warm-up', async () => {
    const { args, composed } = await compose();

    expect(typeof composed.scene.warmUp).toBe('function');
    expect(typeof composed.scene.activate).toBe('function');
    expect(typeof composed.scene.frame).toBe('function');
    expect(first(args, 'createMatchFrame').local).toBe(true);
    expect(first(args, 'createMatchFrame').manualClock).toBe(false);
    expect(first(args, 'createMatchFrame').profile).toBeUndefined();
  });

  test('the warm-up runs the match warm-up over the pieces under the transition signal, and idles on the renderer', async () => {
    const { args, composed, renderer, sceneGroup } = await compose();
    const signal = new AbortController().signal;

    await composed.scene.warmUp?.(signal);

    const [deps, passed] = args.warmUpMatch?.[0] as [
      Record<string, unknown> & { idle: () => Promise<void> },
      AbortSignal
    ];

    expect(passed).toBe(signal);
    expect(deps.scene).toBe(sceneGroup);
    expect(deps.manualClock).toBe(false);
    expect((deps.worldEmitters as () => unknown)()).toBeUndefined();
    await deps.idle();
    expect(args.gpuIdle?.[0]).toBe(renderer);
  });

  test('the dispose is the teardown over the world, the HUD, the sound, the effects and the net, and stops through the fan-out', async () => {
    const {
      args,
      driver,
      effects,
      hud,
      matchEffects,
      matchNet,
      rig,
      simLoop,
      sound,
      world
    } = await compose();
    const parts = first(args, 'createDispose');

    expect(parts.world).toBe(world);
    expect(parts.hud).toBe(hud);
    expect(parts.sound).toBe(sound);
    expect(parts.matchNet).toBe(matchNet);
    expect(parts.matchEffects).toBe(matchEffects);
    expect(parts.driver).toBe(driver);
    expect(parts.rig).toBe(rig);
    expect(parts.simLoop).toBe(simLoop);
    expect(effects).toBeDefined();
    expect(typeof parts.stopMatch).toBe('function');
    expect(typeof parts.detach).toBe('function');
  });

  test('a restart through the activation clears the match, then plants the leak, after the sim loop resets', async () => {
    const { args, order } = await compose();
    const activation = first(args, 'createActivation') as {
      reset: () => void;
    };

    activation.reset();

    expect(order.slice(-3)).toEqual([
      'simLoop.reset',
      'ticks.clear',
      'plantLeak'
    ]);
  });
});

describe('the scope disposer', () => {
  test('an aborted transition releases the camera rig and pending texture replacements', async () => {
    const { disposer, order } = await compose();

    disposer.dispose();
    expect(order).toContain('dispose rig');
    expect(order).toContain('dispose sceneTextures');
  });
});

/** The first call's argument, as the shape of the closures a test calls on it. */
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the type parameter names the shape a test calls on the record
const argsOf = <Shape>(args: Record<string, unknown[]>, name: string) =>
  first(args, name) as unknown as Shape;

/** What the tests call on the cannon effects' options. */
type CannonArgs = {
  additive: { setActive: (alive: boolean) => void; setEnabled: unknown };
};
/** What the tests call on the dispose parts. */
type DisposeArgs = {
  inspector: unknown;
  projectile: { dispose: () => void };
  stopMatch: () => void;
  uniformTracker: unknown;
};
/** What the tests read of the driver's options. */
type DriverArgs = {
  ball: () => {
    geometry: {
      addEventListener: (type: string, listener: () => void) => void;
    };
    material: {
      addEventListener: (type: string, listener: () => void) => void;
    };
  };
  labels: unknown;
  parseDevPose: unknown;
  plates: unknown;
};
/** What the tests read of the world emitters' options. */
type EmitterArgs = {
  exact: () => boolean;
  wasm: unknown;
  waters: { area: number; drawable: unknown; surfaceZ: number }[];
};
/** What the tests read of the input source's options. */
type InputArgs = { clientIds: unknown; look: unknown; script: unknown };
/** What the tests call on the net session's options. */
type NetArgs = {
  createDriver: (made: {
    clientId: number;
    send: () => void;
    session: unknown;
  }) => unknown;
  createSession: (clientId: number) => unknown;
  halted: () => boolean;
  publish: (net: unknown) => void;
};
/** What the tests read of the rollback driver's options. */
type NetDriverArgs = {
  keys: unknown;
  now: () => number;
  onTick: unknown;
  send: unknown;
  session: unknown;
};
/** What the tests read of the rig's options. */
type RigArgs = {
  holderOf: unknown;
  localClient: () => unknown;
  parseDevCamera: unknown;
  shake: (shaken: unknown) => void;
};
/** What the tests call on the sim loop's options. */
type SimLoopArgs = {
  inputs: (trajectory: unknown) => unknown;
  onFail: (error: Error) => void;
  onSession: (created: { replicas: () => unknown }) => unknown;
  onTick: (report: unknown) => void;
};
/** What the tests call on the HUD wiring. */
type WireArgs = { sendReliable: (bytes: Uint8Array) => boolean };

describe('what the scene adds to the scene graph', () => {
  test('the decals and the cannon effects are in the scene', async () => {
    const { added, decalsGroup, effectsGroup } = await compose();

    expect(added).toContain(decalsGroup);
    expect(added).toContain(effectsGroup);
  });

  test('leaving while the combat assets load releases their GPU resources on arrival', async () => {
    const setup = bed();
    const composed = await composeMatch(setup.context, setup.data, setup.fakes);
    expect(composed).not.toBeInstanceOf(Error);
    const received: string[] = [];
    setup.context.events.on('asset:prefetch', ({ name }) =>
      received.push(name)
    );
    setup.context.events.on('asset:ready', ({ name }) => received.push(name));
    setup.context.events.emit({ type: 'scene:ready' });
    setup.controller.abort();
    await Promise.resolve();
    await Promise.resolve();
    expect(received).toEqual(['combat-effects']);
    expect(setup.added).not.toContain(setup.effectsGroup);
    expect(setup.order).toContain('dispose effects');
  });

  test('the loaded world emitters are in the scene, handed to the effects and to the warm-up', async () => {
    const { added, args, composed, emitterSet, emittersGroup } = await compose({
      emitters: true
    });

    expect(added).toContain(emittersGroup);
    expect(args['matchEffects.attachWorldEmitters']?.[0]).toBe(emitterSet);
    await composed.scene.warmUp?.(new AbortController().signal);
    const deps = (args.warmUpMatch?.[0] as [Record<string, () => unknown>])[0];

    expect(deps.worldEmitters?.()).toBe(emitterSet);
  });

  test('a map without emitters adds none', async () => {
    const { added, emittersGroup } = await compose();

    expect(added).not.toContain(emittersGroup);
  });

  test('the replicated shapes of a new session are drawn once and added', async () => {
    const { added, args, replicasGroup } = await compose({ replicas: true });
    const loop = argsOf<SimLoopArgs>(args, 'createSimLoop');
    const shapes = ['shape'];

    expect(
      loop.onSession({
        /** The replicas of this fake. */ replicas: () => shapes
      })
    ).toBeUndefined();
    expect(args['replicas.draw']?.[0]).toBe(shapes);
    expect(added).toContain(replicasGroup);
  });

  test('a session on a map without replicated shapes draws none', async () => {
    const { args } = await compose();
    const loop = argsOf<SimLoopArgs>(args, 'createSimLoop');

    loop.onSession({
      /** The replicas of this fake. */ replicas: () => ['shape']
    });

    expect(args['replicas.draw']).toBeUndefined();
  });
});

describe('the closures the scene hands its modules', () => {
  test('the trajectory aid loads before the net session is built', async () => {
    const { order } = await compose();

    expect(order).toContain('hud.loadAid');
    expect(order.indexOf('hud.loadAid')).toBeLessThan(
      order.indexOf('createMatchNet')
    );
  });

  test('the cannon additive state is kept, and the pass runs when it or an emitter is alive', async () => {
    const { args, world } = await compose();
    const cannon = argsOf<CannonArgs>(args, 'loadSingleCannonEffects');
    const cells = argsOf<{
      cells: { cannonAdditive: boolean; paused: boolean };
    }>(args, 'createMatchFrame').cells;

    cannon.additive.setActive(true);

    expect(cells.cannonAdditive).toBe(true);
    expect(args.setAdditiveActive?.at(-1)).toBe(true);
    cannon.additive.setActive(false);
    expect(cells.cannonAdditive).toBe(false);
    expect(args.setAdditiveActive?.at(-1)).toBe(false);
    expect(cannon.additive.setEnabled).toBe(world.pipeline.setExactAdditive);
  });

  test('the world emitters see the exact additive switch, their water blocks and the loaded layers', async () => {
    const { args, waterMeshes } = await compose({
      emitters: true,
      waters: [{ position: [0, 0, 0], scale: [2, 3, 1] }]
    });
    const emitters = argsOf<EmitterArgs>(args, 'loadWorldEmitters');
    const [water] = emitters.waters as {
      area: number;
      drawable: unknown;
      surfaceZ: number;
    }[];

    expect(emitters.exact()).toBe(true);
    expect(emitters.wasm).toBe('wasm');
    expect(water?.drawable).toBe(waterMeshes[0]?.mesh);
    expect(water?.area).toBe(6);
    expect(water?.surfaceZ).toBe(fluidRegion([0, 0, 0], [2, 3, 1]).surfaceZ);
  });

  test('the footprints become decals through the decal queue', async () => {
    const { args, decals } = await compose();

    expect(
      argsOf<{ cast: unknown; hooks: { add: unknown } }>(
        args,
        'createFootprints'
      ).hooks.add
    ).toBe(decals.add);
    expect(
      argsOf<{ cast: unknown; hooks: { add: unknown } }>(
        args,
        'createFootprints'
      ).cast
    ).toBe('terrain-cast');
  });

  test('the effects shake the camera the rig hands them', async () => {
    const { args } = await compose();
    const shaken = { shaken: true };

    argsOf<RigArgs>(args, 'createMatchRig').shake(shaken);

    expect(args.applyShake?.[0]).toBe(shaken);
  });

  test('the rig reads the driver holders, the local client and the viewport', async () => {
    const { args, driver } = await compose();
    const rig = argsOf<RigArgs>(args, 'createMatchRig');

    expect(rig.holderOf).toBe(driver.holderOf);
    expect(rig.localClient()).toBe(1);
  });

  test('a tick of the sim loop reaches the fan-out, and a failure is shown with its message', async () => {
    const { args, bus } = await compose();
    const loop = argsOf<SimLoopArgs>(args, 'createSimLoop');
    const report = { events: [] };

    loop.onTick(report);
    loop.onFail(new Error('boom'));

    expect(args['ticks.onTick']?.[0]).toBe(report);
    expect(args['bus.dispatch']).toContainEqual({
      message: 'boom',
      status: 'error',
      type: 'renderer/failed'
    });
    expect(bus).toBeDefined();
  });

  test('the local input source reads the mouse look of the rig and the clients of the setup', async () => {
    const { args, data } = await compose();
    const loop = argsOf<SimLoopArgs>(args, 'createSimLoop');

    expect(loop.inputs('trajectory')).toBe('inputs');
    const inputs = argsOf<InputArgs>(args, 'createInputSource');

    expect(args.clientIdsOf?.[0]).toBe(data.setup);
    expect(inputs.clientIds).toEqual(['c0']);
    expect(inputs.look).toBe('look');
    expect(inputs.script).toBeUndefined();
  });

  test('the rollback driver is built over its own input source, the delay clock, the tick fan-out and the session', async () => {
    const { args, ticks } = await compose({ host: true });
    const net = argsOf<NetArgs>(args, 'createMatchNet');
    const session = {
      /** The trajectory of this fake. */ trajectory: () => undefined
    };
    /** The const of this fake. */ const send = () => undefined;

    expect(net.createDriver({ clientId: 5, send, session })).toBe('net-driver');
    const inputs = args.createInputSource?.at(-1) as Record<string, unknown>;
    const driver = argsOf<NetDriverArgs>(args, 'createNetDriver');

    expect(inputs.clientIds).toEqual([5]);
    expect(inputs.look).toBe('look');
    expect(driver.onTick).toBe(ticks.onTick);
    expect(driver.send).toBe(send);
    expect(driver.session).toBe(session);
    expect(driver.keys).toBe('keys');
    expect(typeof driver.now()).toBe('number');
  });

  test('the rollback session is created over the files of the match as the client the transport decided', async () => {
    const { args } = await compose({ host: true });
    const net = argsOf<NetArgs>(args, 'createMatchNet');

    expect(net.createSession(2)).toBe('net-session');
  });

  test('a rollback match waits while paused or on the manual clock, and a local one is never halted by neither', async () => {
    const live = await compose({ host: true });
    const cells = argsOf<{
      cells: { cannonAdditive: boolean; paused: boolean };
    }>(live.args, 'createMatchFrame').cells as {
      paused: boolean;
    };
    const net = argsOf<NetArgs>(live.args, 'createMatchNet');

    expect(net.halted()).toBe(false);
    cells.paused = true;
    expect(net.halted()).toBe(true);
    const manual = await compose({ host: true, manualClock: true });

    expect(argsOf<NetArgs>(manual.args, 'createMatchNet').halted()).toBe(true);
  });

  test('the network panel is told through the bus, and the net link hands reliable frames to the HUD', async () => {
    const { args, composed, hud } = await compose({ host: true });
    const net = argsOf<NetArgs>(args, 'createMatchNet');

    composed.scene.activate();
    net.publish({ status: 'x' });

    expect(args['bus.dispatch']).toContainEqual({
      net: { status: 'x' },
      type: 'net/update'
    });
    expect(
      argsOf<{ onReliable: unknown }>(args, 'createNetLink').onReliable
    ).toBe(hud.receive);
  });

  test('the driver draws the labels and the nameplates of the HUD', async () => {
    const { args, hud } = await compose();
    const driver = argsOf<DriverArgs>(args, 'createMatchDriver');

    expect(driver.labels).toBe(hud.labels);
    expect(driver.plates).toBe(hud.plates);
  });

  test('chat goes out over the net link, and without one it goes nowhere', async () => {
    const without = await compose();
    const wired = argsOf<WireArgs>(without.args, 'hud.wire');
    const bytes = new Uint8Array(2);

    expect(wired.sendReliable(bytes)).toBe(false);
    const linked = await compose({ link: true });

    expect(argsOf<WireArgs>(linked.args, 'hud.wire').sendReliable(bytes)).toBe(
      true
    );
    expect(linked.args['link.sendReliable']?.[0]).toBe(bytes);
  });
});

describe('the warm-up wiring', () => {
  test('it reads the sim loop snapshot and the match pieces', async () => {
    const { args, composed, driver, hud, world } = await compose();

    await composed.scene.warmUp?.(new AbortController().signal);
    const deps = (args.warmUpMatch?.[0] as [Record<string, unknown>])[0] as {
      driver: unknown;
      hud: unknown;
      latest: () => unknown;
      pipeline: unknown;
      sceneObjects: unknown;
      statics: unknown;
    };

    expect(deps.latest()).toBe(SNAPSHOT_FAKE);
    expect(deps.driver).toBe(driver);
    expect(deps.hud).toBe(hud);
    expect(deps.pipeline).toBe(world.pipeline);
    expect(deps.sceneObjects).toBe(world.sceneObjects);
    expect(deps.statics).toBe(world.statics);
  });
});

describe('the warm-up stage wiring', () => {
  // spec: docs/specs/game/engine/shader-warm-up.md#the-stage
  test('the warm-up waits for the combat content: the effects and the shapes load before it draws (T-552)', async () => {
    const setup = bed();
    const composed = await composeMatch(setup.context, setup.data, setup.fakes);

    if (composed instanceof Error) throw composed;
    expect(setup.args.loadSingleCannonEffects).toBeUndefined();
    await composed.scene.warmUp?.(new AbortController().signal);

    expect(setup.args.loadSingleCannonEffects).toBeDefined();
    expect(setup.order.indexOf('driverLoaded')).toBeGreaterThanOrEqual(0);
    expect(setup.order.indexOf('driverLoaded')).toBeLessThan(
      setup.order.indexOf('warmUpMatch')
    );
    // The Modern particle layers are dressed after the effects are in the scene and before the warm-up draws.
    expect(setup.order.indexOf('dressParticles')).toBeGreaterThanOrEqual(0);
    expect(setup.order.indexOf('dressParticles')).toBeLessThan(
      setup.order.indexOf('warmUpMatch')
    );
    expect(setup.added).toContain(setup.effectsGroup);
  });

  test('the stage is the room roster over the match pieces, with no sound and no snapshot', async () => {
    const { args, composed, driver, hud } = await compose();

    await composed.scene.warmUp?.(new AbortController().signal);
    const deps = (args.warmUpMatch?.[0] as [Record<string, unknown>])[0] as {
      stage: {
        deps: (spent: () => boolean) => Record<string, unknown>;
        roster: unknown;
      };
    };
    const stage = deps.stage.deps(() => false);

    // Every match stages its whole roster (T-552): the bots, their weapons and the deployed shapes among them.
    expect(deps.stage.roster).toEqual({
      botDefs: ['Bot01Shape'],
      deployed: [],
      weapons: (deps.stage.roster as { weapons: string[] }).weapons
    });
    expect(stage.driver).toBe(driver);
    expect(Object.keys(stage).toSorted()).toEqual([
      'camera',
      'driver',
      'effects',
      'frame',
      'hud',
      'reveal',
      'spent'
    ]);
    expect(Object.keys(stage)).not.toContain('sound');
    (stage.hud as { feedback: (events: unknown) => void }).feedback(['e']);
    expect(args['hud.stageFeedback']?.[0]).toEqual(['e']);
    expect(hud).toBeDefined();
  });

  // spec: docs/specs/game/engine/shader-warm-up.md#the-stage
  test('a stage frame places the HUD before it draws, as a match frame does', async () => {
    const { args, composed, order } = await compose();

    await composed.scene.warmUp?.(new AbortController().signal);
    const deps = (args.warmUpMatch?.[0] as [Record<string, unknown>])[0] as {
      stage: {
        deps: (spent: () => boolean) => { frame: (snapshot: unknown) => void };
      };
    };
    const from = order.length;

    deps.stage.deps(() => false).frame({ entities: [] });
    // `hud.update` sizes the plates' screen; without it their name sheet is scaled by a 1 px screen and its canvas
    // exceeds the device's texture limit (T-503: a 20916 x 7347 texture under the manual clock).
    expect(order.slice(from)).toEqual([
      'hud.update',
      'world.finish',
      'hud.warm',
      'hud.render',
      'pipeline.render'
    ]);
  });
});

describe('the dispose parts', () => {
  test('stopping the match goes through the fan-out, and the ball is freed with its geometry and material', async () => {
    const { args, order } = await compose();
    const parts = argsOf<DisposeArgs>(args, 'createDispose') as unknown as {
      projectile: { dispose: () => void };
      stopMatch: () => void;
    };
    const ball = argsOf<DriverArgs>(args, 'createMatchDriver').ball();
    const freed: string[] = [];

    ball.geometry.addEventListener('dispose', () => freed.push('geometry'));
    ball.material.addEventListener('dispose', () => freed.push('material'));
    parts.stopMatch();
    parts.projectile.dispose();

    expect(order).toContain('ticks.stop');
    expect(freed.toSorted()).toEqual(['geometry', 'material']);
  });

  test('the Inspector and the uniform tracker of a debug session are released with the match, and the seam gets them', async () => {
    const {
      args,
      composed,
      debugInspector,
      debugSeamModule,
      debugTracker,
      order
    } = await compose({ debug: true });
    const parts = argsOf<DisposeArgs>(args, 'createDispose');
    const seam = argsOf<{ inspector: unknown; uniformTracker: unknown }>(
      args,
      'createDebugSeam'
    );

    expect(parts.inspector).toBe(debugInspector);
    expect(parts.uniformTracker).toBe(debugTracker);
    expect(seam.inspector).toBe(debugInspector);
    expect(seam.uniformTracker).toBe(debugTracker);
    expect(composed.match).toBe('seam-match');
    expect(composed.net).toBe('seam-net');
    expect(composed.resources).toBe('seam-resources');
    expect(argsOf<RigArgs>(args, 'createMatchRig').parseDevCamera).toBe(
      debugSeamModule.parseDevCamera
    );
    expect(argsOf<DriverArgs>(args, 'createMatchDriver').parseDevPose).toBe(
      debugSeamModule.parseDevPose
    );
    expect(order.indexOf('populateInspector')).toBeLessThan(
      order.indexOf('applyViewport')
    );
  });

  test('a failed start of a debug session releases the tracker and the Inspector too', async () => {
    const setup = bed({ debug: true, startFails: true });
    const failures: string[] = [];

    for (const part of [setup.debugInspector, setup.debugTracker]) {
      Object.assign(part, {
        /** Records which part was released. */
        dispose: () => {
          failures.push(JSON.stringify(part));
        }
      });
    }
    await composeMatch(setup.context, setup.data, {
      ...setup.fakes,
      createFailBoot: matchModules.createFailBoot
    });

    expect(failures).toEqual(['{"tracker":true}', '{"inspector":true}']);
  });
});

describe('a failed start', () => {
  test('frees the sound before the effects (the effects are registered first), then the driver, the HUD and the world', async () => {
    const setup = bed({ startFails: true });

    await composeMatch(setup.context, setup.data, {
      ...setup.fakes,
      createFailBoot: matchModules.createFailBoot
    });

    const released = setup.order.filter((name) => name.startsWith('dispose '));

    expect(released).toEqual([
      'dispose sound',
      'dispose matchEffects',
      'dispose driver',
      'dispose hud',
      'dispose world'
    ]);
  });
});

describe('the debug seam and the dev switches', () => {
  /** The scene's source text. */
  const scene = () => Bun.file(new URL('./scene.ts', import.meta.url)).text();

  test('the debug seam is imported dynamically, only behind the debug build gate', async () => {
    const text = await scene();

    expect(text).not.toMatch(/^import (?!type)[^\n]*debug-seam/mu);
    expect(text).not.toMatch(/^import (?!type)[^\n]*gpu-timing/mu);
    expect(text).toMatch(
      /DEBUG_BUILD &&\s*\(context\.debug !== undefined \|\| debugPerformance\)\s*\? await import\('\.\/debug-seam\.ts'\)/u
    );
    expect(text).toMatch(
      /debugPerformance\s*\? \(await import\('\.\/gpu-timing\.ts'\)\)/u
    );
  });

  test('the scripted fire and the uniform tracker exist only in a debug build', async () => {
    const text = await scene();

    expect(text).toContain(
      'const script = DEBUG_BUILD && data.params.debug.script;'
    );
    expect(text).toMatch(/const uniformTracker = DEBUG_BUILD\s*\?/u);
  });

  test('the dev camera and the dev pose are applied only under the dev performance flag', async () => {
    const text = await scene();

    expect(text).toContain('import.meta.env.DEV && debugParams.performance');
    expect(text).toMatch(
      /if \(debugPerformance\) \{\s*const requested = debugParams\.camera;/u
    );
    expect(text).toMatch(
      /if \(debugPerformance\) \{\s*const requested = debugParams\.pose;/u
    );
  });
});
