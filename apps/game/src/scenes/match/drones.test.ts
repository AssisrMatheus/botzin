// A bot's drones in the scene (`drones.ts`): which slots are drawn, when, where they float, and what is freed with them.
import { describe, expect, test } from 'bun:test';
import { Group } from 'three/webgpu';

import type { DroneMount } from './data/drone-mounts.ts';
import type { DroneInstance, DroneTemplate } from './drones.ts';

import { createShapeView } from '../../render-kit/shapes/shape-view.ts';
import { BotDrones, createDroneModels } from './drones.ts';

const REPAIR: DroneMount = {
  offset: [1, 0, 2],
  shape: '~/data/shapes/weapons/drones/repairdrone.dts',
  slot: 0
};
const SHIELD: DroneMount = {
  offset: [-1, 0, 2],
  shape: '~/data/shapes/weapons/drones/shielddrone.dts',
  slot: 1
};

/** A template whose drones record their thread clock. */
const templateOf = (made: DroneInstance[], clock: number[]): DroneTemplate => ({
  /** Fake. */
  create: () => {
    const holder = new Group();
    const instance: DroneInstance = {
      holder,
      mixer: undefined,
      sampler: {
        /** Fake. */
        apply: (cell) => {
          clock.push(cell[0] ?? 0);
        },
        duration: 1
      },
      view: createShapeView(holder)
    };

    made.push(instance);

    return instance;
  },
  /** Fake. */
  dispose: () => undefined
});

/** Rigs over two loaded shapes, recording what enters and leaves the match. */
const rigOf = (mounts: readonly DroneMount[] = [REPAIR, SHIELD]) => {
  const made: DroneInstance[] = [];
  const clock: number[] = [];
  const placed: Group[] = [];
  const released: Group[] = [];
  const loads: string[] = [];
  const ready: (() => void)[] = [];
  const models = createDroneModels((url) => {
    loads.push(url);

    return new Promise<DroneTemplate>((resolve) => {
      ready.push(() => {
        resolve(templateOf(made, clock));
      });
    });
  });
  const rig = new BotDrones(mounts, models, {
    /** Fake: records the holder that entered the match. */
    place: (holder) => placed.push(holder),
    /** Fake: records the holder that left the match. */
    release: (holder) => released.push(holder)
  });

  return {
    clock,
    /** Settles every pending load. */
    finish: async () => {
      for (const settle of ready.splice(0)) settle();
      await Promise.resolve();
      await Promise.resolve();
    },
    loads,
    made,
    models,
    placed,
    released,
    rig
  };
};

const BOT = Float64Array.of(10, 20, 30, 0);

describe('BotDrones', () => {
  test('a bot with no bits set draws and loads nothing', () => {
    const { loads, placed, rig } = rigOf();

    rig.update(0, true, BOT);
    expect(placed).toEqual([]);
    expect(loads).toEqual([]);
  });

  test('an enabled slot asks for its shape, and is drawn once the shape has loaded', async () => {
    const { finish, loads, placed, rig } = rigOf([REPAIR]);

    rig.update(1, true, BOT);
    expect(loads).toHaveLength(1);
    expect(placed).toEqual([]);

    await finish();
    rig.update(1, true, BOT);
    expect(placed).toHaveLength(1);
    expect(rig.present).toBe(1);
  });

  test('a drone starts hidden and floats at the bot transform times its offset on its first frame', async () => {
    const { finish, made, rig } = rigOf([REPAIR]);

    rig.update(1, true, BOT);
    await finish();
    rig.update(1, true, BOT);
    expect(made[0]?.holder.visible).toBe(false);

    rig.advance(1 / 60);
    expect(made[0]?.holder.visible).toBe(true);
    // Torque (11, 20, 32) is the scene's (11, 32, -20).
    expect(made[0]?.holder.position.toArray()).toEqual([11, 32, -20]);
  });

  test('it then lags behind a moving bot instead of riding it', async () => {
    const { finish, made, rig } = rigOf([REPAIR]);

    rig.update(1, true, BOT);
    await finish();
    rig.update(1, true, BOT);
    rig.advance(1 / 60);
    rig.update(1, true, Float64Array.of(20, 20, 30, 0));
    rig.advance(1 / 60);

    const x = made[0]?.holder.position.x ?? 0;

    expect(x).toBeGreaterThan(11);
    expect(x).toBeLessThan(21);
  });

  test('clearing a bit frees that drone only, and setting it again snaps to the target', async () => {
    const { finish, made, placed, released, rig } = rigOf();

    rig.update(3, true, BOT);
    await finish();
    rig.update(3, true, BOT);
    await finish();
    rig.update(3, true, BOT);
    rig.advance(1 / 60);
    expect(rig.present).toBe(3);

    rig.update(2, true, BOT);
    expect(released).toHaveLength(1);
    expect(released[0]).toBe(made[0]?.holder);
    expect(rig.present).toBe(2);

    rig.update(3, true, Float64Array.of(50, 50, 50, 0));
    expect(placed).toHaveLength(3);
    rig.advance(1 / 60);
    expect(made[2]?.holder.position.x).toBe(51);
  });

  test('the drone is drawn when the bot is and hidden with it', async () => {
    const { finish, made, rig } = rigOf([REPAIR]);

    rig.update(1, true, BOT);
    await finish();
    rig.update(1, false, BOT);
    rig.advance(1 / 60);
    expect(made[0]?.holder.visible).toBe(false);

    rig.update(1, true, BOT);
    rig.advance(1 / 60);
    expect(made[0]?.holder.visible).toBe(true);
  });

  test('the drone plays its thread on a clock of the frames it has been drawn', async () => {
    const { clock, finish, rig } = rigOf([REPAIR]);

    rig.update(1, true, BOT);
    await finish();
    rig.update(1, true, BOT);
    rig.advance(0.25);
    rig.advance(0.25);
    expect(clock).toEqual([0.25, 0.5]);
  });

  test('a slot the bot has no mount for is never drawn', () => {
    const { loads, rig } = rigOf([REPAIR]);

    rig.update(2, true, BOT);
    expect(loads).toEqual([]);
    expect(rig.present).toBe(0);
  });

  test('dispose releases every drone', async () => {
    const { finish, released, rig } = rigOf([REPAIR]);

    rig.update(1, true, BOT);
    await finish();
    rig.update(1, true, BOT);
    rig.dispose();
    expect(released).toHaveLength(1);
    expect(rig.present).toBe(0);
  });
});

describe('createDroneModels', () => {
  test('loads a shape once however many bots ask, and frees it with the match', async () => {
    let loads = 0;
    let freed = 0;
    const models = createDroneModels(() => {
      loads += 1;

      return Promise.resolve({
        /** Fake. */
        create: () => ({}) as never,
        /** Fake. */
        dispose: () => {
          freed += 1;
        }
      });
    });

    expect(models.get('a')).toBeUndefined();
    expect(models.get('a')).toBeUndefined();
    await Promise.resolve();
    await Promise.resolve();
    expect(models.get('a')).toBeDefined();
    expect(loads).toBe(1);

    models.dispose();
    expect(freed).toBe(1);
  });

  test('a failed load leaves the drone undrawn without asking again', async () => {
    let loads = 0;
    const models = createDroneModels(() => {
      loads += 1;

      return Promise.reject(new Error('no file'));
    });

    models.get('a');
    await Promise.resolve();
    await Promise.resolve();
    expect(models.get('a')).toBeUndefined();
    expect(loads).toBe(1);
  });

  test('a shape that arrives after the match was freed is freed on arrival', async () => {
    let freed = 0;
    /** Fake: a drone shape that is freed once. */
    let resolve: (template: DroneTemplate) => void = () => undefined;
    const models = createDroneModels(
      () =>
        new Promise<DroneTemplate>((done) => {
          resolve = done;
        })
    );

    models.get('a');
    models.dispose();
    resolve({
      /** Fake. */
      create: () => ({}) as never,
      /** Fake. */
      dispose: () => {
        freed += 1;
      }
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(freed).toBe(1);
  });
});
