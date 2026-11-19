// The match's shader warm-up (T-138, T-158, T-393): the order of its frames, the objects it reveals for one frame and
// removes again, what it skips (the manual clock, no snapshot, an aborted transition) and that it never presents.
// Fakes record the calls; deleting or reordering a line of the module fails a test here.
// spec: docs/specs/game/engine/shader-warm-up.md#the-step
import { describe, expect, test } from 'bun:test';
import { BufferGeometry, Group, MeshBasicMaterial, Object3D } from 'three';

import type { WarmUpDeps } from './warm-up.ts';

import { EFFECT_WEAPON } from './effect-triggers.ts';
import { warmUpMatch } from './warm-up.ts';

type Options = {
  readonly aborted?: boolean;
  readonly effects?: boolean;
  readonly emitters?: boolean;
  readonly loading?: boolean;
  readonly manualClock?: boolean;
  readonly noShape?: boolean;
  readonly noSnapshot?: boolean;
};

const SNAPSHOT = { snapshot: true };

/** A warm-up over fakes that log into one list. */
const make = (options: Options = {}) => {
  const calls: string[] = [];
  const added: Object3D[] = [];
  const root = new Group();
  const scene = new Group();
  const realAdd = scene.add.bind(scene);
  const child = new Object3D();

  root.add(child);
  child.frustumCulled = true;
  let shapeReads = 0;
  /** The reveal helper of the statics and the scene objects: the frame is drawn inside it. */
  const reveal = (name: string) => (draw: () => void) => {
    calls.push(`${name}.in`);
    draw();
    calls.push(`${name}.out`);
  };
  /** Logs and keeps what is added, then adds it for real. */
  scene.add = (...objects: Object3D[]) => {
    for (const object of objects) {
      calls.push(object === root ? 'add weapon' : 'add ball');
      added.push(object);
    }

    return realAdd(...objects);
  };
  const deps = {
    /** Logs the snapshot. */
    draw: (snapshot: unknown) => {
      calls.push(`draw ${String(snapshot === SNAPSHOT)}`);
    },
    driver: {
      /** Logs the weapon the model is loaded for. */
      weaponModelFor: (weapon: string) => {
        calls.push(`weaponModelFor ${weapon}`);
      },
      /** The first read may be a load in flight; later reads are the model. */
      weaponShape: (weapon: string) => {
        calls.push(`weaponShape ${weapon}`);
        shapeReads += 1;

        if (options.loading === true && shapeReads === 1) {
          return Promise.resolve().then(() => {
            calls.push('weapon loaded');
          });
        }

        return options.noShape === true
          ? undefined
          : {
              /** A clone of the weapon. */
              create: () => ({ root })
            };
      }
    },
    effects:
      options.effects === false
        ? undefined
        : {
            /** The cannon's layers are shown for the frame drawn inside. */
            warm: (draw: () => void) => {
              calls.push('effects.in');
              draw();
              calls.push('effects.out');
            }
          },
    hud: {
      /** Logs. */
      warm: () => {
        calls.push('hud.warm');
      }
    },
    /** Logs. */
    idle: () => {
      calls.push('idle');

      return Promise.resolve();
    },
    /** The latest handler of this fake or option. */
    latest: () => (options.noSnapshot === true ? undefined : SNAPSHOT),
    manualClock: options.manualClock === true,
    pipeline: {
      /** Logs. */
      render: () => {
        calls.push('pipeline.render');
      }
    },
    projectile: {
      geometry: new BufferGeometry(),
      material: new MeshBasicMaterial()
    },
    scene,
    sceneObjects: { warm: reveal('sceneObjects') },
    statics: { warm: reveal('statics') },
    /** The world emitters handler of this fake or option. */
    worldEmitters: () =>
      options.emitters === true
        ? {
            /** The emitters are shown for the frame drawn inside. */
            warm: reveal('emitters')
          }
        : undefined
  } as unknown as WarmUpDeps;
  const controller = new AbortController();

  if (options.aborted === true) {
    controller.abort();
  }

  return { added, calls, child, deps, root, signal: controller.signal };
};

/** The reveals and the frame in order, for a warm-up with the cannon effects and the emitters. */
const FRAME = [
  'effects.in',
  'emitters.in',
  'statics.in',
  'sceneObjects.in',
  'add ball',
  'add weapon',
  'hud.warm',
  'pipeline.render',
  'sceneObjects.out',
  'statics.out',
  'emitters.out',
  'effects.out'
];

describe('the warm-up frames', () => {
  test('loads the weapon, draws the snapshot twice, then one frame with every layer revealed, then waits for the GPU', async () => {
    const { calls, deps, signal } = make({ effects: true, emitters: true });

    await warmUpMatch(deps, signal);

    expect(calls).toEqual([
      `weaponModelFor ${EFFECT_WEAPON}`,
      `weaponShape ${EFFECT_WEAPON}`,
      'draw true',
      'draw true',
      `weaponShape ${EFFECT_WEAPON}`,
      ...FRAME,
      'idle'
    ]);
  });

  test('a weapon still loading is awaited before the first draw', async () => {
    const { calls, deps, signal } = make({ loading: true });

    await warmUpMatch(deps, signal);

    expect(calls.indexOf('weapon loaded')).toBeLessThan(
      calls.indexOf('draw true')
    );
  });

  test('without the cannon effects or emitters the frame is drawn through the statics and the scene objects alone', async () => {
    const { calls, deps, signal } = make({ effects: false });

    await warmUpMatch(deps, signal);

    expect(calls.slice(5)).toEqual([
      'statics.in',
      'sceneObjects.in',
      'add ball',
      'add weapon',
      'hud.warm',
      'pipeline.render',
      'sceneObjects.out',
      'statics.out',
      'idle'
    ]);
  });

  test('without emitters the cannon effects still wrap the frame', async () => {
    const { calls, deps, signal } = make({ effects: true });

    await warmUpMatch(deps, signal);

    expect(calls.slice(5, 7)).toEqual(['effects.in', 'statics.in']);
    expect(calls).not.toContain('emitters.in');
  });

  test('the ball and the weapon are in the frame and removed after it, the weapon culled by nothing', async () => {
    const { added, child, deps, root, signal } = make();

    await warmUpMatch(deps, signal);

    expect(added).toHaveLength(2);
    expect(added[0]).not.toBe(root);
    expect(added[0]?.frustumCulled).toBe(false);
    expect(added[0]?.parent).toBeNull();
    expect(root.parent).toBeNull();
    expect(child.frustumCulled).toBe(false);
  });

  test('a match whose weapon has no shape warms the plain ball alone', async () => {
    const { calls, deps, signal } = make({ noShape: true });

    await warmUpMatch(deps, signal);

    expect(calls).toContain('add ball');
    expect(calls).not.toContain('add weapon');
    expect(calls.at(-1)).toBe('idle');
  });

  test('the reveal frame is one stack render with no HUD render of its own (the two draws before it are frames the match presents)', async () => {
    const { calls, deps, signal } = make();

    await warmUpMatch(deps, signal);

    expect(calls.filter((call) => call === 'pipeline.render')).toHaveLength(1);
    expect(calls).not.toContain('hud.render');
  });
});

describe('what the warm-up skips', () => {
  test('the manual clock draws nothing before the test feeds it', async () => {
    const { calls, deps, signal } = make({ manualClock: true });

    await warmUpMatch(deps, signal);

    expect(calls).toEqual([]);
  });

  test('before the first snapshot there is nothing to draw', async () => {
    const { calls, deps, signal } = make({ noSnapshot: true });

    await warmUpMatch(deps, signal);

    expect(calls).toEqual([]);
  });

  test('a superseded transition stops after the weapon load, before any draw', async () => {
    const { calls, deps, signal } = make({ aborted: true });

    await warmUpMatch(deps, signal);

    expect(calls).toEqual([
      `weaponModelFor ${EFFECT_WEAPON}`,
      `weaponShape ${EFFECT_WEAPON}`
    ]);
  });
});
