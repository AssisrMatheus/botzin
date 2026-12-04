// The warm-up stage (T-503): what the row holds for a roster, the order it is built, drawn and torn down in, and that
// teardown restores the camera, the pools, the render-side random state and the HUD whatever happens. Fakes record calls.
// spec: docs/specs/game/engine/shader-warm-up.md#the-stage
import { describe, expect, test } from 'bun:test';

import { createRandom } from '../../render-kit/effects/random.ts';
import {
  buildStage,
  rosterOf,
  runStage,
  STAGE_DRONES,
  STAGE_FADE,
  STAGE_FRAMES,
  type StageDeps,
  stageFraming
} from './warm-up-stage.ts';

/** The kinds of the events of a stage. */
const kinds = (setup: ReturnType<typeof buildStage>) =>
  setup.events.map((entry) => entry.event.kind);

describe('the roster', () => {
  test('is the distinct bot definitions and the union of the weapons, in first-seen order', () => {
    expect(
      rosterOf([
        { botDef: 'Bot01Shape', items: ['SingleCannon', 'AssaultPistol'] },
        { botDef: 'Bot02Shape', items: ['AssaultPistol', 'Shotgun'] },
        { botDef: 'Bot01Shape', items: ['SingleCannon'] }
      ])
    ).toEqual({
      botDefs: ['Bot01Shape', 'Bot02Shape'],
      weapons: ['SingleCannon', 'AssaultPistol', 'Shotgun']
    });
  });
});

describe('the row', () => {
  const roster = {
    botDefs: ['Bot01Shape', 'Bot02Shape'],
    weapons: ['SingleCannon', 'AssaultPistol', 'AssaultRifle']
  };

  test('holds one bot per distinct bot definition, and every weapon mounted on a bot', () => {
    const { snapshot } = buildStage(roster);
    const bots = snapshot.entities.filter(
      (entity) => entity.kind === 'bot' && entity.opacity === 1
    );

    expect(new Set(bots.map((bot) => bot.defId))).toEqual(
      new Set(roster.botDefs)
    );
    expect(new Set(bots.map((bot) => bot.mountedWeapon))).toEqual(
      new Set(roster.weapons)
    );
    expect(bots.length).toBe(3);
    // Separate places along the row.
    expect(new Set(bots.map((bot) => bot.curr.position[0])).size).toBe(3);
  });

  test('with as many weapons as definitions there is exactly one bot per definition', () => {
    const { snapshot } = buildStage({
      botDefs: ['A', 'B'],
      weapons: ['SingleCannon', 'AssaultPistol']
    });

    expect(
      snapshot.entities.filter(
        (entity) => entity.kind === 'bot' && entity.opacity === 1
      )
    ).toHaveLength(2);
  });

  // spec: docs/specs/game/engine/shader-warm-up.md#the-stage
  test('every opaque bot stands again half faded, with the same definition and weapon (T-505)', () => {
    const { snapshot } = buildStage(roster);
    const bots = snapshot.entities.filter((entity) => entity.kind === 'bot');
    const opaque = bots.filter((bot) => bot.opacity === 1);
    const faded = bots.filter((bot) => bot.opacity === STAGE_FADE);

    expect(STAGE_FADE).toBeGreaterThan(0);
    expect(STAGE_FADE).toBeLessThan(1);
    expect(faded.map((bot) => [bot.defId, bot.mountedWeapon])).toEqual(
      opaque.map((bot) => [bot.defId, bot.mountedWeapon])
    );
    expect(new Set(bots.map((bot) => bot.curr.position[0])).size).toBe(
      bots.length
    );
  });

  // spec: docs/specs/game/engine/shader-warm-up.md#the-stage
  test('places the first bot of each definition and its faded twin first, so both take a projected-shadow slot (T-552)', () => {
    const { snapshot } = buildStage(roster);
    const bots = snapshot.entities.filter((entity) => entity.kind === 'bot');

    expect(
      bots.slice(0, 4).map((bot) => [bot.defId, bot.opacity === 1])
    ).toEqual([
      ['Bot01Shape', true],
      ['Bot01Shape', false],
      ['Bot02Shape', true],
      ['Bot02Shape', false]
    ]);
    expect(bots).toHaveLength(6);
    // Every stage bot asks for each drone its definition mounts, so the drones compile and park with it.
    expect(bots.every((bot) => bot.droneMask === STAGE_DRONES)).toBe(true);
  });

  test('places the deployed shape of each roster weapon that has one, with the weapon id (T-505)', () => {
    const shapes = buildStage({
      ...roster,
      deployed: ['WallPistol']
    }).snapshot.entities.filter((entity) => entity.kind === 'staticShape');

    expect(shapes.map((shape) => shape.defId)).toEqual(['WallPistol']);
    expect(
      buildStage(roster).snapshot.entities.filter(
        (entity) => entity.kind === 'staticShape'
      )
    ).toHaveLength(0);
  });

  test('starts one teleport effect when the row has bots (T-505)', () => {
    const teleports = buildStage(roster).events.filter(
      (event) => event.event.kind === 'teleportEffect'
    );

    expect(teleports).toHaveLength(1);
    expect(
      buildStage({ botDefs: [], weapons: [] }).events.filter(
        (event) => event.event.kind === 'teleportEffect'
      )
    ).toHaveLength(0);
  });

  test('holds one projectile of each weapon in flight, so its trail starts', () => {
    const { snapshot } = buildStage(roster);
    const shots = snapshot.entities.filter(
      (entity) => entity.kind === 'projectile'
    );

    expect(shots.map((shot) => shot.defId)).toEqual(roster.weapons);
    for (const shot of shots) {
      expect(shot.prev.position).not.toEqual(shot.curr.position);
    }
  });

  test('starts each weapon explosion, each bot definition blow-up, the care package blow-up and one heal and one damage feedback', () => {
    const setup = buildStage(roster);
    const events = setup.events.map((entry) => entry.event);

    expect(
      events.flatMap((event) =>
        event.kind === 'explosion' ? [event.weaponId] : []
      )
    ).toEqual(roster.weapons);
    expect(kinds(setup).filter((kind) => kind === 'destroyed')).toHaveLength(2);
    expect(kinds(setup)).toContain('boobyTrapExploded');
    expect(
      events.flatMap((event) =>
        event.kind === 'combatFeedback' ? [event.feedback] : []
      )
    ).toEqual(['heal', 'damage']);
    // The care package item the blow-up names is in the row.
    const item = setup.snapshot.entities.find(
      (entity) => entity.kind === 'item'
    );
    const trap = events.find((event) => event.kind === 'boobyTrapExploded');

    expect(trap?.kind).toBe('boobyTrapExploded');
    expect(item?.id).toBeDefined();
    if (trap?.kind === 'boobyTrapExploded') {
      expect(trap.itemId).toBe(item?.id ?? -1);
    }
  });

  test('every event is confirmed (the HUD takes only those), the tick is never a sim tick and there is no followed bot', () => {
    const { events, snapshot } = buildStage(roster);

    expect(events.every((entry) => entry.confirmed)).toBe(true);
    expect(snapshot.tick).toBeLessThan(0);
    expect(snapshot.camera.follow).toBeNull();
    // T-504: negative entity ids never collide with real match entities (1..N) placed before the stage.
    expect(snapshot.entities.every((entity) => entity.id < 0)).toBe(true);
  });

  test('every blown-up bot is a bot of the row', () => {
    const { events, snapshot } = buildStage(roster);
    const ids = new Set(snapshot.entities.map((entity) => entity.id));

    for (const { event } of events) {
      if (event.kind === 'destroyed') expect(ids.has(event.botId)).toBe(true);
    }
  });

  test('the framing is the centre and width of the row', () => {
    const setup = buildStage(roster);
    const { center, width } = stageFraming(setup);

    expect(center[0]).toBeGreaterThan(0);
    expect(width).toBeGreaterThan(8);
  });
});

type Log = string[];

/** A stage over fakes that log into one list; `random` is the render-side generator the fake effects consume. */
const make = (
  options: { aborted?: boolean; noEffects?: boolean; spentAfter?: number } = {}
) => {
  const log: Log = [];
  const random = createRandom(777);
  let frames = 0;
  const controller = new AbortController();

  if (options.aborted === true) controller.abort();
  const deps: StageDeps = {
    /** The stage's piece, as a fake or the match's own. */
    camera: (center) => {
      log.push(`camera.frame ${String(center.length)}`);

      return () => {
        log.push('camera.restore');
      };
    },
    driver: {
      /** The shapes are loaded after one tick. */
      loaded: () => {
        log.push('driver.loaded');

        return Promise.resolve();
      },
      /** Places the row. */
      place: (snapshot) => {
        log.push(`driver.place ${String(snapshot.entities.length > 0)}`);
      },
      /** Steps the entities by zero seconds (the row's drones are placed and drawn, T-552). */
      stepStill: () => {
        log.push('driver.stepStill');
      }
    },
    effects: options.noEffects
      ? undefined
      : {
          /** Ages the effects. */
          advance: () => {
            log.push('effects.advance');
          },
          /** The pools return to the baseline. */
          end: () => {
            log.push('effects.end');
          },
          randomState: {
            /** Puts the generator back. */
            restore: (state) => {
              log.push('random.restore');
              random.reset(state);
            },
            /** The generator's state. */
            save: () => {
              log.push('random.save');

              return random.state();
            }
          },
          /** The events start effects that consume the generator. */
          start: () => {
            log.push('effects.start');
            random.randF();
            random.randF();
          }
        },
    /** One frame. */
    frame: () => {
      frames += 1;
      log.push('frame');
    },
    hud: {
      /** Removes the labels. */
      clearFeedback: () => {
        log.push('hud.clear');
      },
      /** Shows the labels. */
      feedback: () => {
        log.push('hud.feedback');
      }
    },
    /** The layers are shown for the frames inside. */
    reveal: (draw) => {
      log.push('reveal.in');
      draw();
      log.push('reveal.out');
    },
    /** The budget. */
    spent: () =>
      options.spentAfter !== undefined && frames >= options.spentAfter
  };

  return { deps, log, random, signal: controller.signal };
};

const ROSTER = { botDefs: ['Bot01Shape'], weapons: ['SingleCannon'] };

describe('running the stage', () => {
  test('places the row, waits for the shapes, places again, frames the camera, starts the effects and the labels, draws the frames and tears down', async () => {
    const { deps, log, signal } = make();

    await runStage(deps, ROSTER, signal);

    const frame = [
      'frame',
      'effects.advance',
      'driver.place true',
      'driver.stepStill'
    ];

    expect(log).toEqual([
      'random.save',
      'driver.place true',
      'driver.loaded',
      'driver.place true',
      'driver.stepStill',
      'camera.frame 3',
      'effects.start',
      'hud.feedback',
      'reveal.in',
      ...Array.from({ length: STAGE_FRAMES }, () => frame).flat(),
      'reveal.out',
      'hud.clear',
      'effects.end',
      'random.restore',
      'driver.place false',
      'camera.restore'
    ]);
  });

  // spec: docs/specs/game/engine/shader-warm-up.md#the-stage
  test('the teardown keeps the released meshes of a driver that can keep them, around the release only (T-552)', async () => {
    const { deps, log, signal } = make();

    await runStage(
      {
        ...deps,
        driver: {
          ...deps.driver,
          /** Records the keep switch. */
          keepReleased: (on) => {
            log.push(`driver.keep ${String(on)}`);
          }
        }
      },
      ROSTER,
      signal
    );

    expect(log.slice(-4)).toEqual([
      'driver.keep true',
      'driver.place false',
      'driver.keep false',
      'camera.restore'
    ]);
    // The placement already dropped the row; a clear would also free the views a driver parks for reuse.
    expect(log).not.toContain('driver.clear');
  });

  test('the render-side random state is what it was before the stage', async () => {
    const { deps, random, signal } = make();
    const before = random.state();

    await runStage(deps, ROSTER, signal);

    expect(random.state()).toBe(before);
  });

  test('works with no cannon effects (they did not load): the bots and the weapons are still drawn and removed', async () => {
    const { deps, log, signal } = make({ noEffects: true });

    await runStage(deps, ROSTER, signal);

    expect(log).toContain('frame');
    expect(log).not.toContain('effects.start');
    expect(log.slice(-2)).toEqual(['driver.place false', 'camera.restore']);
  });

  test('an aborted transition draws no frame and still leaves nothing behind', async () => {
    const { deps, log, signal } = make({ aborted: true });

    await runStage(deps, ROSTER, signal);

    expect(log).not.toContain('frame');
    expect(log).not.toContain('camera.frame 3');
    expect(log).toContain('driver.place false');
    expect(log).toContain('effects.end');
  });

  test('slow asset loading still submits the first real-target frame before teardown', async () => {
    const { deps, log, signal } = make({ spentAfter: 0 });

    await runStage(deps, ROSTER, signal);

    expect(log.filter((entry) => entry === 'frame')).toHaveLength(1);
    expect(log.at(-1)).toBe('camera.restore');
  });

  test('the spent budget stops the frames and still tears down', async () => {
    const { deps, log, signal } = make({ spentAfter: 2 });

    await runStage(deps, ROSTER, signal);

    expect(log.filter((entry) => entry === 'frame')).toHaveLength(2);
    expect(log.at(-1)).toBe('camera.restore');
  });

  test('a throwing frame still restores the camera, the pools, the random state, the HUD and the driver', async () => {
    const { deps, log, random, signal } = make();
    const before = random.state();
    const failing: StageDeps = {
      ...deps,
      /** Fails on the first frame. */
      frame: () => {
        throw new Error('draw failed');
      }
    };

    let failure = '';

    try {
      await runStage(failing, ROSTER, signal);
    } catch (error) {
      failure = String(error);
    }

    expect(failure).toContain('draw failed');

    expect(log).toContain('camera.restore');
    expect(log).toContain('effects.end');
    expect(log).toContain('hud.clear');
    expect(log).toContain('driver.place false');
    expect(random.state()).toBe(before);
  });

  test('touches only the pieces it is given: there is no sound among them, so no effect sound can start', async () => {
    const { deps, signal } = make();
    const touched: string[] = [];
    const watched = new Proxy(deps, {
      /** Records every piece read. */
      get: (target, key) => {
        touched.push(String(key));

        return Reflect.get(target, key) as unknown;
      }
    });

    await runStage(watched, ROSTER, signal);

    const allowed = [
      'camera',
      'driver',
      'effects',
      'frame',
      'hud',
      'reveal',
      'spent'
    ];

    expect(touched.filter((key) => !allowed.includes(key))).toEqual([]);
  });
});
