// The voice pool: nodes reused after a sound ends, a cap that is logged, disposal that stops and disconnects every voice.
// spec: docs/specs/game/engine/audio.md#scene
import { describe, expect, test } from 'bun:test';

import { createVoicePool, VOICE_CAP, VOICES_UP_FRONT } from './voice-pool.ts';

/** A node that records its connections and disconnections. */
const node = (log: string[], name: string) => ({
  /** Test double. */
  connect: (to: { name?: string }) => {
    log.push(`${name} -> ${to.name ?? 'destination'}`);

    return to;
  },
  /** Test double. */
  disconnect: () => {
    log.push(`${name} disconnect`);
  },
  name
});

/** A context that counts the nodes it makes. */
const fake = () => {
  const log: string[] = [];
  const made = { gains: 0, panners: 0 };
  const context = {
    /** Test double. */
    createGain: () => {
      made.gains += 1;

      return node(log, `gain${String(made.gains)}`);
    },
    /** Test double. */
    createPanner: () => {
      made.panners += 1;

      return node(log, `panner${String(made.panners)}`);
    },
    destination: { name: 'destination' }
  } as unknown as AudioContext;

  return { context, log, made };
};

describe('createVoicePool', () => {
  test('builds its voices up front, each wired panner -> gain -> destination', () => {
    const { context, log, made } = fake();
    const pool = createVoicePool(context);

    expect(made).toEqual({ gains: VOICES_UP_FRONT, panners: VOICES_UP_FRONT });
    expect(pool.size()).toBe(VOICES_UP_FRONT);
    expect(pool.idle()).toBe(VOICES_UP_FRONT);
    expect(log.slice(0, 2)).toEqual([
      'panner1 -> gain1',
      'gain1 -> destination'
    ]);
  });

  test('a voice given back is the next one handed out, with the same gain and panner nodes', () => {
    const { context, made } = fake();
    const pool = createVoicePool(context);
    const first = pool.acquire();

    expect(first).toBeDefined();

    const voice = pool.get(first ?? 0);

    pool.release(first ?? 0);

    const second = pool.acquire();

    expect(pool.get(second ?? 0)?.gain).toBe(voice?.gain);
    expect(pool.get(second ?? 0)?.panner).toBe(voice?.panner);
    expect(made.gains).toBe(VOICES_UP_FRONT);
  });

  test('past the up-front size it builds more, up to the cap; a start past the cap is dropped and logged', () => {
    const { context } = fake();
    const pool = createVoicePool(context, 20);
    const handles: number[] = [];

    for (let index = 0; index < 20; index += 1) {
      const handle = pool.acquire();

      expect(handle).toBeDefined();
      handles.push(handle ?? 0);
    }

    expect(pool.out()).toBe(20);
    expect(pool.acquire()).toBeUndefined();
    expect(pool.out()).toBe(20);

    pool.release(handles[0] ?? 0);
    expect(pool.acquire()).toBeDefined();
  });

  test('the default cap is above the most the match plays at once (the 8 emitters, the blimp and a crowd of steps)', () => {
    expect(VOICE_CAP).toBeGreaterThanOrEqual(32);
  });

  test('dispose stops a playing source and disconnects every voice, idle or out', () => {
    const { context, log } = fake();
    const pool = createVoicePool(context);
    const handle = pool.acquire();
    const voice = pool.get(handle ?? 0);
    const stops: string[] = [];

    if (voice !== undefined) {
      voice.source = {
        /** Test double. */
        disconnect: () => {
          stops.push('source disconnect');
        },
        /** Test double. */
        onended: () => undefined,
        /** Test double. */
        stop: () => {
          stops.push('source stop');
        }
      } as unknown as AudioBufferSourceNode;
    }

    log.length = 0;
    pool.dispose();
    expect(stops).toEqual(['source stop', 'source disconnect']);
    expect(log.filter((line) => line.endsWith('disconnect'))).toHaveLength(
      VOICES_UP_FRONT * 2
    );
  });
});
