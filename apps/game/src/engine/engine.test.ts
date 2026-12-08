import type { WebGPURenderer } from 'three/webgpu';

import { describe, expect, test } from 'bun:test';

import type { GameBus } from '../shell/game-bus.ts';
import type { AnySceneDefinition, Scene } from './scenes/scene-definition.ts';

import { RendererUnavailableError } from './backends/renderer-error.ts';
import {
  createEngine,
  type EngineContext,
  type EngineKtx,
  type EngineOptions,
  type EnginePage
} from './engine.ts';
import { FRAME_DELTA_S } from './loop.ts';
import { VersionMismatchError } from './versions/versions.ts';

const VERSIONS = { assets: '2026-11-18-9.0.0', client: '2026-11-18-9.0.1' };

/** Everything a test engine is built from, with one shared log of what happened, in order. */
const harness = () => {
  const log: string[] = [];
  let scheduled: ((timeMs: number) => void) | null = null;
  const hideListeners = new Set<() => void>();
  const busListeners = new Set<() => void>();
  const bus = {
    /** Records what the engine puts on the shell bus. */
    dispatch: (action: { readonly type: string }) => {
      log.push(`bus ${JSON.stringify(action)}`);
    },
    /** The viewport the engine's viewport module reads: nothing measured yet. */
    getState: () => ({
      viewport: {
        cssHeight: 0,
        cssWidth: 0,
        deviceHeight: 0,
        deviceWidth: 0,
        dpr: 1
      }
    }),
    /** Keeps the engine's viewport subscription, so a test sees it removed. */
    subscribe: (listener: () => void) => {
      busListeners.add(listener);

      return () => {
        busListeners.delete(listener);
      };
    }
  } as unknown as GameBus;
  const page: EnginePage = {
    hash: '#r=room&s=secret',
    /** The page's current link. */
    link: () => 'https://botzin.test/?match#r=room&s=secret',
    /** Records the listener; `hide()` below fires it. */
    onHide: (listener) => {
      hideListeners.add(listener);

      return () => {
        hideListeners.delete(listener);
        log.push('page hide unsubscribed');
      };
    },
    /** Records a reload. */
    replace: (url) => {
      log.push(`page replace ${url}`);
    },
    search: '?match&debug',
    /** Records a shared room. */
    shareRoom: ({ roomId }) => {
      log.push(`page share ${roomId}`);
    },
    /** Records a scene URL write. */
    writeScene: (name, query, history) => {
      log.push(`page write ${name} ${JSON.stringify(query)} ${history}`);
    }
  };
  const renderer = {
    /** The WebGPU backend, as three.js marks it. */
    backend: { isWebGPUBackend: true },
    /** Records the release of the GPU device. */
    dispose: () => {
      log.push('renderer dispose');
    },
    /** Records the loop being scheduled or unscheduled, and keeps the callback for `tick` below. */
    setAnimationLoop: (callback: ((timeMs: number) => void) | null) => {
      scheduled = callback;
      log.push(callback === null ? 'loop unscheduled' : 'loop scheduled');

      return Promise.resolve();
    }
  } as unknown as WebGPURenderer;
  /** The fake audio: it logs its disposal and never closes anything real. */
  const audio = {
    /** No gesture in a test. */
    context: () => undefined,
    /** Records the context's release. */
    dispose: () => {
      log.push('audio dispose');
    },
    /** Nothing to wait for. */
    onContext: () => () => undefined
  };
  const ktx = {
    /** Records the loader's release. */
    dispose: () => {
      log.push('ktx dispose');
    }
  } as unknown as EngineKtx;

  /** A scene definition that logs each hook; `resolveTo` replaces what `resolve` returns. */
  const definition = (
    name: string,
    resolveTo?: (context: EngineContext) => unknown
  ): AnySceneDefinition<EngineContext> => ({
    /** Logs and returns a scene that logs. */
    create: (context) => {
      log.push(`${name} create`);

      const scene: Scene = {
        /** Logs the activation. */
        activate: () => {
          log.push(`${name} activate`);
        },
        /** Logs the release. */
        dispose: () => {
          log.push(`${name} dispose`);
        },
        /** Logs the frame's delta, read from the loop's cells. */
        frame: (info) => {
          log.push(`${name} frame ${String(info.time[FRAME_DELTA_S])}`);
        }
      };

      contexts.push(context);

      expect(context.renderer).toBe(renderer);
      expect(context.ktx).toBe(ktx);
      expect(context.audio).toBe(audio);
      expect(context.page).toBe(page);

      return Promise.resolve(scene);
    },
    /** Logs and plans nothing. */
    planAssets: () => {
      log.push(`${name} planAssets`);

      return { blocking: [], prefetch: [] };
    },
    /** Logs and returns the input, or what `resolveTo` gives. */
    resolve: (context, input) => {
      log.push(`${name} resolve ${JSON.stringify(input)}`);

      return Promise.resolve(
        resolveTo === undefined ? input : resolveTo(context)
      );
    },
    /** The scene's URL-safe params. */
    urlQuery: () => ({ from: name })
  });

  const scenes = new Map<string, AnySceneDefinition<EngineContext>>();
  const contexts: EngineContext[] = [];
  const options: EngineOptions = {
    bus,
    clientBase: 'https://cdn.test/client/',
    /** The fake audio. */
    createAudio: () => audio,
    /** The fake loader. */
    createKtx: () => ktx,
    /** The fake renderer. */
    createRenderer: (_canvas, trackTimestamp) => {
      log.push(`renderer create timestamps=${String(trackTimestamp)}`);

      return Promise.resolve(renderer);
    },
    /** The registered fakes; an unknown name is an error value. */
    loadDefinition: (name) =>
      Promise.resolve(scenes.get(name) ?? new Error(`no scene ${name}`)),
    page,
    versions: VERSIONS
  };

  return {
    busListeners,
    canvas: {} as HTMLCanvasElement,
    contexts,
    definition,
    /** Fires `pagehide`. */
    hide: () => {
      for (const listener of hideListeners) {
        listener();
      }
    },
    log,
    options,
    scenes,
    /** Runs one animation frame at `timeMs`, as the renderer's loop would. */
    tick: (timeMs: number) => {
      scheduled?.(timeMs);
    }
  };
};

// spec: docs/specs/game/engine/engine-and-scene.md#the-engine
describe('createEngine without WebGPU', () => {
  test('sets the bus to unsupported and returns a handle of the same shape that loads nothing', async () => {
    const { canvas, log, options } = harness();
    const engine = await createEngine(canvas, {
      ...options,
      /** No adapter. */
      createRenderer: () =>
        Promise.resolve(new RendererUnavailableError('no WebGPU adapter'))
    });

    expect(log).toEqual([
      'bus {"message":"no WebGPU adapter","status":"unsupported","type":"renderer/failed"}'
    ]);
    expect(engine.backend).toBeNull();
    expect(await engine.loadScene('match', {})).toEqual({ kind: 'aborted' });
    engine.dispose();
    engine.dispose();
    // Nothing was created, so nothing is scheduled, listened to or released.
    expect(log).toHaveLength(1);
  });

  test('another renderer failure is an error status, not unsupported', async () => {
    const { canvas, log, options } = harness();

    await createEngine(canvas, {
      ...options,
      /** The device was lost while starting. */
      createRenderer: () => Promise.resolve(new Error('device lost'))
    });
    expect(log).toEqual([
      'bus {"message":"device lost","status":"error","type":"renderer/failed"}'
    ]);
  });
});

// spec: docs/specs/game/engine/engine-and-scene.md#the-engine
describe('createEngine', () => {
  // spec: docs/specs/game/engine/shader-warm-up.md#rules
  test('the parsed switch reaches the scene warm-up and ready frames are logged', async () => {
    const { canvas, definition, options, scenes, tick } = harness();
    const original = definition('match');
    let warmed = 0;
    const lines: unknown[][] = [];
    const old = console.info;
    /** Capture the dev measurements. */
    console.info = (...args: unknown[]) => {
      lines.push(args);
    };
    scenes.set('match', {
      ...original,
      /** Add a warm-up to the fake scene. */
      create: async (context, data) => {
        const scene = await original.create(context, data);
        if (scene instanceof Error) return scene;
        context.events.on('scene:ready', () => {
          tick(0);
        });
        return {
          ...scene,
          /** Counts calls to the scene warm-up. */
          warmUp: (signal) => {
            expect(signal).toBe(context.signal);
            warmed += 1;
            return Promise.resolve();
          }
        };
      }
    });
    try {
      const engine = await createEngine(canvas, options);
      await engine.loadScene('match', {
        skipWarmUp: true,
        warmUpMetrics: true
      });
      expect(warmed).toBe(0);
      for (let i = 1; i < 60; i += 1) tick(i * 16);
      await Promise.resolve();
      expect(lines.some((line) => line[0] === 'first 60 frame cpuMs')).toBe(
        false
      );
      tick(60 * 16);
      await Promise.resolve();
      expect(lines.some((line) => line[0] === 'first 60 frame cpuMs')).toBe(
        true
      );
      await engine.loadScene('match', {});
      expect(warmed).toBe(1);
      engine.dispose();
    } finally {
      console.info = old;
    }
  });
  // spec: docs/specs/game/engine/shader-warm-up.md#rules
  describe('the warm-up step', () => {
    /** Registers `match` with a warm-up that stays pending until `release` runs; logs its start and end. */
    const pending = (h: ReturnType<typeof harness>) => {
      const original = h.definition('match');
      /** Replaced by the real release below. */
      let release: () => void = () => undefined;
      let calls = 0;

      h.scenes.set('match', {
        ...original,
        /** Adds the deferred warm-up to the fake scene. */
        create: async (context, data) => {
          const scene = await original.create(context, data);

          if (scene instanceof Error) return scene;

          return {
            ...scene,
            /** Pending until released. */
            warmUp: (signal) => {
              expect(signal).toBe(context.signal);
              calls += 1;
              h.log.push('match warmUp start');

              return new Promise<void>((resolve) => {
                /** Records the release. */
                release = () => {
                  h.log.push('match warmUp end');
                  resolve();
                };
              });
            }
          };
        }
      });

      return {
        /** How often the warm-up was called. */
        calls: () => calls,
        /** Ends the pending warm-up. */
        release: () => {
          release();
        }
      };
    };
    /** Runs the pending warm-up scenario and returns the log and what was printed. */
    const run = async (input: unknown) => {
      const h = harness();
      const warm = pending(h);
      const lines: unknown[][] = [];
      const old = console.info;

      /** Captures dev measurements. */
      console.info = (...args: unknown[]) => {
        lines.push(args);
      };

      try {
        const engine = await createEngine(h.canvas, h.options);
        const loading = engine.loadScene('match', input);

        for (let i = 0; i < 20; i += 1) await Promise.resolve();
        expect(h.log).toContain('match warmUp start');
        expect(h.log).not.toContain('match activate');
        warm.release();
        await loading;
        engine.dispose();

        const start = h.log.indexOf('match warmUp start');
        const end = h.log.indexOf('match warmUp end');
        const activate = h.log.indexOf('match activate');

        expect(warm.calls()).toBe(1);
        expect(start).toBeGreaterThan(h.log.indexOf('match create'));
        expect(end).toBeGreaterThan(start);
        expect(activate).toBeGreaterThan(end);

        return lines;
      } finally {
        console.info = old;
      }
    };

    test('activate waits for the scene warm-up in a development build', async () => {
      await run({});
    });

    test('a production build still awaits the warm-up once, ignores the switch and logs nothing', async () => {
      const mode = import.meta.env.MODE;

      import.meta.env.MODE = 'production';

      try {
        expect(await run({ skipWarmUp: true, warmUpMetrics: true })).toEqual(
          []
        );
      } finally {
        import.meta.env.MODE = mode;
      }
    });

    test('a development page without ?warmupmetrics logs nothing and measures no frames', async () => {
      const h = harness();
      const original = h.definition('match');
      const lines: unknown[][] = [];
      const old = console.info;

      h.scenes.set('match', {
        ...original,
        /** Seeds the loop once the scene is ready. */
        create: async (context, data) => {
          const scene = await original.create(context, data);

          if (scene instanceof Error) return scene;
          context.events.on('scene:ready', () => {
            h.tick(0);
          });

          return scene;
        }
      });
      /** Captures dev measurements. */
      console.info = (...args: unknown[]) => {
        lines.push(args);
      };

      try {
        const engine = await createEngine(h.canvas, h.options);

        await engine.loadScene('match', {});
        for (let i = 1; i <= 70; i += 1) h.tick(i * 16);
        await Promise.resolve();
        expect(lines).toEqual([]);
        engine.dispose();
      } finally {
        console.info = old;
      }
    });

    test('a scene replaced before its 60th frame drops its frame measurement', async () => {
      const h = harness();
      const original = h.definition('match');
      const lines: unknown[][] = [];
      const old = console.info;

      h.scenes.set('match', {
        ...original,
        /** Seeds the loop once the scene is ready, as the first test does. */
        create: async (context, data) => {
          const scene = await original.create(context, data);

          if (scene instanceof Error) return scene;
          context.events.on('scene:ready', () => {
            h.tick(0);
          });

          return scene;
        }
      });
      /** Captures dev measurements. */
      console.info = (...args: unknown[]) => {
        lines.push(args);
      };

      try {
        const engine = await createEngine(h.canvas, h.options);
        /** Counts the 60-frame reports. */
        const reports = () =>
          lines.filter((line) => line[0] === 'first 60 frame cpuMs').length;

        await engine.loadScene('match', { warmUpMetrics: true });
        for (let i = 1; i <= 10; i += 1) h.tick(i * 16);
        await engine.loadScene('match', { warmUpMetrics: true });
        // A leaked first subscription would reach 60 samples after 50 more frames.
        for (let i = 1; i <= 59; i += 1) h.tick((100 + i) * 16);
        await Promise.resolve();
        expect(reports()).toBe(0);
        h.tick(160 * 16);
        await Promise.resolve();
        expect(reports()).toBe(1);
        engine.dispose();
      } finally {
        console.info = old;
      }
    });
  });
  test('creates the renderer once, starts the loop and loads a scene through its hooks in order', async () => {
    const { canvas, definition, log, options, scenes } = harness();

    scenes.set('match', definition('match'));

    const engine = await createEngine(canvas, {
      ...options,
      trackTimestamp: true
    });

    expect(engine.backend).toBe('webgpu');
    expect(log).toEqual(['renderer create timestamps=true', 'loop scheduled']);
    log.length = 0;

    const outcome = await engine.loadScene('match', { map: 'iceland' });

    expect(outcome).toEqual({ kind: 'ready' });
    // The manager fills the page's client and assets versions into input that has none; the sim stays unnamed.
    expect(log).toEqual([
      'bus {"status":"loading","type":"renderer/loading"}',
      `match resolve ${JSON.stringify({ map: 'iceland', versions: { ...VERSIONS, sim: null } })}`,
      'match planAssets',
      'match create',
      'match activate'
    ]);
  });

  test('the loop drives the active scene: its frame runs once per animation frame, and not before it is active', async () => {
    const { canvas, definition, log, options, scenes, tick } = harness();

    scenes.set('match', definition('match'));

    const engine = await createEngine(canvas, options);

    tick(1000);
    expect(log.filter((line) => line.includes('frame'))).toEqual([]);
    await engine.loadScene('match', {});
    tick(1016);
    tick(1032);
    expect(log.filter((line) => line.includes('frame'))).toEqual([
      'match frame 0.016',
      'match frame 0.016'
    ]);
    engine.dispose();
    tick(1048);
    expect(log.filter((line) => line.includes('frame'))).toHaveLength(2);
  });

  test('a scene receives the debug record the page passed, or none', async () => {
    const withDebug = harness();
    const debug = {
      /** Unused here. */
      expose: () => undefined,
      inspector: true
    };

    withDebug.scenes.set('match', withDebug.definition('match'));
    await (
      await createEngine(withDebug.canvas, { ...withDebug.options, debug })
    ).loadScene('match', {});
    expect(withDebug.contexts[0]?.debug).toBe(debug);

    const without = harness();

    without.scenes.set('match', without.definition('match'));
    await (
      await createEngine(without.canvas, without.options)
    ).loadScene('match', {});
    expect(without.contexts[0]?.debug).toBeUndefined();
  });

  test('a scene fetches text through the engine, under the signal it passes; a failed response rejects', async () => {
    const { canvas, contexts, definition, options, scenes } = harness();
    const requests: { signal: AbortSignal | null | undefined; url: string }[] =
      [];
    const realFetch = globalThis.fetch;

    globalThis.fetch = ((url: string, init?: RequestInit) => {
      requests.push({ signal: init?.signal, url });

      return Promise.resolve(
        url.endsWith('missing')
          ? new Response('', { status: 404 })
          : new Response('the scenario text')
      );
    }) as typeof fetch;

    try {
      scenes.set('match', definition('match'));
      await (await createEngine(canvas, options)).loadScene('match', {});

      const context = contexts[0];
      const controller = new AbortController();

      expect(context).toBeDefined();
      expect(await context?.fetchText('/scenarios/x', controller.signal)).toBe(
        'the scenario text'
      );
      expect(requests).toEqual([
        { signal: controller.signal, url: '/scenarios/x' }
      ]);
      expect(requests[0]?.signal).toBe(controller.signal);

      const missing = await context
        ?.fetchText('/scenarios/missing', controller.signal)
        .catch((error: unknown) => error);

      expect(missing).toBeInstanceOf(Error);
      expect((missing as Error).message).toBe('HTTP 404');
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test('timestamps are off unless asked for', async () => {
    const { canvas, log, options } = harness();

    await createEngine(canvas, options);
    expect(log[0]).toBe('renderer create timestamps=false');
  });

  test('the first scene of a page load leaves the URL alone; a later one asks the page to write it', async () => {
    const { canvas, definition, log, options, scenes } = harness();

    scenes.set('match', definition('match'));
    scenes.set('menu', definition('menu'));

    const engine = await createEngine(canvas, options);

    await engine.loadScene('match', {});
    expect(log.filter((line) => line.startsWith('page'))).toEqual([]);
    await engine.loadScene('menu', {}, 'push');
    await engine.loadScene('match', {});
    expect(log.filter((line) => line.startsWith('page'))).toEqual([
      'page write menu {"from":"menu"} push',
      'page write match {"from":"match"} replace'
    ]);
  });

  test('a scene that fails is an error on the bus with its message, and the outcome says so', async () => {
    const { canvas, definition, log, options, scenes } = harness();

    scenes.set(
      'match',
      definition('match', () => new Error('match input: map must be a stem'))
    );

    const engine = await createEngine(canvas, options);
    const outcome = await engine.loadScene('match', {});

    expect(outcome.kind).toBe('failed');
    expect(log.at(-1)).toBe(
      'bus {"message":"match input: map must be a stem","status":"error","type":"renderer/failed"}'
    );
  });

  test('a version mismatch asks the page to reload into the required client, keeping the query and the fragment', async () => {
    const { canvas, definition, log, options, scenes } = harness();
    const required = { ...VERSIONS, client: '2026-11-17-22.4.9', sim: 'dev' };

    scenes.set(
      'match',
      definition(
        'match',
        (context) => new VersionMismatchError(required, context.versions)
      )
    );

    const engine = await createEngine(canvas, options);
    const outcome = await engine.loadScene('match', {});

    expect(outcome).toEqual({ kind: 'reloading' });
    expect(log.filter((line) => line.startsWith('page'))).toEqual([
      'page replace https://cdn.test/client/2026-11-17-22.4.9/?match&debug#r=room&s=secret'
    ]);
  });

  test('dispose releases the scene, then the audio context, the loop, the KTX2 loader and the renderer, once', async () => {
    const { busListeners, canvas, contexts, definition, log, options, scenes } =
      harness();

    scenes.set('match', definition('match'));

    const engine = await createEngine(canvas, options);

    await engine.loadScene('match', {});
    expect(busListeners.size).toBe(1);
    expect(contexts[0]?.viewport.current().dpr).toBe(1);
    log.length = 0;
    engine.dispose();
    expect(log).toEqual([
      'page hide unsubscribed',
      'match dispose',
      'audio dispose',
      'loop unscheduled',
      'ktx dispose',
      'renderer dispose'
    ]);
    // The engine's viewport follows the bus for the page's life and lets go with the engine.
    expect(busListeners.size).toBe(0);
    engine.dispose();
    expect(log).toHaveLength(6);
    expect(await engine.loadScene('match', {})).toEqual({ kind: 'aborted' });
    expect(log).toHaveLength(6);
  });

  test('a page that is hidden disposes the engine', async () => {
    const { canvas, definition, hide, log, options, scenes } = harness();

    scenes.set('match', definition('match'));

    const engine = await createEngine(canvas, options);

    await engine.loadScene('match', {});
    log.length = 0;
    hide();
    expect(log).toContain('match dispose');
    expect(log.at(-1)).toBe('renderer dispose');
    engine.dispose();
    expect(log.filter((line) => line === 'renderer dispose')).toHaveLength(1);
  });

  // spec: docs/specs/game/engine/engine-and-scene.md#disposal
  test('every scene gets the one GPU content cache; engine disposal frees it after the scene and before the audio context and the loop', async () => {
    const { canvas, contexts, definition, log, options, scenes } = harness();

    scenes.set('match', definition('match'));

    const engine = await createEngine(canvas, options);

    await engine.loadScene('match', {});
    await engine.loadScene('match', {});

    const gpu = contexts[0]?.gpu;

    expect(gpu).toBeDefined();
    expect(contexts[1]?.gpu).toBe(gpu);

    gpu?.acquire(1, () => ({
      bytes: 10,
      /** Logs the entry's release. */
      dispose: () => {
        log.push('gpu entry dispose');
      },
      value: 'a'
    }));
    gpu?.release(1);
    log.length = 0;
    engine.dispose();

    expect(log).toEqual([
      'page hide unsubscribed',
      'match dispose',
      'gpu entry dispose',
      'audio dispose',
      'loop unscheduled',
      'ktx dispose',
      'renderer dispose'
    ]);
    expect(gpu?.entries()).toBe(0);
  });

  test('the cache budget is an engine option', async () => {
    const { canvas, contexts, definition, options, scenes } = harness();

    scenes.set('match', definition('match'));

    const engine = await createEngine(canvas, {
      ...options,
      gpuBudgetBytes: 15
    });

    await engine.loadScene('match', {});

    const gpu = contexts[0]?.gpu;
    const freed: string[] = [];
    /** A 10-byte builder. */
    const entry = (name: string) => () => ({
      bytes: 10,
      /** Records the release. */
      dispose: () => {
        freed.push(name);
      },
      value: name
    });

    gpu?.acquire(1, entry('a'));
    gpu?.release(1);
    gpu?.acquire(2, entry('b'));

    expect(freed).toEqual(['a']);
    engine.dispose();
  });

  test('a debug page gets the cache counters and the flush as the gpu seam', async () => {
    const { canvas, contexts, definition, options, scenes } = harness();
    const seams: Record<string, unknown> = {};

    scenes.set('match', definition('match'));

    const engine = await createEngine(canvas, {
      ...options,
      debug: {
        /** Keeps the seam. */
        expose: (name, seam) => {
          seams[name] = seam;
        },
        inspector: false
      }
    });

    await engine.loadScene('match', {});

    const seam = seams.gpu as {
      builds: () => number;
      entries: () => number;
      flush: () => void;
    };

    contexts[0]?.gpu.acquire(1, () => ({
      bytes: 1,
      /** Nothing to free. */
      dispose: () => undefined,
      value: 'a'
    }));
    contexts[0]?.gpu.release(1);
    expect(seam.builds()).toBe(1);
    expect(seam.entries()).toBe(1);
    seam.flush();
    expect(seam.entries()).toBe(0);
    engine.dispose();
  });
});
