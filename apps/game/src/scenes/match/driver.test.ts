import type { EntityView, RenderSnapshot } from '@botzin/snapshot/types';

// The match's entity driver (`driver.ts`): the appeared and disappeared lists, the views built on first sight, the release
// of a dropped entity, the weapon and item shape loads, `place`'s writes in order, the dev pose, the plates and the disposer.
// The GPU-bound parts are fakes that record their calls.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AnimationMixer, Group, Mesh, Object3D, Vector3 } from 'three/webgpu';

import type { WeaponModel } from '../../render-kit/shapes/shape-template.ts';
import type { ItemModel } from './driver.ts';

import { createShapeView } from '../../render-kit/shapes/shape-view.ts';
import { parseDevPose } from '../../renderer/dev-pose.ts';
import { inFlightPeaks } from './data/in-flight-data.ts';
import { createMatchDriver } from './driver.ts';

type Deferred<T> = {
  promise: Promise<T>;
  reject: () => void;
  resolve: (value: T) => void;
};

/** A promise the test settles. */
const deferred = <T>(): Deferred<T> => {
  /** Fake. */
  let resolve: (value: T) => void = () => undefined;
  /** Fake. */
  let reject: () => void = () => undefined;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    /** Fake. */
    reject = () => {
      fail(new Error('no file'));
    };
  });

  return { promise, reject, resolve };
};

/** An entity as the snapshot holds it; `x` is its Torque position's x at the latest tick (the previous tick's is `x - 2`). */
const entityOf = (
  id: number,
  kind: EntityView['kind'],
  extra: Partial<EntityView> = {},
  x = 4
): EntityView => ({
  bodyBlend: 1,
  bodyPosition: 0,
  bodySequence: null,
  bodyTimeScale: 1,
  corrected: false,
  curr: { pitch: 0.5, position: [x, 6, 8], yaw: 1 },
  defId: kind === 'projectile' ? 'SingleCannon' : 'Bot',
  health: 50,
  id,
  imageState: null,
  kind,
  life: 'alive',
  maxHealth: 100,
  mountedWeapon: null,
  name: `Bot (${String(id)})`,
  opacity: 1,
  prev: { pitch: 0, position: [x - 2, 6, 8], yaw: 0 },
  team: 1,
  ...extra
});

/** A snapshot holding only what the driver reads. */
const snapshotOf = (
  tick: number,
  entities: readonly EntityView[],
  alpha = 0.5
): RenderSnapshot => ({ alpha, entities, tick }) as unknown as RenderSnapshot;

/** The ids of a list's first `count` cells. */
const idsOf = (list: Int32Array, count: number) => [...list.slice(0, count)];

/** Everything a test reads of the fakes. */
const setup = (
  options: {
    debugLabels?: boolean;
    dev?: boolean;
    effects?: boolean;
    noPoseParser?: boolean;
    peaks?: { items: number; projectiles: number };
    shadowBounds?: boolean;
    shadows?: boolean;
    weaponsAvailable?: boolean;
  } = {}
) => {
  const events: string[] = [];
  const animatorCalls: string[] = [];
  const itemLoad = deferred<ItemModel>();
  const weaponLoads = new Map<string, Deferred<WeaponModel>>();
  const scene = new Group();
  const plateSets: { id: string; input: { text: string } }[] = [];
  const balls: Mesh[] = [];
  const holders: Group[] = [];
  const registrations: { cast: boolean; receive: boolean }[] = [];
  const shadowAcquires: Group[] = [];
  const flights: number[][] = [];
  const pins: Record<string, unknown>[] = [];
  const growthLog: string[] = [];
  const registerStates: {
    children: number;
    rotationY: number;
    visible: boolean;
    x: number;
    y: number;
    z: number;
  }[] = [];
  let itemLoads = 0;

  const driver = createMatchDriver({
    /** Fake. */
    ball: () => {
      const ball = new Mesh();

      balls.push(ball);

      return ball;
    },
    bots: {
      /** Fake. */
      animate: () => ({
        /** Fake. */
        active: () => ({}) as never,
        /** Fake. */
        nodes: () => ({}) as never,
        /** Fake. */
        pin: (threads) => {
          animatorCalls.push(
            `pin:${threads === undefined ? 'none' : threads.rootSequence}`
          );

          if (threads !== undefined) {
            pins.push({ ...threads });
          }
        },
        /** Fake. */
        syncFromCells: (_entity, inputs, model) => {
          const holder = holders.at(-1);

          animatorCalls.push(
            `sync:${String(inputs[0])}:${String(inputs[1])}:${model === undefined ? 'no-model' : 'model'}:${String(holder?.position.x)}`
          );
        },
        /** Fake. */
        updateFrom: (step) => {
          animatorCalls.push(`update:${String(step.seconds)}`);
        }
      }),
      /** Fake. */
      create: () => {
        const holder = new Group();

        holders.push(holder);
        holder.add(new Mesh());

        return {
          bones: [],
          holder,
          rig: undefined,
          view: createShapeView(holder)
        };
      }
    },
    debugLabels: options.debugLabels ?? false,
    dev: options.dev ?? true,
    effects:
      options.effects === true
        ? {
            /** Fake. */
            acquireProjectile: () => ({
              /** Fake. */
              place: (position, flight) => {
                events.push(`shape.place:${position.join(',')}`);
                flights.push([...flight]);
              },
              /** Fake. */
              release: () => {
                events.push('shape.release');
              }
            })
          }
        : undefined,
    effectWeapon: 'SingleCannon',
    labels: {
      /** Fake. */
      add: (id, text) => {
        events.push(`label.add:${id}:${text}`);
      },
      /** Fake. */
      remove: (id) => {
        events.push(`label.remove:${id}`);
      }
    },
    lighting: {
      /** Fake. */
      register: (holder, registered) => {
        registerStates.push({
          children: holder.children.length,
          rotationY: holder.rotation.y,
          visible: holder.visible,
          x: holder.position.x,
          y: holder.position.y,
          z: holder.position.z
        });
        registrations.push({
          cast: registered.cast,
          receive: registered.receive
        });
        events.push('lighting.register');
      },
      /** Fake. */
      unregister: () => {
        events.push('lighting.unregister');
      }
    },
    loaders: {
      /** Fake. */
      item: () => {
        itemLoads += 1;

        return itemLoad.promise;
      },
      /** Fake. */
      weapon: (url) => {
        const load = deferred<WeaponModel>();

        weaponLoads.set(url, load);
        events.push(`load:${url}`);

        return load.promise;
      }
    },
    /** Fake. */
    log: (message) => {
      growthLog.push(message);
    },
    maxRenderDpr: 1.5,
    parseDevPose: options.noPoseParser === true ? undefined : parseDevPose,
    peaks: options.peaks ?? { items: 2, projectiles: 2 },
    plates: {
      /** Fake. */
      remove: (id) => {
        events.push(`plate.remove:${id}`);
      },
      /** Fake. */
      set: (id, input) => {
        plateSets.push({ id, input });
      }
    },
    scene,
    /** Shadow header of the selected test model. */
    shadowBounds: () =>
      options.shadows === false || options.shadowBounds === false
        ? undefined
        : {
            center: [0, 0, 1],
            max: [1, 1, 2],
            min: [-1, -1, 0],
            radius: 1.7320508,
            smallestVisibleSize: 3
          },
    shadows:
      options.shadows === false
        ? undefined
        : {
            /** Fake. */
            acquire: (holder) => {
              shadowAcquires.push(holder);

              return {
                /** Fake. */
                release: () => {
                  events.push('shadow.release');
                }
              };
            }
          },
    weaponsAvailable: options.weaponsAvailable ?? true
  });

  return {
    animatorCalls,
    balls,
    driver,
    events,
    flights,
    growthLog,
    holders,
    itemLoad,
    /** How many item loads were started. */
    itemLoads: () => itemLoads,
    pins,
    plateSets,
    registerStates,
    registrations,
    scene,
    shadowAcquires,
    weaponLoads
  };
};

const SOURCE = readFileSync(join(import.meta.dir, 'driver.ts'), 'utf8');

describe('appeared and disappeared lists', () => {
  test('an id appears once, stays unlisted, and is listed as disappeared once when gone', () => {
    const { driver } = setup();
    const { lists } = driver;

    driver.place(snapshotOf(1, [entityOf(1, 'bot'), entityOf(2, 'bot')]));
    expect(idsOf(lists.appeared, lists.appearedCount)).toEqual([1, 2]);
    expect(lists.disappearedCount).toBe(0);

    driver.place(
      snapshotOf(2, [
        entityOf(1, 'bot'),
        entityOf(2, 'bot'),
        entityOf(3, 'item')
      ])
    );
    expect(idsOf(lists.appeared, lists.appearedCount)).toEqual([3]);
    expect(lists.disappearedCount).toBe(0);

    driver.place(snapshotOf(3, [entityOf(1, 'bot'), entityOf(3, 'item')]));
    expect(lists.appearedCount).toBe(0);
    expect(idsOf(lists.disappeared, lists.disappearedCount)).toEqual([2]);

    driver.place(snapshotOf(4, [entityOf(1, 'bot'), entityOf(3, 'item')]));
    expect(lists.appearedCount).toBe(0);
    expect(lists.disappearedCount).toBe(0);
  });

  test('a second place of the same tick keeps the lists of that tick', () => {
    const { driver } = setup();
    const { lists } = driver;

    driver.place(snapshotOf(1, [entityOf(1, 'bot')]));
    driver.place(snapshotOf(1, [entityOf(1, 'bot'), entityOf(2, 'bot')]));
    expect(idsOf(lists.appeared, lists.appearedCount)).toEqual([1, 2]);
  });

  test('the lists grow past their first store without dropping an id', () => {
    const { driver } = setup();
    const { lists } = driver;
    const many = Array.from({ length: 200 }, (_, index) =>
      entityOf(index + 1, 'item')
    );

    driver.place(snapshotOf(1, many));
    expect(lists.appearedCount).toBe(200);
    expect(idsOf(lists.appeared, 200)).toEqual(
      Array.from({ length: 200 }, (_, index) => index + 1)
    );
    driver.place(snapshotOf(2, []));
    expect(lists.disappearedCount).toBe(200);
    expect(idsOf(lists.disappeared, 200)).toEqual(
      Array.from({ length: 200 }, (_, index) => index + 1)
    );
  });

  test('clear empties the lists', () => {
    const { driver } = setup();

    driver.place(snapshotOf(1, [entityOf(1, 'bot')]));
    driver.clear();
    expect(driver.lists.appearedCount).toBe(0);
    driver.place(snapshotOf(1, [entityOf(1, 'bot')]));
    expect(driver.lists.appearedCount).toBe(1);
  });
});

describe('views are built on first sight', () => {
  test('a bot is built once over three snapshots, with its label under debug labels', () => {
    const { driver, events, holders, scene } = setup({ debugLabels: true });

    for (const tick of [1, 2, 3]) {
      driver.place(snapshotOf(tick, [entityOf(7, 'bot')]));
    }

    expect(holders).toHaveLength(1);
    expect(scene.children).toHaveLength(1);
    expect(events.filter((name) => name === 'lighting.register')).toHaveLength(
      1
    );
    expect(events.filter((name) => name.startsWith('label.add'))).toEqual([
      'label.add:bot-7:Bot 1'
    ]);
    expect(driver.holderOf(7)).toBe(holders[0]);
    expect(driver.entities.size).toBe(1);
  });

  test('no label without debug labels, and no shadow without bounds', () => {
    const { driver, events } = setup({ shadows: false });

    driver.place(snapshotOf(1, [entityOf(7, 'bot')]));
    expect(events.some((name) => name.startsWith('label.add'))).toBe(false);
    expect(driver.entities.get(7)?.shadow).toBeUndefined();
  });

  test('a bot with shadows present but no bounds gets no shadow', () => {
    const { driver, shadowAcquires } = setup({ shadowBounds: false });

    driver.place(snapshotOf(1, [entityOf(7, 'bot')]));
    expect(shadowAcquires).toHaveLength(0);
    expect(driver.entities.get(7)?.shadow).toBeUndefined();

    const bounded = setup();

    bounded.driver.place(snapshotOf(1, [entityOf(7, 'bot')]));
    expect(bounded.shadowAcquires).toHaveLength(1);
  });

  test('an item is registered with the lighting casting and receiving, a projectile casting only, each once', () => {
    const { driver, registrations } = setup();

    driver.place(snapshotOf(1, [entityOf(1, 'item')]));
    expect(registrations).toEqual([{ cast: true, receive: true }]);
    driver.place(
      snapshotOf(2, [entityOf(1, 'item'), entityOf(2, 'projectile')])
    );
    driver.place(
      snapshotOf(3, [entityOf(1, 'item'), entityOf(2, 'projectile')])
    );
    expect(registrations).toEqual([
      { cast: true, receive: true },
      { cast: true, receive: false }
    ]);
  });

  test('a projectile of the effects weapon takes the effects shape, another weapon the ball', () => {
    const { balls, driver } = setup({ effects: true });

    driver.place(
      snapshotOf(1, [
        entityOf(1, 'projectile'),
        entityOf(2, 'projectile', { defId: 'Other' })
      ])
    );
    expect(driver.entities.get(1)?.shape).toBeDefined();
    expect(driver.entities.get(1)?.holder.children).toHaveLength(0);
    expect(driver.entities.get(2)?.shape).toBeUndefined();
    // The balls were built with the pool, none at the spawn.
    expect(balls).toHaveLength(2);
    expect(driver.entities.get(2)?.holder.children).toHaveLength(1);
    expect(balls.map((ball) => ball.id)).toContain(
      driver.entities.get(2)?.holder.children[0]?.id ?? -1
    );
  });

  test('without effects every projectile is a ball', () => {
    const { balls, driver } = setup();

    driver.place(snapshotOf(1, [entityOf(1, 'projectile')]));
    expect(balls).toHaveLength(2);
    expect(balls.map((ball) => ball.id)).toContain(
      driver.entities.get(1)?.holder.children[0]?.id ?? -1
    );
  });
});

describe('a dropped entity', () => {
  test('releases its shadow, its shape and its holder once, in that order', () => {
    const { driver, events, holders, scene } = setup({ effects: true });

    driver.place(
      snapshotOf(1, [entityOf(1, 'bot'), entityOf(2, 'projectile')])
    );
    events.length = 0;
    driver.place(snapshotOf(2, []));
    driver.place(snapshotOf(3, []));

    expect(events).toEqual([
      'shadow.release',
      'lighting.unregister',
      'label.remove:bot-1',
      'plate.remove:bot-1',
      'shape.release',
      'lighting.unregister',
      'label.remove:bot-2',
      'plate.remove:bot-2'
    ]);
    expect(scene.children).toHaveLength(0);
    expect(holders[0]?.parent).toBeNull();
    expect(driver.holderOf(1)).toBeUndefined();
  });

  test('its meshes are told they are gone, so the renderer frees their render objects', () => {
    const { driver } = setup();
    let disposed = 0;

    driver.place(snapshotOf(1, [entityOf(1, 'projectile')]));
    driver.entities.get(1)?.holder.traverse((node) => {
      node.addEventListener('dispose', () => {
        disposed += 1;
      });
    });
    driver.place(snapshotOf(2, []));
    expect(disposed).toBe(1);
  });

  // T-552: a dropped bot's view is parked: its meshes keep their render objects (and pipelines) until `dispose`.
  test('a bot is parked for the next bot of its definition, put back to rest, kept by a restart and freed by dispose', () => {
    const { driver, holders } = setup();
    let disposed = 0;

    driver.place(snapshotOf(1, [entityOf(1, 'bot')]));
    const holder = holders[0];
    const mesh = holder?.children[0];

    holder?.traverse((node) => {
      node.addEventListener('dispose', () => {
        disposed += 1;
      });
    });
    if (mesh !== undefined) {
      mesh.position.set(1, 2, 3);
      mesh.visible = false;
    }
    driver.place(snapshotOf(2, []));
    expect(disposed).toBe(0);
    expect(holder?.parent).toBeNull();
    driver.place(snapshotOf(3, [entityOf(5, 'bot')]));
    expect(holders).toHaveLength(1);
    expect(driver.holderOf(5)).toBe(holder);
    expect(mesh?.position.toArray()).toEqual([0, 0, 0]);
    expect(mesh?.visible).toBe(true);
    // A restart parks the live bot too, and the restarted match takes the same view back.
    driver.clear();
    expect(disposed).toBe(0);
    driver.place(snapshotOf(5, [entityOf(6, 'bot')]));
    expect(holders).toHaveLength(1);
    driver.dispose();
    expect(disposed).toBe(1);
  });

  // spec: docs/specs/game/engine/shader-warm-up.md#the-stage
  test('the warm-up stage keeps what it releases, once, through a restart until dispose: bots as parked views, the rest in the kept list (T-552)', () => {
    const { driver, holders } = setup();
    let disposed = 0;
    const watched = new Set<Object3D>();
    /** Counts the dispose events of the meshes under a holder (a pooled view comes back: each node is watched once). */
    const watch = (holder: Object3D | undefined) => {
      holder?.traverse((node) => {
        if (watched.has(node)) return;
        watched.add(node);
        node.addEventListener('dispose', () => {
          disposed += 1;
        });
      });
    };

    driver.place(
      snapshotOf(1, [entityOf(1, 'bot'), entityOf(2, 'projectile')])
    );
    watch(holders[0]);
    watch(driver.entities.get(2)?.holder);
    driver.keepReleased(true);
    driver.place(snapshotOf(2, []));
    driver.keepReleased(false);
    // The bot is parked (its own owner), the projectile's ball is in the kept list: nothing is freed.
    expect(disposed).toBe(0);
    expect(driver.retained()).toEqual({ kept: 1, parked: 1 });
    expect(holders[0]?.parent).toBeNull();

    // A second stage (the benchmark's next trial) keeps nothing more: its projectile is freed at once.
    driver.place(snapshotOf(3, [entityOf(3, 'projectile')]));
    watch(driver.entities.get(3)?.holder);
    driver.keepReleased(true);
    driver.place(snapshotOf(4, []));
    driver.keepReleased(false);
    expect(disposed).toBe(1);

    // `clear` (a restart) keeps both owners: the parked bot and the kept ball, so the restarted match compiles nothing.
    driver.clear();
    expect(disposed).toBe(1);
    expect(driver.retained()).toEqual({ kept: 1, parked: 1 });

    // `dispose` frees both: the kept ball and the parked bot, then the projectile pool frees its idle view (the same
    // pooled ball) once more.
    driver.dispose();
    expect(disposed).toBe(4);
    expect(driver.retained()).toEqual({ kept: 0, parked: 0 });
  });

  // spec: docs/specs/game/engine/shader-warm-up.md#the-stage
  test('a weapon mounted on a bot the stage parked is kept, not freed, when the view is handed out again (T-552)', () => {
    const { driver, holders } = setup();
    let disposed = 0;

    driver.place(snapshotOf(1, [entityOf(1, 'bot')]));
    const weapon = new Group();
    const weaponMesh = new Mesh();

    weapon.userData.mountedShape = true;
    weapon.add(weaponMesh);
    holders[0]?.add(weapon);
    weaponMesh.addEventListener('dispose', () => {
      disposed += 1;
    });
    driver.keepReleased(true);
    driver.place(snapshotOf(2, []));
    driver.keepReleased(false);
    driver.place(snapshotOf(3, [entityOf(5, 'bot')]));
    expect(driver.holderOf(5)).toBe(holders[0]);
    expect(weapon.parent).toBeNull();
    expect(disposed).toBe(0);
    driver.dispose();
    expect(disposed).toBe(1);
  });

  test('is not dropped while the snapshot holds it', () => {
    const { driver, events } = setup();

    driver.place(snapshotOf(1, [entityOf(1, 'bot')]));
    events.length = 0;
    driver.place(snapshotOf(2, [entityOf(1, 'bot')]));
    expect(events).toEqual([]);
    expect(driver.entities.size).toBe(1);
  });
});

describe('weaponModelFor', () => {
  const KEY = 'SingleCannon';
  const URL = '/__dev/weapons/singlecannon/weapon.ktx2.glb';

  /** The weapon shape's template, a stand-in the driver only passes on and disposes. */
  const modelOf = () => {
    let disposed = 0;

    return {
      /** Fake. */
      disposed: () => disposed,
      model: {
        /** Fake. */
        dispose: () => {
          disposed += 1;
        }
      } as unknown as WeaponModel
    };
  };

  /** The url the first request loads. */
  const requested = (events: string[]) =>
    events.filter((name) => name.startsWith('load:'));

  test('starts one load per key and answers once it lands, with the same template every time', async () => {
    const { driver, events, weaponLoads } = setup();

    expect(driver.weaponModelFor(KEY)).toBeUndefined();
    expect(driver.weaponModelFor(KEY)).toBeUndefined();
    expect(requested(events)).toHaveLength(1);

    const { model } = modelOf();
    const [url] = [...weaponLoads.keys()];

    weaponLoads.get(url ?? '')?.resolve(model);
    await Promise.resolve();
    await Promise.resolve();

    expect(driver.weaponModelFor(KEY)).toBe(model);
    expect(driver.weaponModelFor(KEY)).toBe(model);
    expect(requested(events)).toHaveLength(1);
    expect(requested(events)[0]).toBe(`load:${url ?? ''}`);
    // The url is built from the image's shape, not from the mounted-weapon key.
    expect(url).toBe(URL);
    expect(url).not.toContain(KEY);
  });

  test('a failed load answers nothing and is not tried again', async () => {
    const { driver, events, weaponLoads } = setup();

    driver.weaponModelFor(KEY);
    [...weaponLoads.values()][0]?.reject();
    await Promise.resolve();
    await Promise.resolve();

    expect(driver.weaponModelFor(KEY)).toBeUndefined();
    expect(driver.weaponShape(KEY)).toBeNull();
    expect(requested(events)).toHaveLength(1);
  });

  test('another key starts its own load', () => {
    const { driver, events } = setup();

    driver.weaponModelFor(KEY);
    driver.weaponModelFor('AssaultRifle');
    expect(requested(events)).toHaveLength(2);
  });

  test('a key with no image, no key, or no weapon assets starts no load', () => {
    const none = setup();

    expect(none.driver.weaponModelFor(null)).toBeUndefined();
    expect(none.driver.weaponModelFor('NoSuchWeapon')).toBeUndefined();
    expect(requested(none.events)).toHaveLength(0);

    const off = setup({ weaponsAvailable: false });

    expect(off.driver.weaponModelFor(KEY)).toBeUndefined();
    expect(requested(off.events)).toHaveLength(0);
  });

  test('P1: the function holds no closure over the key; the load starts in startWeaponLoad(mounted, shape)', () => {
    const start = SOURCE.indexOf('const weaponModelFor =');
    const end = SOURCE.indexOf('/**', start);
    const body = SOURCE.slice(start, end).replace(
      '(mounted: null | string) =>',
      ''
    );

    expect(body).not.toContain('=>');
    expect(body).toContain('startWeaponLoad(mounted, image.shape)');
    expect(SOURCE).toContain(
      'const startWeaponLoad = (mounted: string, shape: string)'
    );
  });

  test('the entity placed with a mounted weapon asks for its model', async () => {
    const { animatorCalls, driver, weaponLoads } = setup();

    driver.place(snapshotOf(1, [entityOf(1, 'bot', { mountedWeapon: KEY })]));
    expect(animatorCalls.some((call) => call.includes('no-model'))).toBe(true);
    expect(weaponLoads.size).toBe(1);

    const { model } = modelOf();

    [...weaponLoads.values()][0]?.resolve(model);
    await Promise.resolve();
    await Promise.resolve();
    animatorCalls.length = 0;
    driver.place(snapshotOf(2, [entityOf(1, 'bot', { mountedWeapon: KEY })]));
    expect(animatorCalls.some((call) => call.includes(':model:'))).toBe(true);
  });
});

describe('place', () => {
  test('writes the position and heading from the snapshot at the blend, then syncs the animator, then the visibility', () => {
    const { animatorCalls, driver, holders } = setup();

    driver.place(snapshotOf(1, [entityOf(1, 'bot')], 0.5));

    const holder = holders[0];
    const position = new Vector3();

    holder?.getWorldPosition(position);
    // Torque (3, 6, 8) is the scene's (3, 8, -6); the yaw is half way from 0 to 1.
    expect(position.x).toBeCloseTo(3);
    expect(position.y).toBeCloseTo(8);
    expect(position.z).toBeCloseTo(-6);
    expect(holder?.rotation.y).toBeCloseTo(0.5);
    // The animator syncs after the transform was written (its holder.x is already 3), with the pitch and the blend.
    expect(animatorCalls[0]).toBe('sync:0.25:0.5:no-model:3');
    expect(animatorCalls[1]).toBe('pin:none');
    expect(driver.presentation.alpha).toBe(0.5);
  });

  test('interpolation off takes the latest tick whole', () => {
    const { animatorCalls, driver, holders } = setup();

    driver.presentation.interpolate = false;
    driver.place(snapshotOf(1, [entityOf(1, 'bot')], 0.25));
    expect(holders[0]?.position.x).toBeCloseTo(4);
    expect(animatorCalls[0]).toBe('sync:0.5:1:no-model:4');
    // The snapshot's own fraction stays on show; only the blend uses 1.
    expect(driver.presentation.alpha).toBe(0.25);
  });

  test('a projectile shape is placed at the blended position, flying nose first', () => {
    const { driver, events, flights } = setup({ effects: true });

    driver.place(snapshotOf(1, [entityOf(1, 'projectile')], 0.5));
    expect(events.filter((name) => name.startsWith('shape.place'))).toEqual([
      'shape.place:3,6,8'
    ]);
    // The yaw is half way from 0 to 1 and the pitch half way from 0 to 0.5.
    const yaw = 0.5;
    const pitch = 0.25;

    expect(flights).toHaveLength(1);
    expect(flights[0]?.[0]).toBeCloseTo(-Math.sin(yaw) * Math.cos(pitch));
    expect(flights[0]?.[1]).toBeCloseTo(Math.cos(yaw) * Math.cos(pitch));
    expect(flights[0]?.[2]).toBeCloseTo(Math.sin(pitch));
  });

  test('a bot is drawn alive or dead, an item once its fade has begun, a projectile whenever alive', () => {
    const { driver } = setup();
    /** Fake. */
    const visible = (id: number) => driver.holderOf(id)?.visible;

    driver.place(
      snapshotOf(1, [
        entityOf(1, 'bot'),
        entityOf(2, 'bot', { life: 'dead' }),
        entityOf(3, 'bot', { life: 'destroyed' as never }),
        entityOf(4, 'item', { opacity: 0 }),
        entityOf(5, 'item', { opacity: 0.1 }),
        entityOf(6, 'projectile'),
        entityOf(7, 'projectile', { life: 'dead' })
      ])
    );
    expect([1, 2, 3, 4, 5, 6, 7].map(visible)).toEqual([
      true,
      true,
      false,
      false,
      true,
      true,
      false
    ]);
  });

  test('hiding the bots hides only bots', () => {
    const { driver } = setup();

    driver.setBotsVisible(false);
    driver.place(
      snapshotOf(1, [entityOf(1, 'bot'), entityOf(2, 'projectile')])
    );
    expect(driver.holderOf(1)?.visible).toBe(false);
    expect(driver.holderOf(2)?.visible).toBe(true);
    driver.setBotsVisible(true);
    driver.place(
      snapshotOf(2, [entityOf(1, 'bot'), entityOf(2, 'projectile')])
    );
    expect(driver.holderOf(1)?.visible).toBe(true);
  });
});

describe('step', () => {
  test('advances each animator, mixer and item sampler once per call by the step cell', () => {
    const { animatorCalls, driver, itemLoad } = setup();
    let applied = 0;
    let updated = 0;
    const mixer = new AnimationMixer(new Object3D());
    const sampler = {
      /** Fake. */
      apply: (cell: Float64Array) => {
        applied += cell[0] ?? 0;
      },
      duration: 1
    };

    /** Fake. */
    mixer.update = (seconds: number) => {
      updated += seconds;

      return mixer;
    };
    driver.place(snapshotOf(1, [entityOf(1, 'bot'), entityOf(2, 'item')]));
    itemLoad.resolve({
      /** Fake. */
      create: () => ({ holder: new Group(), mixer, sampler }),
      /** Fake. */
      dispose: () => undefined
    });

    return Promise.resolve()
      .then(() => Promise.resolve())
      .then(() => {
        animatorCalls.length = 0;
        driver.stepTime.seconds = 0.25;
        driver.step();
        driver.step();

        expect(animatorCalls).toEqual(['update:0.25', 'update:0.25']);
        expect(updated).toBe(0.5);
        expect(applied).toBeCloseTo(0.25 + 0.5);
      });
  });
});

describe('dressItem and holderOf', () => {
  /** An item shape whose items count their own creation. */
  const itemModelOf = () => {
    const made: Group[] = [];
    let disposed = 0;

    return {
      /** Fake. */
      disposed: () => disposed,
      made,
      model: {
        /** Fake. */
        create: () => {
          const holder = new Group();

          made.push(holder);

          return {
            holder,
            mixer: new AnimationMixer(holder),
            sampler: {
              /** Fake. */
              apply: () => undefined,
              duration: 1
            }
          };
        },
        /** Fake. */
        dispose: () => {
          disposed += 1;
        }
      } as unknown as ItemModel
    };
  };

  test('an item created before the load is dressed when it lands, and one created after is dressed at once', async () => {
    const { driver, itemLoad } = setup();
    const { made, model } = itemModelOf();

    driver.place(snapshotOf(1, [entityOf(1, 'item')]));
    expect(driver.holderOf(1)?.children).toHaveLength(0);
    itemLoad.resolve(model);
    await Promise.resolve();
    await Promise.resolve();
    expect(made).toHaveLength(1);
    expect(driver.holderOf(1)?.children).toHaveLength(1);
    expect(driver.holderOf(1)?.children[0]).toBe(made[0]);
    expect(driver.entities.get(1)?.itemTime).toBeInstanceOf(Float64Array);

    driver.place(snapshotOf(2, [entityOf(1, 'item'), entityOf(2, 'item')]));
    expect(made).toHaveLength(2);
    // Placing again dresses no one twice.
    driver.place(snapshotOf(3, [entityOf(1, 'item'), entityOf(2, 'item')]));
    expect(made).toHaveLength(2);
  });

  test('a failed item load leaves the holder empty and is not tried again', async () => {
    const { driver, itemLoad, itemLoads } = setup();

    driver.place(snapshotOf(1, [entityOf(1, 'item')]));
    itemLoad.reject();
    await Promise.resolve();
    await Promise.resolve();
    driver.place(snapshotOf(2, [entityOf(1, 'item'), entityOf(2, 'item')]));
    expect(driver.holderOf(1)?.children).toHaveLength(0);
    expect(driver.holderOf(2)?.children).toHaveLength(0);
    driver.place(
      snapshotOf(3, [
        entityOf(1, 'item'),
        entityOf(2, 'item'),
        entityOf(3, 'item')
      ])
    );
    expect(driver.holderOf(3)?.children).toHaveLength(0);
    expect(itemLoads()).toBe(1);
  });

  test('the holder is the entity of the id: a held bot, a dropped item, and nothing for an id that left', () => {
    const { driver, holders } = setup();

    driver.place(snapshotOf(1, [entityOf(1, 'bot'), entityOf(2, 'item')]));
    expect(driver.holderOf(1) === holders[0]).toBe(true);
    expect(driver.holderOf(2)?.userData.fieldItem).toBe(true);
    expect(driver.holderOf(1)).not.toBe(driver.holderOf(2));
    driver.place(snapshotOf(2, [entityOf(1, 'bot')]));
    expect(driver.holderOf(2)).toBeUndefined();
    expect(driver.holderOf(99)).toBeUndefined();
  });
});

describe('the dev pose', () => {
  const POSE = '1;10,20,30;0.75;root;0.2;0.3';

  test('with no pose set, no bot is held and every animator is released', () => {
    const { animatorCalls, driver, holders } = setup();

    expect(driver.devPose()).toBeNull();
    driver.place(snapshotOf(1, [entityOf(1, 'bot')]));
    expect(animatorCalls).toContain('pin:none');
    expect(animatorCalls.some((call) => call.startsWith('pin:root'))).toBe(
      false
    );
    expect(holders[0]?.position.x).toBeCloseTo(3);
  });

  test('a pose holds its bot at the param place and heading, and no other bot', () => {
    const { animatorCalls, driver, holders, pins } = setup();

    expect(driver.setDevPose(POSE)).toBeNull();
    expect(driver.devPose()?.bot).toBe(1);
    driver.place(snapshotOf(1, [entityOf(1, 'bot'), entityOf(2, 'bot')]));
    // Torque (10, 20, 30) is the scene's (10, 30, -20).
    expect(holders[0]?.position.toArray()).toEqual([10, 30, -20]);
    expect(holders[0]?.rotation.y).toBe(0.75);
    expect(holders[1]?.position.x).toBeCloseTo(3);
    expect(animatorCalls.filter((call) => call === 'pin:root')).toHaveLength(1);
    expect(pins).toHaveLength(1);
    expect(pins[0]?.rootPosition).toBeCloseTo(0.2);
    expect(pins[0]?.imagePosition).toBeCloseTo(0.3);
    expect(animatorCalls.filter((call) => call === 'pin:none')).toHaveLength(1);
  });

  test('a production build hands no parser: a pose is refused and nothing is held', () => {
    const { driver } = setup({ noPoseParser: true });

    expect(driver.setDevPose(POSE)).toBeInstanceOf(Error);
    expect(driver.devPose()).toBeNull();
  });

  test('a bad text changes nothing and is returned; null releases', () => {
    const { driver } = setup();

    driver.setDevPose(POSE);
    expect(driver.setDevPose('nonsense')).toBeInstanceOf(Error);
    expect(driver.devPose()?.bot).toBe(1);
    expect(driver.setDevPose(null)).toBeNull();
    expect(driver.devPose()).toBeNull();
  });
});

describe('the plates', () => {
  test('a bot writes its plate input each frame into the sink, refilled in place, with its own id', () => {
    const { driver, plateSets } = setup();

    driver.place(snapshotOf(1, [entityOf(1, 'bot', { health: 25 })]));
    driver.place(
      snapshotOf(2, [entityOf(1, 'bot', { health: 50, name: 'Renamed' })])
    );

    expect(plateSets.map((set) => set.id)).toEqual(['bot-1', 'bot-1']);
    expect(plateSets[0]?.input === plateSets[1]?.input).toBe(true);

    const input = plateSets[1]?.input as unknown as {
      anchor: Object3D;
      health: number;
      opacity: number;
      team: number;
      text: string;
    };

    expect(input.health).toBe(0.5);
    expect(input.text).toBe('Renamed');
    expect(input.team).toBe(1);
    expect(input.opacity).toBe(1);
    expect(input.anchor === driver.holderOf(1)).toBe(true);
  });

  test('a projectile or an item has no plate', () => {
    const { driver, plateSets } = setup();

    driver.place(
      snapshotOf(1, [entityOf(1, 'projectile'), entityOf(2, 'item')])
    );
    expect(plateSets).toHaveLength(0);
  });

  test('a plate-name override applies to its bot in a development build only', () => {
    const dev = setup({ dev: true });

    dev.driver.setPlateName(1, 'Override');
    dev.driver.place(snapshotOf(1, [entityOf(1, 'bot'), entityOf(2, 'bot')]));
    expect(dev.plateSets.map((set) => set.input.text)).toEqual([
      'Override',
      'Bot (2)'
    ]);
    dev.driver.setPlateName(1, null);
    dev.driver.place(snapshotOf(2, [entityOf(1, 'bot')]));
    expect(dev.plateSets.at(-1)?.input.text).toBe('Bot (1)');

    const production = setup({ dev: false });

    production.driver.setPlateName(1, 'Override');
    production.driver.place(snapshotOf(1, [entityOf(1, 'bot')]));
    expect(production.plateSets[0]?.input.text).toBe('Bot (1)');
  });

  test('the scene reaches the plates through the capability: the driver imports nothing from the shell', () => {
    expect(SOURCE).not.toMatch(/from '[./]*\/?shell\//u);
    expect(SOURCE).not.toMatch(/\bimport\.meta\b/u);
    expect(SOURCE).not.toMatch(/\blocation\.|URLSearchParams|\bhistory\./u);
  });
});

describe('the disposer', () => {
  test('releases every entity once and frees the loaded shapes', async () => {
    const { driver, events, itemLoad, weaponLoads } = setup({ effects: true });
    let itemDisposed = 0;
    let weaponDisposed = 0;

    driver.place(
      snapshotOf(1, [
        entityOf(1, 'bot', { mountedWeapon: 'SingleCannon' }),
        entityOf(2, 'projectile'),
        entityOf(3, 'item')
      ])
    );
    itemLoad.resolve({
      /** Fake. */
      create: () => ({
        holder: new Group(),
        mixer: new AnimationMixer(new Group()),
        sampler: {
          /** Fake. */
          apply: () => undefined,
          duration: 1
        }
      }),
      /** Fake. */
      dispose: () => {
        itemDisposed += 1;
      }
    });
    [...weaponLoads.values()][0]?.resolve({
      /** Fake. */
      dispose: () => {
        weaponDisposed += 1;
      }
    } as unknown as WeaponModel);
    await Promise.resolve();
    await Promise.resolve();
    events.length = 0;

    driver.dispose();
    driver.dispose();

    expect(events.filter((name) => name === 'shadow.release')).toHaveLength(1);
    expect(events.filter((name) => name === 'shape.release')).toHaveLength(1);
    expect(
      events.filter((name) => name === 'lighting.unregister')
    ).toHaveLength(3);
    expect(driver.entities.size).toBe(0);
    expect(itemDisposed).toBe(1);
    expect(weaponDisposed).toBe(1);
  });

  test('a load still running when it is disposed frees its model on arrival, not into the map', async () => {
    const { driver, itemLoad, weaponLoads } = setup();
    let itemDisposed = 0;
    let weaponDisposed = 0;

    driver.place(
      snapshotOf(1, [
        entityOf(1, 'bot', { mountedWeapon: 'SingleCannon' }),
        entityOf(3, 'item')
      ])
    );
    driver.dispose();
    itemLoad.resolve({
      /** Fake. */
      create: () => ({
        holder: new Group(),
        mixer: undefined,
        sampler: undefined
      }),
      /** Fake. */
      dispose: () => {
        itemDisposed += 1;
      }
    });
    [...weaponLoads.values()][0]?.resolve({
      /** Fake. */
      dispose: () => {
        weaponDisposed += 1;
      }
    } as unknown as WeaponModel);
    await Promise.resolve();
    await Promise.resolve();

    expect(itemDisposed).toBe(1);
    expect(weaponDisposed).toBe(1);
    expect(driver.weaponShape('SingleCannon')).toBeUndefined();
  });

  // T-552: a restart parks the bots, and the restarted match takes their views back instead of building new ones.
  test('after a restart (clear) the entity count is back to baseline and the new match takes the parked views back', () => {
    const { driver, holders } = setup();

    driver.place(snapshotOf(1, [entityOf(1, 'bot')]));
    driver.clear();
    expect(driver.entities.size).toBe(0);
    expect(holders[0]?.parent).toBeNull();
    driver.place(snapshotOf(1, [entityOf(1, 'bot')]));
    expect(driver.entities.size).toBe(1);
    expect(holders).toHaveLength(1);
  });

  // T-552: each restarted bot takes back the view it had, so its detail levels' render objects already exist.
  test('after a restart each bot, made in the same order, takes back its own view', () => {
    const { driver } = setup();

    driver.place(snapshotOf(1, [entityOf(1, 'bot'), entityOf(2, 'bot')]));
    const first = [driver.holderOf(1), driver.holderOf(2)];

    driver.clear();
    driver.place(snapshotOf(1, [entityOf(1, 'bot'), entityOf(2, 'bot')]));
    expect([driver.holderOf(1), driver.holderOf(2)]).toEqual(first);
  });
});

// spec: docs/specs/game/engine/pools.md#rules
describe('the projectile and item view pools', () => {
  test('the views are built with the pool, sized at the peak, and a spawn builds none', () => {
    const { balls, driver } = setup({ peaks: { items: 3, projectiles: 2 } });

    expect(balls).toHaveLength(2);
    expect(driver.pools()).toEqual({
      items: { idle: 3, out: 0, size: 3 },
      projectiles: { idle: 2, out: 0, size: 2 },
      shapes: { idle: 0, out: 0, size: 0 }
    });
    driver.place(
      snapshotOf(1, [
        entityOf(1, 'projectile'),
        entityOf(2, 'projectile'),
        entityOf(3, 'item')
      ])
    );
    expect(balls).toHaveLength(2);
    expect(driver.pools()).toEqual({
      items: { idle: 2, out: 1, size: 3 },
      projectiles: { idle: 0, out: 2, size: 2 },
      shapes: { idle: 0, out: 0, size: 0 }
    });
  });

  test('with the effects the shape pool is built with the pool, sized at the projectile peak, before any projectile appears', () => {
    const { driver } = setup({
      effects: true,
      peaks: { items: 1, projectiles: 2 }
    });

    expect(driver.pools().shapes).toEqual({ idle: 2, out: 0, size: 2 });
  });

  test('a view is taken when the entity appears and given back when it disappears, once', () => {
    const { driver } = setup({ peaks: { items: 1, projectiles: 1 } });

    driver.place(
      snapshotOf(1, [entityOf(1, 'projectile'), entityOf(2, 'item')])
    );
    driver.place(
      snapshotOf(2, [entityOf(1, 'projectile'), entityOf(2, 'item')])
    );
    expect(driver.pools().projectiles.out).toBe(1);
    expect(driver.pools().items.out).toBe(1);
    driver.place(snapshotOf(3, [entityOf(2, 'item')]));
    expect(driver.pools().projectiles).toEqual({ idle: 1, out: 0, size: 1 });
    expect(driver.pools().items.out).toBe(1);
    driver.place(snapshotOf(4, []));
    expect(driver.pools().items).toEqual({ idle: 1, out: 0, size: 1 });
  });

  test('the view a disappeared projectile gave back is the next one taken, and a bot takes none', () => {
    const { driver } = setup({ peaks: { items: 1, projectiles: 2 } });

    driver.place(
      snapshotOf(1, [entityOf(1, 'projectile'), entityOf(2, 'bot')])
    );
    const first = driver.entities.get(1)?.holder;

    driver.place(snapshotOf(2, [entityOf(2, 'bot')]));
    driver.place(
      snapshotOf(3, [entityOf(2, 'bot'), entityOf(3, 'projectile')])
    );
    expect(driver.entities.get(3)?.holder).toBe(first);
    expect(driver.pools().projectiles).toEqual({ idle: 1, out: 1, size: 2 });
    expect(driver.entities.get(2)?.pool).toBeUndefined();
  });

  test('a reused projectile view is a fresh one: shown, at the origin, turned to nothing, clear shadow flags, and an effects-shape view has no ball', () => {
    const { balls, driver, registerStates } = setup({
      effects: true,
      peaks: { items: 1, projectiles: 1 }
    });
    /** The state of a fresh holder. */
    const clean = (children: number) => ({
      children,
      rotationY: 0,
      visible: true,
      x: 0,
      y: 0,
      z: 0
    });
    const ball = balls[0];

    if (ball === undefined) {
      throw new Error('the pool built no ball');
    }

    // Each dirty use: placed away from the origin and hidden (dead); the lighting sets the shadow flags.
    driver.place(
      snapshotOf(1, [
        entityOf(1, 'projectile', { defId: 'Other', life: 'dead' })
      ])
    );
    ball.castShadow = true;
    ball.receiveShadow = true;
    driver.place(snapshotOf(2, []));
    driver.place(
      snapshotOf(3, [entityOf(1, 'projectile', { defId: 'Other' })])
    );
    expect(ball.castShadow).toBe(false);
    expect(ball.receiveShadow).toBe(false);
    driver.place(snapshotOf(4, []));
    driver.place(snapshotOf(5, [entityOf(1, 'projectile', { life: 'dead' })]));
    driver.place(snapshotOf(6, []));
    driver.place(snapshotOf(7, [entityOf(1, 'projectile')]));

    // Captured at the lighting registration, before `place` writes the entity's own state.
    expect(registerStates).toEqual([clean(1), clean(1), clean(0), clean(0)]);
    // The ball views and the shape views are separate pools: no ball came or went at a spawn.
    expect(balls).toHaveLength(1);
    expect(driver.pools().shapes).toEqual({ idle: 0, out: 1, size: 1 });
  });

  test('a reused item view is empty: the old entity model left with it', async () => {
    const { driver, itemLoad, registerStates } = setup({
      peaks: { items: 1, projectiles: 1 }
    });

    let dressingDisposed = 0;

    itemLoad.resolve({
      /** Fake: a model whose one mesh counts the renderer's release. */
      create: () => {
        const holder = new Group();
        const dressing = new Mesh();

        dressing.addEventListener('dispose', () => {
          dressingDisposed += 1;
        });
        holder.add(dressing);

        return { holder, mixer: undefined, sampler: undefined };
      },
      /** Fake. */
      dispose: () => undefined
    });
    driver.place(snapshotOf(1, [entityOf(1, 'item', { opacity: 0 })]));
    await Promise.resolve();
    await Promise.resolve();
    expect(driver.entities.get(1)?.holder.children).toHaveLength(1);
    driver.place(snapshotOf(2, []));
    // The meshes are released while the dressing is still on the holder, then the view is reset (empties it).
    expect(dressingDisposed).toBe(1);
    driver.place(snapshotOf(3, [entityOf(2, 'item')]));
    expect(registerStates[1]).toEqual({
      children: 0,
      rotationY: 0,
      visible: true,
      x: 0,
      y: 0,
      z: 0
    });
    expect(driver.entities.get(2)?.holder.children).toHaveLength(1);
    expect(driver.entities.get(2)?.holder.userData.fieldItem).toBe(true);
  });

  test('a pool that grows past its peak logs once with its name, and returns to its size when the views are home', () => {
    const { driver, growthLog } = setup({
      peaks: { items: 1, projectiles: 1 }
    });

    driver.place(
      snapshotOf(1, [
        entityOf(1, 'projectile'),
        entityOf(2, 'projectile'),
        entityOf(3, 'projectile')
      ])
    );
    expect(growthLog).toHaveLength(1);
    expect(growthLog[0]).toContain('projectile views');
    expect(driver.pools().projectiles.size).toBe(3);
    driver.place(snapshotOf(2, []));
    expect(driver.pools().projectiles).toEqual({ idle: 1, out: 0, size: 1 });
  });

  test('an item pool that grew returns to its size once its views are home', () => {
    const { driver, growthLog } = setup({
      peaks: { items: 1, projectiles: 1 }
    });

    driver.place(snapshotOf(1, [entityOf(1, 'item'), entityOf(2, 'item')]));
    expect(growthLog).toHaveLength(1);
    expect(growthLog[0]).toContain('item views');
    expect(driver.pools().items.size).toBe(2);
    driver.place(snapshotOf(2, []));
    expect(driver.pools().items).toEqual({ idle: 1, out: 0, size: 1 });
  });

  test('every pooled holder is a fog origin, the first time and after reuse', () => {
    const { driver } = setup({ peaks: { items: 1, projectiles: 1 } });

    for (const tick of [1, 3]) {
      driver.place(
        snapshotOf(tick, [entityOf(1, 'projectile'), entityOf(2, 'item')])
      );
      expect(driver.entities.get(1)?.holder.userData.fogOrigin).toBe(true);
      expect(driver.entities.get(2)?.holder.userData.fogOrigin).toBe(true);
      driver.place(snapshotOf(tick + 1, []));
    }
  });

  test('a restart (clear) puts both pools back at their baseline', () => {
    const { driver } = setup({ peaks: { items: 2, projectiles: 2 } });
    const baseline = driver.pools();

    driver.place(
      snapshotOf(1, [
        entityOf(1, 'projectile'),
        entityOf(2, 'projectile'),
        entityOf(3, 'projectile'),
        entityOf(4, 'item')
      ])
    );
    expect(driver.pools()).not.toEqual(baseline);
    driver.clear();
    expect(driver.pools()).toEqual(baseline);
    driver.place(snapshotOf(1, [entityOf(1, 'projectile')]));
    driver.clear();
    expect(driver.pools()).toEqual(baseline);
  });

  test('the disposer frees every view, idle and out, and the pools refuse use afterwards', () => {
    const { driver } = setup({
      effects: true,
      peaks: { items: 2, projectiles: 2 }
    });

    driver.place(
      snapshotOf(1, [entityOf(1, 'projectile'), entityOf(2, 'item')])
    );
    driver.dispose();
    expect(driver.pools()).toEqual({
      items: { idle: 0, out: 0, size: 0 },
      projectiles: { idle: 0, out: 0, size: 0 },
      shapes: { idle: 0, out: 0, size: 0 }
    });
    expect(() => {
      driver.place(snapshotOf(2, [entityOf(3, 'projectile')]));
    }).toThrow();
  });
});

// spec: docs/specs/game/scenes/match.md#the-driver
describe('inFlightPeaks', () => {
  test('items from fieldItems.maxItems, projectiles from the largest numProjectiles, and 0 for what the content lacks', () => {
    expect(
      inFlightPeaks({
        fieldItems: { maxItems: 4 },
        weapons: {
          A: { image: { numProjectiles: 1 } },
          B: { image: { numProjectiles: 22 } },
          C: { image: { numProjectiles: 2 } },
          D: {}
        }
      })
    ).toEqual({ items: 4, projectiles: 22 });
    expect(inFlightPeaks({})).toEqual({ items: 0, projectiles: 0 });
    expect(inFlightPeaks(null)).toEqual({ items: 0, projectiles: 0 });
  });

  test('the full registry uses four field items and the VulcanGun’s 22-shot volley (vulcangun.cs:262)', () => {
    const content: unknown = JSON.parse(
      readFileSync(
        join(
          import.meta.dir,
          '../../../../../packages/game-schema/fixtures/content.mvp.json'
        ),
        'utf8'
      )
    );

    expect(inFlightPeaks(content)).toEqual({ items: 4, projectiles: 22 });
  });
});

describe('non-effects projectile shapes', () => {
  test('preloads and renders cannon projectile shapes with flight orientation, animation and clean disposal', async () => {
    const requested: string[] = [];
    const placed: {
      forward: readonly [number, number, number];
      position: readonly [number, number, number];
    }[] = [];
    const advanced: number[] = [];
    let resets = 0;
    let disposed = 0;
    const { driver, scene, weaponLoads } = setup();
    const projectileModel = {
      /** Fake pooled projectile instance. */
      create: () => {
        const holder = new Group();

        return {
          /** Records animation advance. */
          advance: (seconds: number) => {
            advanced.push(seconds);
          },
          holder,
          model: new Group(),
          /** Records flight placement. */
          place: (
            position: readonly [number, number, number],
            forward: readonly [number, number, number]
          ) => {
            placed.push({ forward: [...forward], position: [...position] });
          },
          /** Records reset on spawn and release. */
          reset: () => {
            resets += 1;
          }
        };
      },
      /** Records disposal. */
      dispose: () => {
        disposed += 1;
      },
      /** Reports no meshes. */
      meshCount: () => 0
    };

    // Build a driver with the optional `projectile` loader wired.
    const projectileLoads = new Map<
      string,
      ReturnType<typeof deferred<typeof projectileModel>>
    >();
    const customDriver = createMatchDriver({
      /** Fake ball. */
      ball: () => new Mesh(),
      bots: {
        /** Fake animator. */
        animate: () => ({
          /** Fake active state. */
          active: () => ({}) as never,
          /** Fake node matrices. */
          nodes: () => ({ bot: {}, weapon: null }),
          /** Fake pin. */
          pin: () => undefined,
          /** Fake cell sync. */
          syncFromCells: () => undefined,
          /** Fake update. */
          updateFrom: () => undefined
        }),
        /** Fake bot. */
        create: () => {
          const holder = new Group();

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
      effects: undefined,
      effectWeapon: 'SingleCannon',
      labels: {
        /** Fake label add. */
        add: () => undefined,
        /** Fake label remove. */
        remove: () => undefined
      },
      lighting: {
        /** Fake lighting register. */
        register: () => undefined,
        /** Fake lighting unregister. */
        unregister: () => undefined
      },
      loaders: {
        /** Fake item loader. */
        item: () => new Promise(() => undefined),
        /** Fake projectile loader. */
        projectile: (url) => {
          requested.push(url);
          const load = deferred<typeof projectileModel>();

          projectileLoads.set(url, load);

          return load.promise;
        },
        /** Fake weapon loader. */
        weapon: (url) => {
          const load = deferred<WeaponModel>();

          weaponLoads.set(url, load);

          return load.promise;
        }
      },
      maxRenderDpr: 1.5,
      peaks: { items: 1, projectiles: 2 },
      plates: {
        /** Fake plate remove. */
        remove: () => undefined,
        /** Fake plate set. */
        set: () => undefined
      },
      scene,
      /** Shadow header of the selected test model. */
      shadowBounds: () => undefined,
      shadows: undefined,
      weaponsAvailable: true
    });

    // Mounting DualCannonG2 preloads its projectile shape.
    customDriver.weaponModelFor('DualCannonG2');
    expect(requested).toEqual([
      '/__dev/weapons/dualcannon_g2/projectile.ktx2.glb'
    ]);

    projectileLoads
      .get('/__dev/weapons/dualcannon_g2/projectile.ktx2.glb')
      ?.resolve(projectileModel);
    await Promise.resolve();
    await Promise.resolve();

    // Spawning a DualCannonG2 projectile acquires the loaded projectile shape, not the plain ball.
    customDriver.place(
      snapshotOf(1, [
        entityOf(10, 'projectile', {
          curr: { pitch: 0.25, position: [1, 2, 3], yaw: 0 },
          defId: 'DualCannonG2',
          prev: { pitch: 0.25, position: [1, 2, 3], yaw: 0 }
        })
      ])
    );
    expect(customDriver.entities.get(10)?.shape).toBeDefined();
    expect(placed).toHaveLength(1);
    expect(placed[0]?.position).toEqual([1, 2, 3]);

    customDriver.stepTime.seconds = 0.016;
    customDriver.step();
    expect(advanced).toEqual([0.016]);

    // Dropping the projectile returns it to the pool; disposing frees the template.
    customDriver.place(snapshotOf(2, []));
    expect(resets).toBeGreaterThanOrEqual(2);
    customDriver.weaponModelFor('SubFlakCannon');
    const childUrl = '/__dev/weapons/flakcannon_g2/subprojectile.ktx2.glb';
    expect(requested).toContain(childUrl);
    const children = Array.from({ length: 8 }, (_, i) =>
      entityOf(20 + i, 'projectile', { defId: 'SubFlakCannonSubProjectile' })
    );
    customDriver.place(snapshotOf(3, children));
    expect(customDriver.entities.get(20)?.shape).toBeUndefined();
    projectileLoads.get(childUrl)?.resolve(projectileModel);
    await Promise.resolve();
    customDriver.place(snapshotOf(4, children));
    for (const child of children) {
      expect(customDriver.entities.get(child.id)?.shape).toBeDefined();
    }
    customDriver.dispose();
    expect(disposed).toBe(2);
    driver.dispose();
  });
});

// spec: docs/specs/game/scenes/match.md#correction-smoothing
describe('rollback correction smoothing (T-516)', () => {
  test('a rollback at the drawn tick keeps the holder in place, and the step fades the offset', () => {
    const { driver, holders } = setup();

    // Tick 5 drawn half way from x 2 to x 4: x 3.
    driver.place(snapshotOf(5, [entityOf(1, 'bot', {}, 4)]));
    expect(holders[0]?.position.x).toBeCloseTo(3, 12);
    // A rollback moves tick 5 back by 1 (x 1 to 3, drawn at 2): the holder stays at 3.
    driver.place(snapshotOf(5, [entityOf(1, 'bot', {}, 3)]));
    expect(holders[0]?.position.x).toBeCloseTo(3, 12);
    // One tau later the offset of 1 is e^-1.
    driver.stepTime.seconds = 0.1;
    driver.step();
    driver.place(snapshotOf(5, [entityOf(1, 'bot', {}, 3)]));
    expect(holders[0]?.position.x).toBeCloseTo(2 + Math.exp(-1), 12);
  });

  // T-552: the warm-up stage's zero-time step leaves the correction and the frame's step time as they were.
  test('a still step advances nothing and keeps the step time', () => {
    const { driver, holders } = setup();

    driver.place(snapshotOf(5, [entityOf(1, 'bot', {}, 4)]));
    driver.place(snapshotOf(5, [entityOf(1, 'bot', {}, 3)]));
    driver.stepTime.seconds = 0.1;
    driver.stepStill();
    expect(driver.stepTime.seconds).toBe(0.1);
    driver.place(snapshotOf(5, [entityOf(1, 'bot', {}, 3)]));
    expect(holders[0]?.position.x).toBeCloseTo(3, 12);
  });

  test('without a rollback the next tick draws the plain blend', () => {
    const { driver, holders } = setup();

    driver.place(snapshotOf(5, [entityOf(1, 'bot', {}, 4)]));
    // Tick 6: prev is tick 5's curr (x 4), so nothing was corrected.
    driver.place(
      snapshotOf(6, [
        entityOf(
          1,
          'bot',
          { prev: { pitch: 0.5, position: [4, 6, 8], yaw: 1 } },
          6
        )
      ])
    );
    expect(holders[0]?.position.x).toBeCloseTo(5, 12);
  });
});
