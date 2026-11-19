// The match's tick fan-out (T-393): the order a tick reaches the sound, the effects and the HUD, the event trail, the
// restart's clear order, and the stepped path's slices. Fakes record the calls; deleting or reordering a line of the
// module fails a test here.
// spec: docs/specs/game/scenes/match.md#the-scene
import { describe, expect, test } from 'bun:test';

import type { TickReport } from './sim/tick-driver.ts';

import { MAX_FRAME_MS } from './sim/sim-loop.ts';
import {
  createTickFanout,
  EVENT_TRAIL,
  type TickFanoutDeps
} from './tick-fanout.ts';

/** Builds a fan-out over fakes that log into one list. */
const make = (inspector = false) => {
  const calls: string[] = [];
  const time = { deltaMs: 0 };
  const latest = { tick: 9 };
  const deps = {
    driver: {
      /** Logs. */
      clear: () => {
        calls.push('driver.clear');
      }
    },
    hud: {
      /** Logs. */
      clear: () => {
        calls.push('hud.clear');
      },
      /** Logs. */
      onTick: () => {
        calls.push('hud.onTick');
      }
    },
    inspector: inspector
      ? {
          /** Logs the Inspector line. */
          log: (type: string, text: string) => {
            calls.push(`inspector ${type} ${text}`);
          }
        }
      : undefined,
    log: {
      /** Logs. */
      debug: (message: string, fields: Record<string, unknown>) => {
        calls.push(`log ${message} ${String(fields.event)}`);
      }
    },
    matchEffects: {
      /** Logs the slice and the snapshot it was given. */
      advance: (slice: number, snapshot: unknown) => {
        calls.push(
          `effects.advance ${String(slice)} ${String(snapshot === latest)}`
        );
      },
      /** Logs. */
      onTick: () => {
        calls.push('effects.onTick');
      },
      /** Logs. */
      reset: () => {
        calls.push('effects.reset');
      }
    },
    simLoop: {
      /** Logs the slice the loop accepts. */
      advance: () => {
        calls.push(`sim.advance ${String(time.deltaMs)}`);
      },
      /** A running driver with a tick count. */
      driver: () => ({
        /** The stats of this fake. */ stats: () => ({ ticksRun: 5 })
      }),
      /** The failure message. */
      failure: () => ({ message: 'boom' }),
      /** The latest snapshot. */
      latest: () => latest,
      /** Logs. */
      stop: () => {
        calls.push('sim.stop');
      },
      time
    },
    sound: {
      /** Logs. */
      handleTick: () => {
        calls.push('sound.handleTick');
      }
    }
  } as unknown as TickFanoutDeps;

  return { calls, fanout: createTickFanout(deps) };
};

/** A tick report with `kinds` as its events. */
const report = (...kinds: string[]) =>
  ({
    events: kinds.map((kind, index) => ({
      event: { botId: 4, kind },
      id: index + 1,
      tick: 100 + index
    }))
  }) as unknown as TickReport;

describe('a tick', () => {
  test('reaches the sound, then the effects, then the HUD, before the events are logged', () => {
    const { calls, fanout } = make();

    fanout.onTick(report('Hit'));

    expect(calls).toEqual([
      'sound.handleTick',
      'effects.onTick',
      'hud.onTick',
      'log game event Hit'
    ]);
  });

  test('logs every event to the Inspector with its tick and kind, when one is attached', () => {
    const { calls, fanout } = make(true);

    fanout.onTick(report('Hit', 'Miss'));

    expect(calls.filter((call) => call.startsWith('inspector'))).toEqual([
      'inspector info botzin: tick 100 Hit',
      'inspector info botzin: tick 101 Miss'
    ]);
  });

  test('keeps the events in a trail with the bot, the id and the tick', () => {
    const { fanout } = make();

    fanout.onTick(report('Hit', 'Miss'));

    expect(
      fanout
        .events()
        .map(({ botId, id, kind, tick }) => [botId, id, kind, tick])
    ).toEqual([
      [4, 1, 'Hit', 100],
      [4, 2, 'Miss', 101]
    ]);
  });

  test('an event without a bot has a null bot id', () => {
    const { fanout } = make();

    fanout.onTick({
      events: [{ event: { kind: 'Over' }, id: 1, tick: 1 }]
    } as unknown as TickReport);

    expect(fanout.events()[0]?.botId).toBeNull();
  });

  test('the trail keeps the newest events, EVENT_TRAIL of them', () => {
    const { fanout } = make();
    const kinds = Array.from({ length: EVENT_TRAIL + 3 }, () => 'Hit');

    fanout.onTick(report(...kinds));

    const events = fanout.events();

    expect(events).toHaveLength(EVENT_TRAIL);
    expect(events[0]?.id).toBe(4);
    expect(events.at(-1)?.id).toBe(EVENT_TRAIL + 3);
  });

  test('the trail is a copy', () => {
    const { fanout } = make();

    fanout.onTick(report('Hit'));
    fanout.events().length = 0;

    expect(fanout.events()).toHaveLength(1);
  });
});

describe('a restart', () => {
  test('clears the entities, then the effects, then the HUD', () => {
    const { calls, fanout } = make();

    fanout.clear();

    expect(calls).toEqual(['driver.clear', 'effects.reset', 'hud.clear']);
  });

  test('stopping frees the session first, then clears', () => {
    const { calls, fanout } = make();

    fanout.stop();

    expect(calls).toEqual([
      'sim.stop',
      'driver.clear',
      'effects.reset',
      'hud.clear'
    ]);
  });
});

describe('the stepped path', () => {
  test('ages the effects with every slice it advances, with the latest snapshot', () => {
    const { calls, fanout } = make();
    const result = fanout.advance(MAX_FRAME_MS + 100);

    expect(calls).toEqual([
      `sim.advance ${String(MAX_FRAME_MS)}`,
      `effects.advance ${String(MAX_FRAME_MS)} true`,
      'sim.advance 100',
      'effects.advance 100 true'
    ]);
    expect(result).toEqual({ failure: 'boom', ticks: 5 });
  });

  test('a zero advance runs nothing', () => {
    const { calls, fanout } = make();

    fanout.advance(0);

    expect(calls).toEqual([]);
  });
});
