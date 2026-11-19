// The match scene's composition (T-393): `composeMatch` over fake modules, so the order and the arguments of the scene's
// wiring are checked without a renderer. Each test names the line of the scene it pins; deleting or reordering that line
// fails it. These replace the source-text tests of the deleted one-file body.
// spec: docs/specs/game/scenes/match.md#the-scene
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { EngineContext } from '../../engine/engine.ts';
import type { SceneContext } from '../../engine/scenes/scene-definition.ts';
import type { MatchData } from './resolve.ts';

import { createDisposer } from '../../engine/disposer.ts';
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

type Options = {
  readonly blimpDelay?: number;
  readonly host?: boolean;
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
  const sceneGroup = { /** The add of this fake. */ add: () => undefined };
  const world = {
    ...releasable('world'),
    botModel: {
      /** The create handler of this fake or option. */
      create: () => 'bot',
      hasIdle: false,
      /** The mesh count handler of this fake or option. */
      meshCount: () => 0
    },
    camera: { camera: true },
    environment: { tuning: { waters: [] } },
    lighting: { lighting: true },
    pipeline: {
      overlays: { layers: [] },
      /** The set additive active handler of this fake or option. */
      setAdditiveActive: () => undefined,
      /** The set exact additive handler of this fake or option. */
      setExactAdditive: () => undefined
    },
    /** Records the leak plant. */
    plantLeak: () => {
      order.push('plantLeak');
    },
    projectedShadows: { shadows: true },
    replicas: { any: false },
    scene: sceneGroup,
    sceneObjects: {
      /** The blimp position handler of this fake or option. */
      blimpPosition: () => 'blimp-position',
      engineSoundDelayMs: options.blimpDelay,
      wasm: 'wasm'
    },
    statics: { statics: true }
  };
  const hud = {
    ...releasable('hud'),
    labels: 'labels',
    /** The load aid handler of this fake or option. */
    loadAid: () => Promise.resolve(),
    plates: 'plates',
    /** The receive handler of this fake or option. */
    receive: () => undefined,
    /** Records the wiring. */
    wire: (wired: unknown) => {
      note('hud.wire', wired);
    }
  };
  const simLoop = {
    ...releasable('simLoop'),
    /** The fail handler of this fake or option. */
    fail: () => undefined,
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
    presentation: { maxRenderDpr: 1.5 },
    /** The set dev pose handler of this fake or option. */
    setDevPose: () => null
  };
  const rig = {
    ...releasable('rig'),
    routeLook: 'look',
    /** The set dev camera handler of this fake or option. */
    setDevCamera: () => null
  };
  const matchNet = {
    ...releasable('matchNet'),
    /** The connect handler of this fake or option. */
    connect: (connect: (handlers: unknown) => unknown) => {
      order.push('matchNet.connect');
      connect({ handlers: true });
    },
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
    group: {},
    /** The warm handler of this fake or option. */
    warm: () => undefined
  };
  const matchEffects = {
    ...releasable('matchEffects'),
    /** Records the emitters handed over. */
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
    /** The clear handler of this fake or option. */
    clear: () => undefined,
    /** The on tick handler of this fake or option. */
    onTick: () => undefined,
    /** The stop handler of this fake or option. */
    stop: () => undefined
  };
  /** The const handler of this fake or option. */
  const frame = () => undefined;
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
    createActivation: fake('createActivation', activation),
    createControls: fake('createControls', {
      /** The attach of this fake. */ attach: () => () => undefined
    }),
    createDecals: fake('createDecals', {
      /** The add handler of this fake or option. */
      add: () => undefined,
      group: {},
      /** The stats handler of this fake or option. */
      stats: () => ({})
    }),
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
    loadWorldEmitters: () => Promise.resolve(new Error('no emitters')),
    /** The warm up match handler of this fake or option. */
    warmUpMatch: (...warmed: unknown[]) => {
      note('warmUpMatch', warmed);

      return Promise.resolve();
    }
  } as unknown as MatchModules;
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
  const context = {
    audio: 'audio',
    bus: {
      /** The dispatch handler of this fake or option. */
      dispatch: () => undefined,
      /** The get state handler of this fake or option. */
      getState: () => ({
        viewport: { deviceHeight: 1, deviceWidth: 1, dpr: 1 }
      })
    },
    canvas: 'canvas',
    debug: undefined,
    disposer,
    gpu: 'gpu',
    ktx: 'ktx',
    page: {
      /** The share room handler of this fake or option. */
      shareRoom: (room: unknown) => {
        note('page.shareRoom', room);
      }
    },
    renderer,
    viewport
  } as unknown as SceneContext<EngineContext>;
  const params = {
    debug: {
      aim: false,
      camera: null,
      clock: 'real',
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
    setup: { setup: true },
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
    args,
    context,
    data,
    disposer,
    driver,
    effects,
    fakes,
    files,
    hud,
    mapEnvironment,
    matchEffects,
    matchNet,
    order,
    renderer,
    rig,
    sceneGroup,
    simLoop,
    sound,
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
    expect(first(args, 'createMatchWorld').ktx).toBe('ktx');
    expect(order.indexOf('createMatchDriver')).toBeGreaterThan(
      order.indexOf('createMatchWorld')
    );
  });

  test('the driver gets the shape loaders over the engine cache, the loader and the match lighting', async () => {
    const { args } = await compose();

    expect(first(args, 'createShapeLoaders')).toEqual({
      gpu: 'gpu',
      ktx: 'ktx',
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
    expect(effects.cannon).toBeDefined();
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
    expect(cannon.ktx).toBe('ktx');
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

  test('a hosted match shares its room and connects with the room secret and the params versions', async () => {
    const { args, order } = await compose({ host: true });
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
      boundingBox: (id: string) => unknown;
      local: boolean;
      terrainT: (from: number[], to: number[]) => number;
    };

    expect(wired.local).toBe(true);
    expect(wired.terrainT([0, 0, 0], [1, 1, 1])).toBe(1);
    expect(wired.boundingBox('missing')).toBeUndefined();
    expect(wired.boundingBox('b1')).toEqual([1, 2, 3]);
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

    expect(order.slice(-2)).toEqual(['simLoop.reset', 'plantLeak']);
  });
});

describe('the scope disposer', () => {
  test("holds the camera rig's release, so an aborted transition frees it", async () => {
    const { disposer, order } = await compose();

    expect(disposer.size()).toBe(1);
    disposer.dispose();
    expect(order).toContain('dispose rig');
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

    expect(text).not.toMatch(/^import [^\n]*debug-seam/mu);
    expect(text).not.toMatch(/^import [^\n]*gpu-timing/mu);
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
