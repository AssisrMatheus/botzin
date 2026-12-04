// The match's frame (T-393): the order of one loop frame and of the draw it ends with, what the pause, the manual clock
// and a networked match skip, the clamp on the frame's delta, and the world emitters' wind. Fakes record the calls;
// deleting or reordering a line of the module fails a test here.
// spec: docs/specs/game/scenes/match.md#the-scene
import { describe, expect, test } from 'bun:test';
import { Object3D } from 'three/webgpu';

import type { FrameInfo } from '../../engine/loop.ts';
import type { FrameDeps, MatchCells } from './frame.ts';

import { FRAME_DELTA_S, FRAME_ELAPSED_S } from '../../engine/loop.ts';
import { animationSeconds } from '../../render-kit/world/water-clock.ts';
import { createControlEye } from './control-eye.ts';
import { createMatchFrame } from './frame.ts';
import { MAX_FRAME_MS } from './sim/sim-loop.ts';

type Options = {
  readonly cannonAdditive?: boolean;
  readonly emitters?: boolean;
  readonly local?: boolean;
  readonly manualClock?: boolean;
  /** Whether the sim loop has no driver yet, so no fed-time cell. */
  readonly noFedCell?: boolean;
  readonly paused?: boolean;
  readonly profile?: boolean;
  readonly snapshot?: boolean;
};

/** The snapshot every draw is given. */
const SNAPSHOT = {
  camera: { follow: undefined },
  hud: { windDirection: [1, 2, 3], windSpeed: 2 },
  tick: 41
};

/** A frame over fakes that log into one list. */
const make = (options: Options = {}) => {
  const calls: string[] = [];
  const winds: number[][] = [];
  const cells = {
    cannonAdditive: options.cannonAdditive === true,
    clock: { deltaMs: -1, seconds: -1 },
    paused: options.paused === true,
    viewport: { viewport: true },
    worldEmitters:
      options.emitters === true
        ? {
            /** Whether an emitter is alive. */
            additiveAlive: () => false,
            /** Logs the wind the emitters draw with. */
            render: (frame: { wind: number[] }) => {
              calls.push('emitters.render');
              winds.push([...frame.wind]);
            }
          }
        : undefined
  } as unknown as MatchCells;
  const fedMs = new Float64Array([4000]);
  const time = { deltaMs: 0 };
  const stepTime = { seconds: 0 };
  /** The const handler of this fake or option. */
  const log = (name: string) => () => {
    calls.push(name);
  };
  const deps = {
    camera: { camera: true },
    cells,
    driver: {
      /** The holder of handler of this fake or option. */
      holderOf: () => undefined,
      /** Logs the snapshot. */
      place: (snapshot: unknown) => {
        calls.push(`place ${String(snapshot === SNAPSHOT)}`);
      },
      step: log('driver.step'),
      stepTime
    },
    effects: { render: log('effects.render') },
    hud: {
      render: log('hud.render'),
      update: log('hud.update'),
      updateAid: log('hud.updateAid')
    },
    lightning: {
      /** Logs the clock, the tick and the camera it is drawn at. */
      updateFrom: (
        clock: { readonly seconds: number },
        tick: number,
        camera: unknown
      ) => {
        calls.push(
          `lightning ${String(clock.seconds)} ${String(tick)} ${typeof camera}`
        );
      }
    },
    local: options.local !== false,
    manualClock: options.manualClock === true,
    matchEffects: {
      /** Logs the slice and whether it got the latest snapshot. */
      advanceFrom: (clock: { readonly deltaMs: number }, snapshot: unknown) => {
        calls.push(
          `effects.advance ${String(clock.deltaMs)} ${String(snapshot === SNAPSHOT)}`
        );
      }
    },
    pipeline: {
      render: log('pipeline.render'),
      /** Logs the additive state. */
      setAdditiveActive: (active: boolean) => {
        calls.push(`additive ${String(active)}`);
      },
      skyFrame: { seconds: 0, windSpeed: 0, windX: 0, windY: 0 }
    },
    profile:
      options.profile === true
        ? {
            renderEnd: log('profile.renderEnd'),
            /** Logs. */
            renderStart: () => {
              calls.push('profile.renderStart');

              return 7;
            },
            simEnd: log('profile.simEnd'),
            simStart: log('profile.simStart')
          }
        : undefined,
    /** The ray t handler of this fake or option. */
    rayT: () => -1,
    /** The render width handler of this fake or option. */
    renderWidth: () => 640,
    rig: {
      applied: { horizontal: 1.5 },
      frame: log('rig.frame'),
      /** Logs. */
      update: () => {
        calls.push('rig.update');
      }
    },
    simLoop: {
      /** Logs the slice the loop was given. */
      advance: () => {
        calls.push(`sim.advance ${String(time.deltaMs)}`);
      },
      /** The fed ms handler of this fake or option. */
      fedMs: () => (options.noFedCell === true ? undefined : fedMs),
      /** The latest snapshot, when the test has one. */
      latest: () => (options.snapshot === false ? undefined : SNAPSHOT),
      recordAlpha: log('sim.recordAlpha'),
      time
    },
    sound: { drain: log('sound.drain') },
    world: {
      finish: log('world.finish'),
      syncFilter: log('world.syncFilter'),
      /** Logs the viewport and the horizontal field of view it got. */
      updateFrom: (
        _snapshot: unknown,
        _view: unknown,
        viewport: unknown,
        applied: { readonly horizontal: number }
      ) => {
        calls.push(
          `world.update ${String(viewport === cells.viewport)} ${String(applied.horizontal)}`
        );
      }
    }
  } as unknown as FrameDeps;
  const built = createMatchFrame(deps);

  return { built, calls, cells, stepTime, time, winds };
};

/** A loop frame with `deltaMs` since the last and `elapsedMs` since the start. */
const info = (deltaMs: number, elapsedMs: number): FrameInfo => {
  const time = new Float64Array(2);

  time[FRAME_DELTA_S] = deltaMs / 1000;
  time[FRAME_ELAPSED_S] = elapsedMs / 1000;

  return { deltaS: 0, elapsedS: 0, frame: 1, time };
};

/** What a draw that presents calls, in order, with the water clock at `seconds`. */
const drawn = (seconds: number) => [
  'place true',
  'effects.render',
  'hud.updateAid',
  'rig.frame',
  'world.update true 1.5',
  `lightning ${String(seconds)} 41 object`,
  'world.syncFilter',
  'hud.update',
  'world.finish',
  'sound.drain',
  'hud.render',
  'pipeline.render'
];
const DRAWN = drawn(-1);

describe('draw', () => {
  test('places the objects, frames the camera, updates the world, the strikes and the HUD, then draws the GUI over the render', () => {
    const { built, calls } = make();

    built.draw(SNAPSHOT as never);

    expect(calls).toEqual(DRAWN);
  });

  test('a capture (present false) stops before the GUI and the render', () => {
    const { built, calls } = make();

    built.draw(SNAPSHOT as never, false);

    expect(calls).toEqual(DRAWN.slice(0, -3));
  });

  test('the world emitters draw with the wind of the snapshot after the strikes, then the additive pass follows', () => {
    const { built, calls, winds } = make({ emitters: true });

    built.draw(SNAPSHOT as never);

    expect(winds).toEqual([[2, 4, 6]]);
    expect(calls.slice(5, 9)).toEqual([
      'lightning -1 41 object',
      'emitters.render',
      'additive false',
      'world.syncFilter'
    ]);
  });

  test('the additive pass stays on while the cannon has additive particles alive', () => {
    const { built, calls } = make({ cannonAdditive: true, emitters: true });

    built.draw(SNAPSHOT as never);

    expect(calls).toContain('additive true');
  });

  test('with no emitters, the additive pass is left to the cannon', () => {
    const { built, calls } = make();

    built.draw(SNAPSHOT as never);

    expect(calls.some((call) => call.startsWith('additive'))).toBe(false);
  });
});

describe('frame', () => {
  test('eases the camera first, then steps the fixed loop, the entities and the effects, then draws', () => {
    const { built, calls } = make();

    expect(built.frame(info(16, 1000))).toBe(true);

    expect(calls).toEqual([
      'rig.update',
      'sim.advance 16',
      'driver.step',
      'effects.advance 16 true',
      'sim.recordAlpha',
      ...drawn(1)
    ]);
  });

  // spec: docs/specs/game/engine/effects.md#time-and-randomness
  // T-400 (V13 FR3): `cells.clock.deltaMs` is written every frame before the effects read it, not only once.
  test('hands the effects each frame its own milliseconds, frame after frame', () => {
    const { built, calls } = make();

    built.frame(info(16, 1000));
    built.frame(info(40, 1040));

    expect(calls.filter((call) => call.startsWith('effects.advance'))).toEqual([
      'effects.advance 16 true',
      'effects.advance 40 true'
    ]);
  });

  test('hands the entity step the delta in seconds', () => {
    const { built, stepTime } = make();

    built.frame(info(40, 1000));

    expect(stepTime.seconds).toBeCloseTo(0.04, 9);
  });

  test('clamps a stall to MAX_FRAME_MS', () => {
    const { built, calls, time } = make();

    built.frame(info(5000, 9000));

    expect(time.deltaMs).toBe(MAX_FRAME_MS);
    expect(calls).toContain(`sim.advance ${String(MAX_FRAME_MS)}`);
    expect(calls).toContain(`effects.advance ${String(MAX_FRAME_MS)} true`);
  });

  test('a paused match draws without stepping anything', () => {
    const { built, calls } = make({ paused: true });

    built.frame(info(16, 1000));

    expect(calls).toEqual(['rig.update', 'sim.recordAlpha', ...drawn(1)]);
  });

  test('the manual clock steps nothing either, and the water clock reads the fed time', () => {
    const { built, calls, cells } = make({ manualClock: true });

    built.frame(info(16, 1000));

    expect(calls).toEqual(['rig.update', 'sim.recordAlpha', ...drawn(4)]);
    expect(cells.clock.seconds).toBe(animationSeconds(4000, true, 1000));
  });

  test('the manual clock reads 0 s while the sim loop has no driver', () => {
    const { built, cells } = make({ manualClock: true, noFedCell: true });

    built.frame(info(16, 1000));

    expect(cells.clock.seconds).toBe(0);
  });

  test('a networked match leaves the fixed loop to its own timer but still steps the entities and the effects', () => {
    const { built, calls } = make({ local: false });

    built.frame(info(16, 1000));

    expect(calls.slice(0, 4)).toEqual([
      'rig.update',
      'driver.step',
      'effects.advance 16 true',
      'sim.recordAlpha'
    ]);
    expect(calls.some((call) => call.startsWith('sim.advance'))).toBe(false);
  });

  test('the water clock is set from the loop time before anything is drawn', () => {
    const { built, cells } = make();

    built.frame(info(16, 1500));

    expect(cells.clock.seconds).toBe(animationSeconds(0, false, 1500));
  });

  test('with no snapshot yet nothing is drawn', () => {
    const { built, calls } = make({ snapshot: false });

    expect(built.frame(info(16, 1000))).toBe(false);

    expect(calls).toEqual([
      'rig.update',
      'sim.advance 16',
      'driver.step',
      'effects.advance 16 false'
    ]);
  });

  test('the profile marks bracket the sim step and the render, and the render end gets the submit time', () => {
    const { built, calls } = make({ profile: true });

    built.frame(info(16, 1000));

    expect(calls[1]).toBe('profile.simStart');
    expect(calls.indexOf('profile.simEnd')).toBe(
      calls.indexOf('effects.advance 16 true') + 1
    );
    expect(calls.indexOf('profile.renderStart')).toBe(
      calls.indexOf('sim.recordAlpha') + 1
    );
    expect(calls.at(-1)).toBe('profile.renderEnd');
  });
});

test('the cached control eye tracks animation, visual replacement and the followed bot', () => {
  const resolve = createControlEye();
  const holder = new Object3D();
  const eye = new Object3D();
  eye.name = 'Eye';
  holder.add(eye);
  expect(resolve(holder)).toBe(eye);
  holder.position.x = 5;
  eye.position.x = 2;
  expect(resolve(holder).matrixWorld.elements[12]).toBe(7);
  const other = new Object3D();
  expect(resolve(other)).toBe(other);
  holder.remove(eye);
  expect(resolve(holder)).toBe(holder);
  holder.add(eye);
  expect(resolve(holder)).toBe(eye);
});
