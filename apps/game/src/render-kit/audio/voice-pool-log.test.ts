// A start past the voice cap is logged, never silent (audio.md, "Voices").
// spec: docs/specs/game/engine/audio.md#scene
import { describe, expect, test } from 'bun:test';

import { createVoicePool } from './voice-pool.ts';

const warnings: string[] = [];

/** A context whose nodes do nothing. */
const quiet = () => {
  const node = {
    /** Test double. */
    connect: () => node,
    /** Test double. */
    disconnect: () => undefined
  };

  return {
    /** Test double. */
    createGain: () => ({ ...node }),
    /** Test double. */
    createPanner: () => ({ ...node }),
    destination: {}
  } as unknown as AudioContext;
};

describe('the voice cap', () => {
  test('a voice refused at the cap is logged once per refusal', () => {
    const pool = createVoicePool(quiet(), 2, (title) => {
      warnings.push(title);
    });

    pool.acquire();
    pool.acquire();
    expect(warnings).toHaveLength(0);
    expect(pool.acquire()).toBeUndefined();
    expect(warnings).toEqual(['sound dropped: every voice is playing']);
  });
});
