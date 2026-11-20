// The match's HUD (`hud.ts`): the order it builds its parts and releases them (last created first), the order of the
// frame's overlay calls, the aid's upload once per tick, what the wiring publishes and when, the chat gestures at
// `activate` and their release, and the chat store as a capability (no shell import). The GPU-bound parts are fakes that
// record their calls.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Object3D, PerspectiveCamera } from 'three/webgpu';

import type { HudChat, HudParts, HudSession, HudWire } from './hud.ts';

import { createHud } from './hud.ts';
import { trajectoryAidParams } from './hud/trajectory-aid-params.ts';

const SOURCE = readFileSync(join(import.meta.dir, 'hud.ts'), 'utf8');

/** One recorded call: `name` or `name:detail`. */
type Events = string[];

/** The fakes' shared options. */
type Options = {
  aid?: boolean;
  fontError?: Error;
  radarError?: Error;
  windError?: Error;
};

/** The fake wiring's own `onTick`: the match feed must be handed this very function. */
const wiringTick = () => ({ crosshair: undefined, lagging: false });

/** Builds the parts that record into `events`. */
const partsOf = (events: Events, options: Options = {}) => {
  const layers = ['plate', 'wind', 'radar'].map((name) => ({
    /** Records the `hide` call. */
    hide: () => events.push(name + '.hide')
  }));
  const uploads: { ceiling: number; count: number }[] = [];
  const fed: unknown[] = [];
  const wirings: {
    camera: () => { direction: number[]; origin: number[]; range: number };
  }[] = [];
  /** The zooms handed to the radar, the wind arrow and the plates, as `name:zoom`. */
  const zooms: string[] = [];
  /** Records a `setZoom` call of `name`. */
  const zoomOf = (name: string) => (zoom: number) => {
    zooms.push(name + ':' + String(zoom));
  };
  const parts = {
    /** Records the `createHudWiring` call. */
    createHudWiring: (wiring: unknown) => {
      events.push('+wiring');
      wirings.push(wiring as never);

      return {
        /** Records the `dispose` call. */
        dispose: () => events.push('-wiring'),
        onTick: wiringTick,
        /** Records the `receive` call. */
        receive: (bytes: Uint8Array) =>
          events.push('receive:' + String(bytes.length)),
        wiring
      };
    },
    /** Records the `createMatchHudFeed` call. */
    createMatchHudFeed: (feed: { hudFeed: unknown }) => {
      events.push('+feed');

      return {
        /** Records the `tick` call. */
        tick: (_report: unknown, playerList: boolean) => {
          fed.push(feed.hudFeed);
          events.push('feed.tick:' + String(playerList));
        }
      };
    },
    /** Records the `createNameplates` call. */
    createNameplates: (
      font: unknown,
      occlusion: (from: number[], to: number[]) => boolean,
      visibleDistance: number
    ) => {
      events.push('+plates:' + String(visibleDistance));

      return {
        /** Records the `dispose` call. */
        dispose: () => events.push('-plates'),
        occlusion,
        /** Records the `render` call. */
        render: (_r: unknown, layer: unknown, w: number, h: number) =>
          events.push(
            'plates.render:' +
              String(layers.indexOf(layer as never)) +
              ':' +
              String(w) +
              'x' +
              String(h)
          ),
        /** Records the `setVisible` call. */
        setVisible: (v: boolean) => events.push('plates.visible:' + String(v)),
        setZoom: zoomOf('plates'),
        /** Records the `update` call. */
        update: (_c: unknown, w: number, h: number) =>
          events.push('plates.update:' + String(w) + 'x' + String(h)),
        /** Records the `warm` call. */
        warm: () => events.push('plates.warm')
      };
    },
    /** Records the `createRadar` call. */
    createRadar: () => {
      if (options.radarError !== undefined) return options.radarError;
      events.push('+radar');

      return {
        /** Records the `dispose` call. */
        dispose: () => events.push('-radar'),
        /** Records the `render` call. */
        render: (
          _r: unknown,
          layer: unknown,
          _m: unknown,
          entities: unknown[],
          control: unknown
        ) =>
          events.push(
            'radar.render:' +
              String(layers.indexOf(layer as never)) +
              ':' +
              String(entities.length) +
              ':' +
              String(control)
          ),
        setZoom: zoomOf('radar')
      };
    },
    /** Records the `createWindArrow` call. */
    createWindArrow: () => {
      if (options.windError !== undefined) return options.windError;
      events.push('+wind');

      return {
        /** Records the `dispose` call. */
        dispose: () => events.push('-wind'),
        /** Records the `last` call. */
        last: () => undefined,
        /** Records the `render` call. */
        render: (_r: unknown, layer: unknown, _m: unknown, wind: number[]) =>
          events.push(
            'wind.render:' +
              String(layers.indexOf(layer as never)) +
              ':' +
              wind.join(',')
          ),
        setZoom: zoomOf('wind')
      };
    },
    /** Records the `createWorldLabels` call. */
    createWorldLabels: () => {
      events.push('+labels');

      return {
        /** Records the `dispose` call. */
        dispose: () => events.push('-labels'),
        /** Records the `setPixelRatio` call. */
        setPixelRatio: (dpr: number) =>
          events.push('labels.dpr:' + String(dpr)),
        /** Records the `setVisible` call. */
        setVisible: (v: boolean) => events.push('labels.visible:' + String(v)),
        /** Records the `update` call. */
        update: (_c: unknown, h: number) =>
          events.push('labels.update:' + String(h))
      };
    },
    /** Records the `loadAid` call. */
    loadAid: () => {
      if (!options.aid) return undefined;
      events.push('+aid');

      return {
        /** Records the `dispose` call. */
        dispose: () => events.push('-aid'),
        mesh: new Object3D(),
        /** Records the `update` call. */
        update: (visible: boolean) =>
          events.push('aid.update:' + String(visible)),
        /** Records the `upload` call. */
        upload: (_p: unknown, count: number, ceiling: number) => {
          uploads.push({ ceiling, count });
          events.push('aid.upload');
        }
      };
    },
    /** Records the `loadGuiFont` call. */
    loadGuiFont: () => {
      if (options.fontError !== undefined) return options.fontError;
      events.push('+font');

      return {
        /** Records the `dispose` call. */
        dispose: () => events.push('-font')
      };
    }
  };

  return {
    fed,
    layers,
    parts: parts as never as HudParts,
    uploads,
    wirings,
    zooms
  };
};

/** The HUD over the fakes, with the viewport and renderer a frame reads. */
const build = async (options: Options = {}) => {
  const events: Events = [];
  const { fed, layers, parts, uploads, wirings, zooms } = partsOf(
    events,
    options
  );
  const added: Object3D[] = [];
  const gestures: ((gesture: number) => void)[] = [];
  const chat = {
    /** Records the `onGesture` call. */
    onGesture: (listener: (gesture: number) => void) => {
      gestures.push(listener);
      events.push('+gesture');

      return () => events.push('-gesture');
    }
  } as never as HudChat;
  const camera = new PerspectiveCamera();
  const viewport = {
    cssHeight: 480,
    cssWidth: 640,
    deviceHeight: 480,
    deviceWidth: 640,
    dpr: 2
  };
  const hud = await createHud(
    {
      camera,
      chat,
      field: { heights: new Uint16Array(1), origin: [0, 0], squareSize: 8 },
      layers: layers as never,
      renderer: {
        /** Records the `getDrawingBufferSize` call. */
        getDrawingBufferSize: (out: {
          set: (x: number, y: number) => void;
        }) => {
          out.set(320, 200);
        }
      } as never,
      scene: {
        /** Records the `add` call. */
        add: (object: Object3D) => added.push(object)
      },
      /** Records the `viewport` call. */
      viewport: () => viewport,
      visibleDistance: 640
    },
    parts
  );

  if (hud instanceof Error) throw hud;

  return {
    added,
    camera,
    chat,
    events,
    fed,
    gestures,
    hud,
    uploads,
    viewport,
    wirings,
    zooms
  };
};

/** What `wire` is given; the dispatched feed is the fake's. */
const wireOf = (
  events: Events,
  trajectoryMode: 0 | 1 | 2 = 0,
  session?: HudSession
): HudWire => ({
  /** Records the `boundingBox` call. */
  boundingBox: () => undefined,
  bus: {
    /** Records the `dispatch` call. */
    dispatch: () => events.push('dispatch'),
    /** The state the HUD's UI-scale seam reads: the default multiplier. */
    getState: () => ({ settings: { userScale: 1 } }),
    /** The seam's subscription: nothing changes. */
    subscribe: () => () => undefined
  } as never,
  controls: {
    /** Records the `gesture` call. */
    gesture: () => undefined,
    /** Records the `view` call. */
    view: () => ({ firstPerson: false, playerList: true, trajectoryMode })
  } as never,
  local: true,
  /** Records the `localClient` call. */
  localClient: () => null,
  /** Records the `sendReliable` call. */
  sendReliable: () => false,
  /** Records the `session` call. */
  session: () => session,
  /** Records the `sinceLastReceivedMs` call. */
  sinceLastReceivedMs: () => null,
  /** Records the `terrainT` call. */
  terrainT: () => -1
});

/** A report whose snapshot carries the room's trajectory ceiling. */
const report = (maxTrajectory = 20) =>
  ({ events: [], snapshot: { hud: { maxTrajectory } } }) as never;

/** Creates the HUD over `heights` (a 10-unit grid at the origin) and returns the plates' occlusion test it passed down. */
const occlusionOver = async (heights: Uint16Array) => {
  const events: Events = [];
  const { layers, parts } = partsOf(events);
  let occlusion: ((from: number[], to: number[]) => boolean) | undefined;
  const real = parts.createNameplates;
  const wrapped = ((font: never, test: never, distance: never) => {
    occlusion = test;

    return (real as never as (...a: unknown[]) => unknown)(
      font,
      test,
      distance
    );
  }) as never as HudParts['createNameplates'];
  const hud = await createHud(
    {
      camera: new PerspectiveCamera(),
      chat: {} as never,
      field: {
        heights,
        origin: [0, 0],
        squareSize: 10
      },
      layers: layers as never,
      renderer: {} as never,
      scene: {
        /** Records the `add` call. */
        add: () => undefined
      },
      /** Records the `viewport` call. */
      viewport: () => ({}) as never,
      visibleDistance: 500
    },
    { ...parts, createNameplates: wrapped }
  );

  expect(hud).not.toBeInstanceOf(Error);
  expect(occlusion).toBeDefined();

  return occlusion as (from: number[], to: number[]) => boolean;
};

describe('the build order and the release', () => {
  test('builds the labels, the font, the wind arrow, the radar and the plates, in that order', async () => {
    const { events } = await build();

    expect(events).toEqual([
      '+labels',
      '+font',
      '+wind',
      '+radar',
      '+plates:640'
    ]);
  });

  test('releases last created first, the aid and the wiring included', async () => {
    const { events, hud } = await build({ aid: true });

    await hud.loadAid();
    hud.wire(wireOf(events));
    events.length = 0;
    hud.activate();
    hud.dispose();

    expect(events).toEqual([
      '+gesture',
      '-gesture',
      '-wiring',
      '-aid',
      '-plates',
      '-radar',
      '-wind',
      '-font',
      '-labels'
    ]);
  });

  test('the aid is built after the plates and put in the scene; none leaves nothing to release', async () => {
    const withAid = await build({ aid: true });

    await withAid.hud.loadAid();
    expect(withAid.events.at(-1)).toBe('+aid');
    expect(withAid.added).toHaveLength(1);
    expect(withAid.hud.aid()).toBeDefined();

    const without = await build();

    await without.hud.loadAid();
    expect(without.added).toHaveLength(0);
    expect(without.hud.aid()).toBeUndefined();
  });

  test('a missing wind arrow or radar leaves the HUD without it and releases the rest', async () => {
    const { events, hud } = await build({
      radarError: new Error('no radar'),
      windError: new Error('no arrow')
    });

    expect(events).toEqual(['+labels', '+font', '+plates:640']);
    expect(hud.windArrow).toBeUndefined();
    events.length = 0;
    hud.dispose();
    expect(events).toEqual(['-plates', '-font', '-labels']);
  });

  test('a font that fails to load is the error, and what was built is released', async () => {
    const events: Events = [];
    const { layers, parts } = partsOf(events, {
      fontError: new Error('no font')
    });
    const result = await createHud(
      {
        camera: new PerspectiveCamera(),
        chat: {} as never,
        field: { heights: new Uint16Array(1), origin: [0, 0], squareSize: 8 },
        layers: layers as never,
        renderer: {} as never,
        scene: {
          /** Records the `add` call. */
          add: () => undefined
        },
        /** Records the `viewport` call. */
        viewport: () => ({}) as never,
        visibleDistance: 500
      },
      parts
    );

    expect(result).toBeInstanceOf(Error);
    expect(events).toEqual(['+labels', '-labels']);
  });

  test('a boot that fails after the HUD was built releases the plates and the labels too (never wired, never activated)', async () => {
    const { events, hud } = await build({ aid: true });

    await hud.loadAid();
    events.length = 0;
    hud.dispose();
    expect(events).toEqual([
      '-aid',
      '-plates',
      '-radar',
      '-wind',
      '-font',
      '-labels'
    ]);
  });

  test('dispose is idempotent', async () => {
    const { events, hud } = await build();

    hud.dispose();
    events.length = 0;
    hud.dispose();
    expect(events).toEqual([]);
  });
});

describe('the frame', () => {
  test('`update` places the labels, then the plates, at the viewport', async () => {
    const { events, hud } = await build();

    events.length = 0;
    hud.update();
    expect(events).toEqual(['labels.update:480', 'plates.update:640x480']);
  });

  test('`render` draws the plates at the drawing buffer, then the wind arrow, then the radar', async () => {
    const { events, hud } = await build();
    const snapshot = {
      camera: { follow: 7 },
      entities: [{}, {}],
      hud: { windDirection: [1, 0.25, 0.5], windSpeed: 4 }
    } as never;

    events.length = 0;
    hud.render(snapshot);
    expect(events).toEqual([
      'plates.render:0:320x200',
      'wind.render:1:4,1,2',
      'radar.render:2:2:7'
    ]);
  });

  test('no wind hides the arrow layer instead of drawing it', async () => {
    const { events, hud } = await build();

    events.length = 0;
    hud.render({
      camera: { follow: null },
      entities: [],
      hud: { windDirection: [1, 0, 0], windSpeed: 0 }
    } as never);
    expect(events).toEqual([
      'plates.render:0:320x200',
      'wind.hide',
      'radar.render:2:0:null'
    ]);
  });

  test('`warm` draws the plates, warms them, then the arrow and the radar with their warm inputs', async () => {
    const { events, hud } = await build();

    events.length = 0;
    hud.warm();
    expect(events).toEqual([
      'plates.render:0:320x200',
      'plates.warm',
      'wind.render:1:0,1,0',
      'radar.render:2:0:null'
    ]);
  });

  test('`renderPlates` renders the plates at the size it is given', async () => {
    const { events, hud } = await build();

    events.length = 0;
    hud.renderPlates(100, 50);
    expect(events).toEqual(['plates.render:0:100x50']);
  });

  test('the label toggle and the pixel ratio reach the labels, and the toggle the plates', async () => {
    const { events, hud } = await build();

    events.length = 0;
    hud.setLabelsVisible(false);
    hud.setPixelRatio(1.5);
    expect(events).toEqual([
      'labels.visible:false',
      'plates.visible:false',
      'labels.dpr:1.5'
    ]);
  });

  test('`clear` frees the labels and the plates', async () => {
    const { events, hud } = await build();

    events.length = 0;
    hud.clear();
    expect(events).toEqual(['-labels', '-plates']);
  });

  test('the aid follows the `T` mode: mode 1 hides it, the others show it', async () => {
    const hidden = await build({ aid: true });

    await hidden.hud.loadAid();
    hidden.hud.wire(wireOf(hidden.events, 1));
    hidden.events.length = 0;
    hidden.hud.updateAid();
    expect(hidden.events).toEqual(['aid.update:false']);

    const shown = await build({ aid: true });

    await shown.hud.loadAid();
    shown.hud.wire(wireOf(shown.events, 2));
    shown.events.length = 0;
    shown.hud.updateAid();
    expect(shown.events).toEqual(['aid.update:true']);
  });

  test("the plates' occlusion test reads the match's own height field", async () => {
    // One square of 10 units, every height 100: a segment under it is blocked, one over it is not.
    const occlusion = await occlusionOver(
      new Uint16Array([100, 100, 100, 100])
    );

    expect(occlusion([1, 1, 1], [9, 9, 1])).toBe(true);
    expect(occlusion([1, 1, 500], [9, 9, 500])).toBe(false);
  });

  test("the plates' occlusion ray runs from the camera to the plate: it skips the last metre at the plate's end only", async () => {
    // A 100 m spike at the grid's origin that falls to zero over one square: 85 m at x 1.5, 55 at 4.5, 45 at 5.5, 15 at 8.5.
    const heights = new Uint16Array(256 * 256);

    heights[0] = 3200;

    const occlusion = await occlusionOver(heights);

    // The march samples x 4.5 and 8.5 forward, and 5.5 and 1.5 back: only the way back meets the spike above 70 m.
    expect(occlusion([0.5, 0, 70], [9.5, 0, 70])).toBe(false);
    expect(occlusion([9.5, 0, 70], [0.5, 0, 70])).toBe(true);
  });
});

describe('the tick, the wiring and the feed', () => {
  test('before `wire` a tick and a frame publish nothing', async () => {
    const { events, hud } = await build({ aid: true });

    await hud.loadAid();
    events.length = 0;
    hud.onTick(report());
    hud.receive(new Uint8Array(3));
    hud.updateAid();
    expect(events).toEqual([]);
  });

  test('`wire` publishes nothing itself, and a tick publishes once to the feed with the player list', async () => {
    const { events, fed, hud } = await build();

    events.length = 0;
    hud.wire(wireOf(events));
    expect(events).toEqual(['+wiring', '+feed']);
    events.length = 0;
    hud.onTick(report());
    expect(events).toEqual(['feed.tick:true']);
    expect(fed).toHaveLength(1);
    expect(fed[0]).toBe(wiringTick);
  });

  test("the wiring's camera ray is the camera's in Torque axes with the map's visible distance", async () => {
    const { camera, events, hud, wirings } = await build();

    camera.position.set(1, 2, 3);
    camera.lookAt(1, 2, 2);
    camera.updateMatrixWorld(true);
    hud.wire(wireOf(events));
    const ray = wirings[0]?.camera();

    // Scene (x, y, z) is Torque (x, -z, y): the camera looks down scene -z, which is Torque +y.
    expect(ray?.origin).toEqual([1, -3, 2]);
    expect(ray?.range).toBe(640);
    expect(ray?.direction[0]).toBeCloseTo(0);
    expect(ray?.direction[1]).toBeCloseTo(1);
    expect(ray?.direction[2]).toBeCloseTo(0);
  });

  test('a reliable frame goes to the wiring', async () => {
    const { events, hud } = await build();

    hud.wire(wireOf(events));
    events.length = 0;
    hud.receive(new Uint8Array(5));
    expect(events).toEqual(['receive:5']);
  });

  test("the aid uploads the session's path once per tick with the room's ceiling, before the feed", async () => {
    const calls: string[] = [];
    const { events, hud, uploads } = await build({ aid: true });
    const session: HudSession = {
      /** Records the `trajectory` call. */
      trajectory: (out) => {
        calls.push('path');
        out[0] = 1;

        return 3;
      },
      /** Records the `trajectoryEnd` call. */
      trajectoryEnd: () => calls.push('end')
    };

    await hud.loadAid();
    hud.wire(wireOf(events, 0, session));
    events.length = 0;
    hud.onTick(report(12));
    hud.onTick(report(12));

    expect(calls).toEqual(['path', 'end', 'path', 'end']);
    expect(events).toEqual([
      'aid.upload',
      'feed.tick:true',
      'aid.upload',
      'feed.tick:true'
    ]);
    expect(uploads).toEqual([
      { ceiling: 12, count: 3 },
      { ceiling: 12, count: 3 }
    ]);
  });

  test("the ceiling override of the lever wins over the room's", async () => {
    const { events, hud, uploads } = await build({ aid: true });
    const saved = trajectoryAidParams.ceilingOverride;

    await hud.loadAid();
    hud.wire(
      wireOf(events, 0, {
        /** Records the `trajectory` call. */
        trajectory: () => 0,
        /** Records the `trajectoryEnd` call. */
        trajectoryEnd: () => undefined
      })
    );
    trajectoryAidParams.ceilingOverride = 5;
    try {
      hud.onTick(report(12));
    } finally {
      trajectoryAidParams.ceilingOverride = saved;
    }

    expect(uploads[0]?.ceiling).toBe(5);
  });

  test('without a session the aid uploads an empty path', async () => {
    const { events, hud, uploads } = await build({ aid: true });

    await hud.loadAid();
    hud.wire(wireOf(events));
    hud.onTick(report());
    expect(uploads[0]?.count).toBe(0);
  });

  test('without an aid a tick only feeds', async () => {
    const { events, hud } = await build();

    hud.wire(wireOf(events));
    events.length = 0;
    hud.onTick(report());
    expect(events).toEqual(['feed.tick:true']);
  });
});

describe('the chat gestures', () => {
  test('`activate` before `wire` attaches nothing', async () => {
    const { gestures, hud } = await build();

    hud.activate();
    expect(gestures).toHaveLength(0);
  });

  test('are not attached before `activate`, attached by it, and released by the disposer', async () => {
    const { events, gestures, hud } = await build();

    hud.wire(wireOf(events));
    expect(gestures).toHaveLength(0);
    hud.activate();
    expect(gestures).toHaveLength(1);
    events.length = 0;
    hud.dispose();
    expect(events[0]).toBe('-gesture');
  });

  test('the gestures call the controls the HUD was wired with', async () => {
    const { chat, events, hud } = await build();
    const played: number[] = [];
    const wire = wireOf(events);

    hud.wire({
      ...wire,
      controls: {
        ...wire.controls,
        /** Records the `gesture` call. */
        gesture: (n: number) => played.push(n)
      }
    });
    let listener: ((gesture: number) => void) | undefined;

    /** Records the `part` call. */
    (
      chat as never as { onGesture: (l: (g: number) => void) => void }
    ).onGesture = (l) => {
      listener = l;
    };
    hud.activate();
    listener?.(4);
    expect(played).toEqual([4]);
  });

  test("the chat store is a capability: the scene imports nothing of the shell's store (Q11)", () => {
    expect(SOURCE).not.toMatch(/chat-store/);
    expect(SOURCE).not.toMatch(/from '\.\.\/\.\.\/shell\/hud\//);
  });
});

describe('the UI scale (T-420, ADR 0035 Decision 5)', () => {
  /** A bus with the user's multiplier and its state listeners, as the seam reads them. */
  const scaleBus = () => {
    const listeners = new Set<() => void>();
    let state = { settings: { userScale: 1 } };

    return {
      /** Supplies the state. */
      getState: () => state,
      listeners,
      /** Replaces the multiplier and tells the listeners, as `hud/step-scale` does. */
      set: (userScale: number) => {
        state = { settings: { userScale } };

        for (const listener of listeners) listener();
      },
      /** Adds a listener; returns the remover. */
      subscribe: (listener: () => void) => {
        listeners.add(listener);

        return () => listeners.delete(listener);
      }
    };
  };

  test('the bus multiplier reaches the radar, the wind arrow and the plates on a change only, then follows the stage', async () => {
    const { events, hud, viewport, zooms } = await build();
    const bus = scaleBus();

    hud.wire({ ...wireOf(events), bus: bus as never });
    hud.update();
    expect(zooms).toEqual([]);
    bus.set(1.25);
    expect(zooms).toEqual([]);
    hud.update();
    expect(zooms).toEqual(['radar:1.25', 'wind:1.25', 'plates:1.25']);
    hud.update();
    hud.render({
      camera: { follow: null },
      entities: [],
      hud: { windDirection: [0, 1, 0], windSpeed: 0 }
    } as never);
    expect(zooms).toHaveLength(3);
    // A stage too small for the layer's lower bound: the zoom follows the DOM layer's clamp.
    viewport.cssWidth = 160;
    viewport.cssHeight = 120;
    hud.update();
    expect(zooms.slice(3)).toEqual(['radar:2.5', 'wind:2.5', 'plates:2.5']);
  });

  test('the subscription is released with the HUD', async () => {
    const { events, hud } = await build();
    const bus = scaleBus();

    hud.wire({ ...wireOf(events), bus: bus as never });
    expect(bus.listeners.size).toBe(1);
    hud.dispose();
    expect(bus.listeners.size).toBe(0);
  });
});
