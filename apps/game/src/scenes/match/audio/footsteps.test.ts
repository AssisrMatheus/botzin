import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { BOT01_SEQUENCES } from '../../../render-kit/animation/body-animation.ts';
import {
  createFootstepTracker,
  FOOT_TRIGGERS,
  type FootTrigger,
  STATE_MASK,
  STATE_ON
} from './footsteps.ts';

const RUN = BOT01_SEQUENCES.indexOf('run');
const STRAFE_L = BOT01_SEQUENCES.indexOf('strafeL');
const ROOT = BOT01_SEQUENCES.indexOf('root');
/** One tick of the `run` thread: 0.032 s over its 1.4 s duration (`bot-animation.md`: Bot01's time scale is 1). */
const RUN_STEP = 0.032 / 1.4;

describe('footstep triggers of Bot01 (tge:ts/tsThread.cc activateTriggers)', () => {
  test('the sequences with foot triggers are run, back, strafeL and strafeR, by index', () => {
    expect(Object.keys(FOOT_TRIGGERS).map(Number)).toEqual(
      ['run', 'back', 'strafeL', 'strafeR'].map((name) =>
        BOT01_SEQUENCES.indexOf(name as 'run')
      )
    );
  });

  test('running makes one right step at 0.0238 and one left step at 0.5714 of each loop, and none otherwise', () => {
    const tracker = createFootstepTracker();
    const steps: { foot: string; tick: number }[] = [];
    let position = 0;

    // Two full loops of `run`, 1.4 s each: 88 ticks.
    for (let tick = 1; tick <= 88; tick += 1) {
      position = (position + RUN_STEP) % 1;
      const foot = tracker.step({
        bodyPosition: position,
        bodySequence: RUN,
        id: 1
      });

      if (foot !== undefined) {
        steps.push({ foot, tick });
      }
    }

    expect(steps.map(({ foot }) => foot)).toEqual([
      'right',
      'left',
      'right',
      'left'
    ]);
    // Right foot: the first tick whose position passed 0.0238 (tick 2: 0.0457); left foot at 0.57142818 (tick 25: 0.57142857, the trigger is the f32 just below 4/7).
    expect(steps.map(({ tick }) => tick)).toEqual([2, 25, 45, 69]);
  });

  test('a changed sequence restarts the thread at 0, an unknown or null sequence makes no step', () => {
    const tracker = createFootstepTracker();

    expect(
      tracker.step({ bodyPosition: 0.5, bodySequence: ROOT, id: 1 })
    ).toBeUndefined();
    expect(
      tracker.step({ bodyPosition: 0, bodySequence: null, id: 1 })
    ).toBeUndefined();
    // First sight of `run` at 0.05: the thread ran [0, 0.05), which holds the right-foot trigger at 0.0238.
    expect(tracker.step({ bodyPosition: 0.05, bodySequence: RUN, id: 1 })).toBe(
      'right'
    );
    // Back to root and into `run` again: restarts at 0.
    expect(
      tracker.step({ bodyPosition: 0, bodySequence: ROOT, id: 1 })
    ).toBeUndefined();
    expect(tracker.step({ bodyPosition: 0.03, bodySequence: RUN, id: 1 })).toBe(
      'right'
    );
  });

  test('two feet in one window step on consecutive ticks, left first (strafeL has both triggers within 0.04)', () => {
    const tracker = createFootstepTracker();

    // [0, 0.05) holds `on state 2` at 0 and `on state 1` at 0.04: the left bit is read first, the right one a tick later.
    expect(
      tracker.step({ bodyPosition: 0.05, bodySequence: STRAFE_L, id: 1 })
    ).toBe('left');
    expect(
      tracker.step({ bodyPosition: 0.1, bodySequence: STRAFE_L, id: 1 })
    ).toBe('right');
    expect(
      tracker.step({ bodyPosition: 0.15, bodySequence: STRAFE_L, id: 1 })
    ).toBeUndefined();
  });

  test('a bot is tracked on its own, and forgotten when it leaves the snapshot', () => {
    const tracker = createFootstepTracker();

    expect(tracker.step({ bodyPosition: 0.05, bodySequence: RUN, id: 1 })).toBe(
      'right'
    );
    expect(tracker.step({ bodyPosition: 0.05, bodySequence: RUN, id: 2 })).toBe(
      'right'
    );
    tracker.endTick();
    // The next tick sees bot 2 only: bot 1 is forgotten at its end.
    expect(
      tracker.step({ bodyPosition: 0.05, bodySequence: RUN, id: 2 })
    ).toBeUndefined();
    tracker.endTick();
    // Bot 1 is new again: its thread starts at 0.
    expect(tracker.step({ bodyPosition: 0.05, bodySequence: RUN, id: 1 })).toBe(
      'right'
    );
    // Bot 2 kept its position 0.05: [0.05, 0.1) holds no trigger.
    expect(
      tracker.step({ bodyPosition: 0.1, bodySequence: RUN, id: 2 })
    ).toBeUndefined();
    tracker.clear();
    expect(tracker.step({ bodyPosition: 0.05, bodySequence: RUN, id: 2 })).toBe(
      'right'
    );
  });
});

const GLB = join(
  import.meta.dir,
  '../../../../../../work/converted/data/shapes/player/bot01/player.glb'
);

describe.skipIf(!existsSync(GLB))(
  'the trigger table against the converted shape',
  () => {
    test('every sequence of the glb has the table row of its triggers, decoded with the engine masks', () => {
      const bytes = readFileSync(GLB);
      const length = bytes.readUInt32LE(12);
      const json = JSON.parse(bytes.subarray(20, 20 + length).toString()) as {
        animations: {
          extras: {
            dts: { triggers: { pos: number; state: number }[] };
          };
          name: string;
        }[];
      };

      for (const animation of json.animations) {
        const index = (BOT01_SEQUENCES as readonly string[]).indexOf(
          animation.name
        );
        const decoded: FootTrigger[] = animation.extras.dts.triggers.map(
          ({ pos, state }) => ({
            on: ((state >>> 0) & STATE_ON) !== 0,
            pos,
            state: ((state >>> 0) & STATE_MASK) as 1 | 2
          })
        );

        if (decoded.length === 0) {
          expect(FOOT_TRIGGERS[index]).toBeUndefined();
        } else {
          expect(FOOT_TRIGGERS[index]).toEqual(decoded);
        }
      }
    });
  }
);
