import type { EntityView, RenderSnapshot } from '@botzin/snapshot/types';

// The drones in the match driver (`driver.ts`, `drones.ts`): a bot with a `droneMask` gets a holder of its own in the scene
// per enabled slot that follows its interpolated transform each `step`, and everything leaves with the bot or the match.
import { describe, expect, test } from 'bun:test';
import { Group, Mesh, MeshBasicMaterial } from 'three/webgpu';

import type { DroneTemplate } from './drones.ts';

import { createShapeView } from '../../render-kit/shapes/shape-view.ts';
import { createMatchDriver } from './driver.ts';

const MOUNTS = [
  {
    offset: [1, 0, 2] as const,
    shape: '~/data/shapes/weapons/drones/repairdrone.dts',
    slot: 0
  },
  {
    offset: [-1, 0, 2] as const,
    shape: '~/data/shapes/weapons/drones/shielddrone.dts',
    slot: 1
  }
];

/** A bot at the origin of its two ticks, `x` apart, with the drones of `mask`. */
const botOf = (
  id: number,
  droneMask: number | undefined,
  life: EntityView['life'] = 'alive',
  opacity = 1
): EntityView => ({
  bodyBlend: 1,
  bodyPosition: 0,
  bodySequence: null,
  bodyTimeScale: 1,
  corrected: false,
  curr: { pitch: 0, position: [10, 20, 30], yaw: 0 },
  defId: 'Bot',
  droneMask,
  health: 100,
  id,
  imageState: null,
  kind: 'bot',
  life,
  maxHealth: 100,
  mountedWeapon: null,
  name: 'Bot',
  opacity,
  prev: { pitch: 0, position: [10, 20, 30], yaw: 0 },
  team: 1
});

/** A snapshot holding only what the driver reads. */
const snapshotOf = (tick: number, entities: readonly EntityView[]) =>
  ({ alpha: 1, entities, tick }) as unknown as RenderSnapshot;

/** A driver over fakes, with drone shapes that load when the test says. */
const setup = (withLoader = true) => {
  const scene = new Group();
  const urls: string[] = [];
  const settle: (() => void)[] = [];
  const events: string[] = [];
  const clock: number[] = [];
  const driver = createMatchDriver({
    /** Fake. */
    ball: () => new Mesh(),
    bots: {
      /** Fake. */
      animate: () => ({
        /** Fake. */
        active: () => ({}) as never,
        /** Fake. */
        nodes: () => ({}) as never,
        /** Fake. */
        pin: () => undefined,
        /** Fake. */
        syncFromCells: () => undefined,
        /** Fake. */
        updateFrom: () => undefined
      }),
      /** Fake. */
      create: () => {
        const holder = new Group();

        holder.add(new Mesh());

        return {
          bones: [],
          holder,
          rig: undefined,
          view: createShapeView(holder)
        };
      }
    },
    debugLabels: false,
    dev: true,
    /** Fake. */
    droneMounts: (defId) => (defId === 'Bot' ? MOUNTS : []),
    effects: undefined,
    effectWeapon: 'SingleCannon',
    labels: {
      /** Fake. */
      add: () => undefined,
      /** Fake. */
      remove: () => undefined
    },
    lighting: {
      /** Fake. */
      register: () => {
        events.push('register');
      },
      /** Fake. */
      unregister: () => {
        events.push('unregister');
      }
    },
    loaders: {
      ...(withLoader
        ? {
            /** Fake. */
            drone: (url: string) => {
              urls.push(url);

              return new Promise<DroneTemplate>((resolve) => {
                settle.push(() => {
                  resolve({
                    /** Fake. */
                    create: () => {
                      const holder = new Group();

                      holder.add(new Mesh(undefined, new MeshBasicMaterial()));

                      return {
                        holder,
                        mixer: undefined,
                        sampler: {
                          /** Fake. */
                          apply: (cell: Float64Array) => {
                            clock.push(cell[0] ?? 0);
                          },
                          duration: 1
                        },
                        view: createShapeView(holder)
                      };
                    },
                    /** Fake. */
                    dispose: () => {
                      events.push('model.dispose');
                    }
                  });
                });
              });
            }
          }
        : {}),
      /** Fake. */
      item: () => new Promise(() => undefined),
      /** Fake. */
      weapon: () => new Promise(() => undefined)
    },
    maxRenderDpr: 1,
    peaks: { items: 1, projectiles: 1 },
    plates: {
      /** Fake. */
      remove: () => undefined,
      /** Fake. */
      set: () => undefined
    },
    scene,
    /** Fake. */
    shadowBounds: () => undefined,
    shadows: undefined,
    weaponsAvailable: false
  });

  return {
    clock,
    driver,
    events,
    /** Settles every pending drone load. */
    load: async () => {
      for (const done of settle.splice(0)) done();
      await Promise.resolve();
      await Promise.resolve();
    },
    scene,
    urls
  };
};

/** The drone holders in the scene: every group that is not a bot's (a bot's holder holds a mesh and so does a drone's). */
const droneHolders = (
  scene: Group,
  driver: ReturnType<typeof setup>['driver']
) =>
  scene.children.filter(
    (child) =>
      ![...driver.entities.values()].some((object) => object.holder === child)
  );

describe('drones in the driver', () => {
  test('a bot with no mask loads and draws no drone', async () => {
    const { driver, load, scene, urls } = setup();

    driver.place(snapshotOf(1, [botOf(1, 0)]));
    driver.place(snapshotOf(2, [botOf(1, undefined)]));
    await load();
    driver.step();
    expect(urls).toEqual([]);
    expect(scene.children).toHaveLength(1);
  });

  test('a mask asks for each enabled slot once, then draws them where the bot floats them', async () => {
    const { driver, load, scene, urls } = setup();

    driver.place(snapshotOf(1, [botOf(1, 3)]));
    driver.place(snapshotOf(1, [botOf(1, 3)]));
    expect(urls).toHaveLength(2);
    expect(urls[0]).toMatch(/weapons\/drones\/repairdrone\.ktx2\.glb$/);
    expect(urls[1]).toMatch(/weapons\/drones\/shielddrone\.ktx2\.glb$/);
    expect(scene.children).toHaveLength(1);

    await load();
    driver.place(snapshotOf(2, [botOf(1, 3)]));
    driver.stepTime.seconds = 1 / 60;
    driver.step();

    const drones = droneHolders(scene, driver);

    expect(drones).toHaveLength(2);
    // Each slot starts at the bot's own Torque (10, 20, 30) (`bin:0x4ab852`) and has eased by delta times 2 * dt
    // toward (11, 20, 32) and (9, 20, 32); the scene's axes are (x, z, -y).
    const [first, second] = drones.map((holder) => holder.position.toArray());

    expect(first?.[0]).toBeCloseTo(10 + 1 / 30, 9);
    expect(first?.[1]).toBeCloseTo(30 + 2 / 30, 9);
    expect(first?.[2]).toBeCloseTo(-20, 9);
    expect(second?.[0]).toBeCloseTo(10 - 1 / 30, 9);
    expect(second?.[1]).toBeCloseTo(30 + 2 / 30, 9);
  });

  test('a drone is lit and fogged as the bot is, and plays its thread on the step clock', async () => {
    const { clock, driver, events, load } = setup();

    driver.place(snapshotOf(1, [botOf(1, 1)]));
    await load();
    driver.place(snapshotOf(2, [botOf(1, 1)]));
    driver.stepTime.seconds = 0.5;
    driver.step();
    driver.step();
    expect(events.filter((event) => event === 'register')).toHaveLength(2);
    expect(clock).toEqual([0.5, 1]);
  });

  // T-552: a drone whose bit clears is parked, hidden, for the next time its slot comes back.
  test('clearing a bit hides that drone and keeps it for the slot', async () => {
    const { driver, load, scene } = setup();

    driver.place(snapshotOf(1, [botOf(1, 3)]));
    await load();
    driver.place(snapshotOf(2, [botOf(1, 3)]));
    driver.step();
    driver.place(snapshotOf(3, [botOf(1, 1)]));
    const holders = droneHolders(scene, driver);

    expect(holders).toHaveLength(2);
    expect(holders.filter((holder) => holder.visible)).toHaveLength(1);
    driver.place(snapshotOf(4, [botOf(1, 3)]));
    expect(droneHolders(scene, driver)).toEqual(holders);
  });

  // T-552: the bot's view is parked for the next bot of its definition: it leaves the scene, its drones wait hidden.
  test('a bot that leaves the snapshot parks its view and drones for the next bot of its definition', async () => {
    const { driver, events, load, scene } = setup();

    driver.place(snapshotOf(1, [botOf(1, 3)]));
    await load();
    driver.place(snapshotOf(2, [botOf(1, 3)]));
    driver.step();
    const drones = droneHolders(scene, driver);

    driver.place(snapshotOf(3, []));
    expect(scene.children).toEqual(drones);
    expect(drones.every((holder) => !holder.visible)).toBe(true);
    expect(events.filter((event) => event === 'unregister')).toHaveLength(1);
    driver.place(snapshotOf(4, [botOf(2, 3)]));
    expect(droneHolders(scene, driver)).toEqual(drones);
    // A restart parks the bot with its drones (hidden, still in the match); `dispose` frees them.
    driver.clear();
    expect(scene.children).toEqual(drones);
    expect(drones.every((holder) => !holder.visible)).toBe(true);
    driver.dispose();
    expect(scene.children).toHaveLength(0);
  });

  test('clear parks the drones with their bot, and dispose releases them and the drone shapes', async () => {
    const { driver, events, load, scene } = setup();

    driver.place(snapshotOf(1, [botOf(1, 3)]));
    await load();
    driver.place(snapshotOf(2, [botOf(1, 3)]));
    driver.step();
    driver.clear();
    expect(scene.children.every((holder) => !holder.visible)).toBe(true);
    driver.dispose();
    expect(scene.children).toHaveLength(0);
    expect(events.filter((event) => event === 'model.dispose')).toHaveLength(2);
  });

  test('a match without a drone loader draws a bot with a mask as it does without one', async () => {
    const { driver, load, scene, urls } = setup(false);

    driver.place(snapshotOf(1, [botOf(1, 3)]));
    await load();
    driver.place(snapshotOf(2, [botOf(1, 3)]));
    driver.step();
    expect(urls).toEqual([]);
    expect(scene.children).toHaveLength(1);
  });

  test('a dead bot keeps its drones drawn as it is, and a hidden bot hides them', async () => {
    const { driver, load, scene } = setup();

    driver.place(snapshotOf(1, [botOf(1, 1)]));
    await load();
    driver.place(snapshotOf(2, [botOf(1, 1)]));
    driver.step();
    driver.setBotsVisible(false);
    driver.place(snapshotOf(3, [botOf(1, 1)]));
    driver.step();
    expect(droneHolders(scene, driver)[0]?.visible).toBe(false);
    driver.setBotsVisible(true);
    driver.place(snapshotOf(4, [botOf(1, 1, 'dead')]));
    driver.step();
    expect(droneHolders(scene, driver)[0]?.visible).toBe(true);
  });

  test('a drone fades with its bot, and a bot that has faded out hides it (`mFadeVal`, `bin:0x4a7d46`)', async () => {
    const { driver, load, scene } = setup();

    driver.place(snapshotOf(1, [botOf(1, 1)]));
    await load();
    driver.place(snapshotOf(2, [botOf(1, 1, 'alive', 0.25)]));
    driver.step();

    const holder = droneHolders(scene, driver)[0];
    const mesh = holder?.children[0] as Mesh;
    /** The drone's faded twin (T-552), drawn in its mesh's place while the bot fades. */
    const twin = () => mesh.children[0] as Mesh;

    expect((twin().material as MeshBasicMaterial).opacity).toBeCloseTo(0.25);
    expect(twin().visible).toBe(true);
    driver.place(snapshotOf(3, [botOf(1, 1, 'alive', 1)]));
    expect((mesh.material as MeshBasicMaterial).opacity).toBe(1);
    expect(twin().visible).toBe(false);
    driver.place(snapshotOf(4, [botOf(1, 1, 'alive', 0)]));
    driver.step();
    expect(holder?.visible).toBe(false);
  });
});
