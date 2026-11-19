// The match's teardowns (T-393): `dispose` releases in the order the match was built, last the world; a failed boot
// releases what it built last built first. Deleting or reordering a release fails a test here.
// spec: docs/specs/game/scenes/match.md#the-scene
import { describe, expect, test } from 'bun:test';

import {
  createDispose,
  createFailBoot,
  type DisposeParts
} from './teardown.ts';

/** A part whose release logs its name. */
const part = (calls: string[], name: string) => ({
  /** Logs the release. */
  dispose: () => {
    calls.push(name);
  }
});

describe('dispose', () => {
  /** Disposes a match whose parts log into one list; `bare` leaves out the optional parts. */
  const run = (bare = false) => {
    const calls: string[] = [];
    const parts: DisposeParts = {
      /** Logs. */
      detach: () => {
        calls.push('detach');
      },
      driver: part(calls, 'driver'),
      hud: part(calls, 'hud'),
      inspector: bare ? undefined : part(calls, 'inspector'),
      matchEffects: part(calls, 'effects'),
      matchNet: part(calls, 'net'),
      projectile: part(calls, 'projectile'),
      rig: part(calls, 'rig'),
      simLoop: part(calls, 'simLoop'),
      sound: part(calls, 'sound'),
      /** Logs. */
      stopMatch: () => {
        calls.push('stopMatch');
      },
      uniformTracker: bare ? undefined : part(calls, 'uniforms'),
      world: part(calls, 'world')
    };

    createDispose(parts)();

    return calls;
  };

  test('releases the rig, the net, the sim loop, the listeners, the match, then the driver, HUD, sound, Inspector and effects, the world last of the match, then the ball and the uniform tracker', () => {
    expect(run()).toEqual([
      'rig',
      'net',
      'simLoop',
      'detach',
      'stopMatch',
      'driver',
      'hud',
      'sound',
      'inspector',
      'effects',
      'world',
      'projectile',
      'uniforms'
    ]);
  });

  test('a match without an Inspector or a tracker releases the rest', () => {
    expect(run(true)).toEqual([
      'rig',
      'net',
      'simLoop',
      'detach',
      'stopMatch',
      'driver',
      'hud',
      'sound',
      'effects',
      'world',
      'projectile'
    ]);
  });
});

describe('a failed boot', () => {
  test('releases the built resources last built first, then the tracker, the HUD, the world and the Inspector, and returns the failure', () => {
    const calls: string[] = [];
    const built = [
      () => calls.push('first'),
      () => calls.push('second'),
      () => calls.push('third')
    ];
    const failure = new Error('x');
    const fail = createFailBoot({
      built,
      hud: part(calls, 'hud'),
      inspector: part(calls, 'inspector'),
      uniformTracker: part(calls, 'uniforms'),
      world: part(calls, 'world')
    });

    expect(fail(failure)).toBe(failure);
    expect(calls).toEqual([
      'third',
      'second',
      'first',
      'uniforms',
      'hud',
      'world',
      'inspector'
    ]);
    expect(built).toHaveLength(0);
  });

  test('a boot that failed before the HUD and the world exist releases what it has', () => {
    const calls: string[] = [];
    const fail = createFailBoot({
      built: [],
      inspector: undefined,
      uniformTracker: part(calls, 'uniforms')
    });

    fail(new Error('x'));

    expect(calls).toEqual(['uniforms']);
  });
});
