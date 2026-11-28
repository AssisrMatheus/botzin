// spec: docs/specs/networking/classic-directory.md#live-spectators
// The spectator driver's look hook: called once per newly presented tick, never for a repeated one.
import { describe, expect, test } from 'bun:test';

import type { SimSession } from '../sim/sim-wasm.ts';

import { createSpectatorDriver } from './spectator-session.ts';

describe('createSpectatorDriver look hook', () => {
  test('is called once per new tick with that tick snapshot', () => {
    let tick = 1;
    const snapshot = { events: [] };
    const session = {
      /** The first frame. */
      frame: () => snapshot,
      /** The frame at the block. */
      frameAt: () => snapshot,
      /** Records the snapshot. */
      tick: () => tick,
      tickMs: 33
    } as unknown as SimSession;
    const looked: unknown[] = [];
    const driver = createSpectatorDriver(
      session,
      { bots: [], items: [], weapons: [] },
      () => 0,
      (seen) => looked.push(seen)
    );
    const block = { alpha: 0, deltaMs: 16 } as never;

    driver.advanceBlock(block);
    driver.advanceBlock(block);
    expect(looked).toEqual([snapshot]);
    tick = 2;
    driver.advanceBlock(block);
    driver.advanceBlock(block);
    expect(looked).toHaveLength(2);
  });
});
