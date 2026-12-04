// The match's debug seam (T-393): the members the browser tests call, over fakes, and the production exclusion: the
// seam, the GPU timing and the dev camera's and dev pose's parsers are reached only through the scene's dynamic import
// behind the debug build gate (INV-LEVERS-002, T-392). Deleting a delegation of the seam fails a test here.
// spec: docs/specs/game/scenes/match.md#the-debug-seam
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { DebugSeamDeps } from './debug-seam.ts';

import { createDebugSeam } from './debug-seam.ts';

/** The snapshot the fake loop holds. */
const SNAPSHOT = { entities: [{ id: 1 }], events: [], tick: 12 };

/** A seam over fakes that log into one list. */
const make = (timing = false) => {
  const calls: string[] = [];
  const clock = { seconds: 3 };
  const populated: Record<string, unknown>[] = [];
  /** The const handler of this fake or option. */
  const applyViewport = () => undefined;
  const deps = {
    applyViewport,
    cells: {
      clock,
      viewport: { deviceHeight: 2, deviceWidth: 3 },
      worldEmitters: {
        /** The stats of this fake. */ stats: () => 'emitter-stats'
      }
    },
    content: { fieldItems: { maxItems: 9 } },
    decals: { /** The stats of this fake. */ stats: () => 'decal-stats' },
    /** The draw handler of this fake or option. */
    draw: () => undefined,
    driver: {
      entities: new Map([[1, {}]]),
      /** The holder of handler of this fake or option. */
      holderOf: () => undefined,
      /** The place handler of this fake or option. */
      place: () => undefined,
      presentation: { maxRenderDpr: 1 },
      /** The parked views and kept stage meshes of this fake (T-552). */
      retained: () => ({ kept: 3, parked: 2 }),
      /** Logs the pose text. */
      setDevPose: (value: null | string) => {
        calls.push(`setDevPose ${String(value)}`);

        return value === 'bad' ? new Error('bad pose') : null;
      }
    },
    effects: { /** The stats of this fake. */ stats: () => 'effect-stats' },
    footprints: {},
    hud: {},
    inspector: {
      /** Keeps what the Inspector was given. */
      populate: (panels: Record<string, unknown>) => {
        populated.push(panels);
      }
    },
    lagMs: 20,
    lightning: {
      /** The describe handler of this fake or option. */
      describe: () => 'lightning-state',
      /** Logs the strike. */
      strikeAt: (...strike: unknown[]) => {
        calls.push(`strikeAt ${JSON.stringify(strike)}`);
      }
    },
    mapEnvironment: { sun: 'sun' },
    matchNet: {
      /** The has opponent handler of this fake or option. */
      hasOpponent: () => false,
      /** The link handler of this fake or option. */
      link: () => undefined,
      /** The local client handler of this fake or option. */
      localClient: () => 2,
      /** The session handler of this fake or option. */
      session: () => ({
        /** The frame bytes handler of this fake or option. */
        frameBytes: () => 64,
        /** The hashes handler of this fake or option. */
        hashes: (from: number) => [from],
        /** The stats handler of this fake or option. */
        stats: () => ({ stats: true })
      }),
      /** The state handler of this fake or option. */
      state: () => ({ net: 'playing' })
    },
    matchRig: {
      /** The dev camera frozen handler of this fake or option. */
      devCameraFrozen: () => false,
      /** Logs the camera text. */
      setDevCamera: (value: null | string) => {
        calls.push(`setDevCamera ${String(value)}`);

        return value === 'bad' ? new Error('bad camera') : null;
      },
      /** Logs the focus. */
      setFocus: (id: null | number) => {
        calls.push(`focus ${String(id)}`);
      }
    },
    matchWorld: {
      camera: {},
      environment: { background: 'bg', objects: [], tuning: {} },
      foliage: undefined,
      inputs: {},
      interiors: { group: {} },
      lighting: {
        /** The describe handler of this fake or option. */
        describe: () => ({ registered: 4 }),
        objects: []
      },
      pipeline: {
        /** The owned resources of this fake. */ ownedResources: () => 'owned'
      },
      projectedShadows: {
        /** The active count handler of this fake or option. */
        activeCount: () => 2,
        /** The stats handler of this fake or option. */
        stats: () => 'shadow-stats'
      },
      scene: { children: [1, 2, 3] },
      sceneObjects: { group: {} },
      stack: { fog: 'fog' },
      statics: { group: {} },
      switches: { devFogStart: undefined },
      terrain: { mesh: {} }
    },
    preset: {},
    renderer: {
      backend: {},
      info: {
        memory: { geometries: 5 },
        render: { calls: 0, drawCalls: 11, triangles: 0 }
      }
    },
    simLoop: {
      /** The driver handler of this fake or option. */
      driver: () => undefined,
      /** The latest handler of this fake or option. */
      latest: () => SNAPSHOT,
      /** The session handler of this fake or option. */
      session: () => undefined
    },
    sound: { /** The stats of this fake. */ stats: () => 'sound-stats' },
    ticks: {
      /** Logs the advance and returns its result. */
      advance: (milliseconds: number) => {
        calls.push(`advance ${String(milliseconds)}`);

        return { failure: null, ticks: 4 };
      },
      /** The events handler of this fake or option. */
      events: () => ['event']
    },
    timing: timing
      ? {
          /** The frame number handler of this fake or option. */
          frameNumber: () => 8,
          /** The gpu source handler of this fake or option. */
          gpuSource: () => 'timestamp-query',
          /** The overlaps handler of this fake or option. */
          overlaps: () => 1,
          /** The sample count handler of this fake or option. */
          sampleCount: (from: number) => from + 1,
          /** The samples handler of this fake or option. */
          samples: () => [{ frame: 1, value: 2 }]
        }
      : undefined,
    transportPlan: { info: { transport: 'p2p' } },
    uniformTracker: {
      /** The counts of this fake. */ counts: () => ({ group: 1 })
    }
  } as unknown as DebugSeamDeps;

  return {
    applyViewport,
    calls,
    clock,
    populated,
    seam: createDebugSeam(deps)
  };
};

/** The seam's `match` object as a record of members. */
const members = (seam: ReturnType<typeof make>['seam']) =>
  seam.match as unknown as Record<string, (...args: unknown[]) => unknown>;

describe('the match seam', () => {
  test('advance steps the fixed loop through the fan-out and returns its result', () => {
    const { calls, seam } = make();

    expect(members(seam).advance?.(500)).toEqual({ failure: null, ticks: 4 });
    expect(calls).toEqual(['advance 500']);
  });

  test('a strike starts at the point at the water clock with the mission fields', () => {
    const { calls, seam } = make();

    members(seam).strike?.(10, 20, { rule: true });

    expect(calls).toEqual(['strikeAt [10,20,3,{"rule":true}]']);
  });

  test('the lightning member reports the lightning state', () => {
    expect(members(make().seam).lightning?.()).toBe('lightning-state');
  });

  test('the camera and the pose parameters go to the rig and the driver, and a refusal is its message', () => {
    const { calls, seam } = make();

    expect(members(seam).camera?.('1,2,3;4,5,6;55')).toBeNull();
    expect(members(seam).camera?.('bad')).toBe('bad camera');
    expect(members(seam).pose?.('p')).toBeNull();
    expect(members(seam).pose?.('bad')).toBe('bad pose');
    expect(calls).toEqual([
      'setDevCamera 1,2,3;4,5,6;55',
      'setDevCamera bad',
      'setDevPose p',
      'setDevPose bad'
    ]);
  });

  test('focus points the camera at the entity', () => {
    const { calls, seam } = make();

    members(seam).focus?.(7);

    expect(calls).toEqual(['focus 7']);
  });

  test('the snapshot is a detached copy of the latest one', () => {
    const copy = members(make().seam).snapshot?.() as typeof SNAPSHOT;

    expect(copy).toEqual(SNAPSHOT);
    expect(copy).not.toBe(SNAPSHOT);
  });

  test('without the GPU timing the performance members are empty', () => {
    const { seam } = make();

    expect(members(seam).performanceFrame?.()).toBe(0);
    expect(members(seam).performanceGpuCount?.(5)).toBe(0);
  });

  test('with the GPU timing the performance members read it', () => {
    const { seam } = make(true);

    expect(members(seam).performanceFrame?.()).toBe(8);
    expect(members(seam).performanceGpuCount?.(5)).toBe(6);
  });
});

describe('the net and resources seams', () => {
  test('the net seam reads the trail, the session and the status', () => {
    const { seam } = make();
    const net = seam.net as Record<string, (...args: unknown[]) => unknown>;

    expect(net.events?.()).toEqual(['event']);
    expect(net.hashes?.(3)).toEqual([3]);
    expect(net.stats?.()).toEqual({ stats: true });
    expect(net.status?.()).toBe('playing');
    expect(net.info?.()).toMatchObject({
      client: 2,
      opponent: false,
      transport: 'p2p'
    });
  });

  test('the resources seam reports the renderer memory and the pool sizes of every owner', () => {
    const resources = make().seam.resources() as Record<string, unknown>;

    expect(resources).toMatchObject({
      audio: 'sound-stats',
      calls: 11,
      decals: 'decal-stats',
      effects: 'effect-stats',
      entities: 1,
      entityViews: { kept: 3, parked: 2 },
      features: 'owned',
      geometries: 5,
      registered: 4,
      sceneChildren: 3,
      shadows: 'shadow-stats',
      shadowSlots: 2,
      uniformGroups: { group: 1 },
      worldEmitters: 'emitter-stats'
    });
  });
});

describe('the Inspector panels', () => {
  test('are handed over once, over the live clock, viewport and the sim readout', () => {
    const { applyViewport, clock, populated, seam } = make();

    seam.populateInspector();

    expect(populated).toHaveLength(1);
    const panels = populated[0] as {
      applyViewport: unknown;
      clockSeconds: () => number;
      sim: () => { snapshotBytes: number; tick: number };
      viewport: () => unknown;
    };

    expect(panels.applyViewport).toBe(applyViewport);
    expect(panels.clockSeconds()).toBe(3);
    clock.seconds = 4;
    expect(panels.clockSeconds()).toBe(4);
    expect(panels.viewport()).toEqual({ deviceHeight: 2, deviceWidth: 3 });
    expect(panels.sim().tick).toBe(12);
    expect(panels.sim().snapshotBytes).toBe(64);
  });
});

describe('what a production build may not contain (T-392, T-393, INV-LEVERS-002)', () => {
  const root = join(import.meta.dir, '../..');

  /** Every source file under `src`, tests excluded. */
  const sources = (directory: string): string[] =>
    readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
      const path = join(directory, entry.name);

      return entry.isDirectory()
        ? sources(path)
        : /\.tsx?$/u.test(entry.name) && !entry.name.includes('.test.')
          ? [path]
          : [];
    });
  /** The files that mention `text`, relative to `src`. */
  const mentioning = (text: string) =>
    sources(root)
      .filter((path) => readFileSync(path, 'utf8').includes(text))
      .map((path) => path.slice(root.length + 1))
      .toSorted();

  test('only the debug seam names the dev camera and dev pose markers and the Torque conversions', () => {
    expect(mentioning('DEV_CAMERA_MARKER')).toEqual([
      'renderer/dev-camera.ts',
      'scenes/match/debug-seam.ts'
    ]);
    expect(mentioning('DEV_POSE_MARKER')).toEqual([
      'renderer/dev-pose.ts',
      'scenes/match/debug-seam.ts'
    ]);
    expect(mentioning('torqueMatrix')).toEqual([
      'renderer/dev-pose.ts',
      'scenes/match/debug-seam.ts'
    ]);
  });

  test('only the debug seam imports the dev camera and dev pose parsers; the rig and the driver take them as deps', () => {
    expect(mentioning('parseDevCamera')).toEqual([
      'renderer/dev-camera.ts',
      'scenes/match/camera-rig.ts',
      'scenes/match/debug-seam.ts',
      'scenes/match/scene.ts'
    ]);
    expect(mentioning('parseDevPose')).toEqual([
      'renderer/dev-pose.ts',
      'scenes/match/debug-seam.ts',
      'scenes/match/driver.ts',
      'scenes/match/scene.ts'
    ]);
    const rig = readFileSync(join(root, 'scenes/match/camera-rig.ts'), 'utf8');
    const driver = readFileSync(join(root, 'scenes/match/driver.ts'), 'utf8');

    expect(rig).not.toMatch(/import[^;]*parseDevCamera/u);
    expect(driver).not.toMatch(/import\s[^;]*\bparseDevPose\b/u);
    expect(rig).toContain('deps.parseDevCamera?.(value)');
    expect(driver).toContain('deps.parseDevPose?.(value)');
  });

  test('the scene hands the parsers over from the seam module only, which is loaded only behind the debug gate', () => {
    const scene = readFileSync(join(root, 'scenes/match/scene.ts'), 'utf8');

    expect(scene).toContain('parseDevCamera: seamModule?.parseDevCamera');
    expect(scene).toContain('parseDevPose: seamModule?.parseDevPose');
    expect(scene).toMatch(
      /DEBUG_BUILD &&\s*\(context\.debug !== undefined \|\| debugPerformance\)\s*\? await import\('\.\/debug-seam\.ts'\)/u
    );
  });
});
