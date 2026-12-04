// A bot's drones in the scene (`drones.ts`): which slots are drawn, when, where they float, and what is freed with them.
import { describe, expect, test } from 'bun:test';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial } from 'three/webgpu';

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

    holder.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));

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

  test('a drone starts hidden and deploys from the bot position toward its offset (`bin:0x4ab852`, `bin:0x4b0b30`)', async () => {
    const { finish, made, rig } = rigOf([REPAIR]);

    rig.update(1, true, BOT);
    await finish();
    rig.update(1, true, BOT);
    expect(made[0]?.holder.visible).toBe(false);

    rig.advance(1 / 60);
    expect(made[0]?.holder.visible).toBe(true);
    // The ghost's first update put the slot at the bot's own Torque (10, 20, 30); the first step moves it by
    // delta (1, 0, 2) times 2 * dt, and the scene's axes are (x, z, -y).
    const [x, y, z] = made[0]?.holder.position.toArray() ?? [];

    expect(x).toBeCloseTo(10 + 1 / 30, 12);
    expect(y).toBeCloseTo(30 + 2 / 30, 12);
    expect(z).toBeCloseTo(-20, 12);
  });

  test('it settles at the offset after a second or two of frames', async () => {
    const { finish, made, rig } = rigOf([REPAIR]);

    rig.update(1, true, BOT);
    await finish();
    rig.update(1, true, BOT);

    for (let frame = 0; frame < 600; frame += 1) {
      rig.advance(1 / 60);
    }

    const [x, y, z] = made[0]?.holder.position.toArray() ?? [];

    expect(
      Math.hypot((x ?? 0) - 11, (y ?? 0) - 32, (z ?? 0) + 20)
    ).toBeLessThan(0.1);
  });

  test('a position set while the bot is faded out (teleport, decoy swap) puts the drone back at the bot', async () => {
    const { finish, made, rig } = rigOf([REPAIR]);

    rig.update(1, true, BOT);
    await finish();
    rig.update(1, true, BOT);

    for (let frame = 0; frame < 600; frame += 1) {
      rig.advance(1 / 60);
    }

    // The bot is visible and moves: the drone follows, it is not reset.
    rig.update(1, true, Float64Array.of(40, 20, 30, 0), 1);
    rig.advance(1 / 60);
    expect(made[0]?.holder.position.x).toBeLessThan(15);

    // At `mFadeVal` 0 the position is set: the drone starts again at the bot, then eases out.
    rig.update(1, false, Float64Array.of(40, 20, 30, 0), 0);
    rig.update(1, false, Float64Array.of(90, 70, 50, 0), 0);
    rig.advance(1 / 60);
    expect(made[0]?.holder.position.x).toBeCloseTo(90 + 1 / 30, 12);
    expect(made[0]?.holder.position.y).toBeCloseTo(50 + 2 / 30, 12);
    expect(made[0]?.holder.position.z).toBeCloseTo(-70, 12);
  });

  test('a bot that does not move while faded out keeps its drone where it is', async () => {
    const { finish, made, rig } = rigOf([REPAIR]);

    rig.update(1, true, BOT);
    await finish();
    rig.update(1, true, BOT);
    rig.advance(1 / 60);
    rig.update(1, false, BOT, 0);
    rig.advance(1 / 60);
    expect(made[0]?.holder.position.x).toBeGreaterThan(10.05);
  });

  test('a drone fades with its bot (`mFadeVal`, `bin:0x4a7d46`) and gets its shared materials back at full opacity', async () => {
    const { finish, made, rig } = rigOf([REPAIR]);
    /** The drone's mesh. */
    const mesh = () => made[0]?.holder.children[0] as Mesh;

    rig.update(1, true, BOT);
    await finish();
    rig.update(1, true, BOT);

    const shared = mesh().material as MeshBasicMaterial;
    /** The faded twin drawn in the mesh's place while the bot fades (T-552). */
    const twin = () => mesh().children[0] as Mesh;

    rig.update(1, true, BOT, 0.4);
    expect(mesh().material).not.toBe(shared);
    expect((twin().material as MeshBasicMaterial).opacity).toBeCloseTo(0.4);
    expect(shared.opacity).toBe(1);

    rig.update(1, true, BOT, 0.8);
    expect((twin().material as MeshBasicMaterial).opacity).toBeCloseTo(0.8);

    rig.update(1, true, BOT, 1);
    expect(mesh().material).toBe(shared);
    expect(twin().visible).toBe(false);
  });

  // T-552: the drone is parked, not released, and comes back as itself.
  test('a drone switched off while fading is parked and starts opaque when it comes back', async () => {
    const { finish, made, rig } = rigOf([REPAIR]);

    rig.update(1, true, BOT, 0.5);
    await finish();
    rig.update(1, true, BOT, 0.5);
    rig.update(0, true, BOT, 0.5);
    rig.update(1, true, BOT, 1);

    expect(made).toHaveLength(1);
    const mesh = made[0]?.holder.children[0] as Mesh;

    expect((mesh.material as MeshBasicMaterial).opacity).toBe(1);
    expect((mesh.material as MeshBasicMaterial).visible).toBe(true);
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

    expect(x).toBeGreaterThan(10.3);
    expect(x).toBeLessThan(21);
  });

  // T-552: a cleared slot parks its drone (hidden, kept in the match); setting it again takes the same drone back.
  test('clearing a bit parks that drone only, and setting it again deploys it from the bot', async () => {
    const { finish, made, placed, released, rig } = rigOf();

    rig.update(3, true, BOT);
    await finish();
    rig.update(3, true, BOT);
    await finish();
    rig.update(3, true, BOT);
    rig.advance(1 / 60);
    expect(rig.present).toBe(3);

    rig.update(2, true, BOT);
    expect(released).toHaveLength(0);
    expect(made[0]?.holder.visible).toBe(false);
    expect(rig.present).toBe(2);

    rig.update(3, true, Float64Array.of(50, 50, 50, 0));
    expect(placed).toHaveLength(2);
    expect(made).toHaveLength(2);
    rig.advance(1 / 60);
    expect(made[0]?.holder.position.x).toBeCloseTo(50 + 1 / 30, 12);

    rig.dispose();
    expect(released).toHaveLength(2);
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

  // T-552: the warm-up stage waits for the drone shapes its bots asked for.
  test('lists the loads still running, and none once they ended', async () => {
    const models = createDroneModels(() =>
      Promise.resolve({
        /** Fake. */
        create: () => ({}) as never,
        /** Fake. */
        dispose: () => undefined
      })
    );

    expect(models.pending()).toHaveLength(0);
    models.get('a');
    expect(models.pending()).toHaveLength(1);
    await Promise.all(models.pending());
    expect(models.pending()).toHaveLength(0);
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
