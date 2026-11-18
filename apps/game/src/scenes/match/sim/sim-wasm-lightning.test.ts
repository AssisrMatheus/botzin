// T-203: the lightning bridge reaches the module's `botzin_lightning_*` exports and returns what `packages/sim/src/lightning.rs`
// computes (its parity tests hold the rules; this checks the byte layout, the pointers and the memory use across the
// boundary). The module is built by `pnpm build` of `@botzin/sim` (the app's `test` task depends on `^build`).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

import content from '../../../../../../packages/game-schema/fixtures/content.mvp.json';
import { readMapEnvironment } from '../../../render-kit/world/map-environment.ts';
import {
  PARAM_FLOATS,
  RECORD_FLOATS,
  ruleBlock
} from '../../../renderer/lightning.ts';
import { loadSimWasm } from './sim-wasm.ts';

const WASM = new URL(
  '../../../../../../packages/sim/dist/botzin_sim.wasm',
  import.meta.url
);
const environment = readMapEnvironment(content, 'swamp');

if (environment instanceof Error) throw environment;
const [rule] = environment.lightning;

if (rule === undefined) throw new Error('swamp has no Lightning');
const SEED = [0xb0_72_21_17, 0x5e_ed] as const;
const sim = await loadSimWasm(readFileSync(WASM));

if (sim instanceof Error) throw sim;

/** The bridge over swamp's rule, with the parameter block written. */
const open = (capacity = 1700) => {
  const bridge = sim.createLightningBridge(capacity);

  if (bridge instanceof Error) throw bridge;
  bridge.setRule(ruleBlock(rule, new Float32Array(PARAM_FLOATS)));

  return bridge;
};

describe('the lightning bridge', () => {
  test('the schedule is the decompiled clock: 5 a minute strikes on ticks 376, 751, ...', () => {
    const bridge = open();

    expect(bridge.strikesByTick(5, 375)).toBe(0);
    expect(bridge.strikesByTick(5, 376)).toBe(1);
    expect(bridge.strikesByTick(5, 750)).toBe(1);
    expect(bridge.strikesByTick(5, 751)).toBe(2);
    expect(bridge.strikesByTick(0, 1_000_000)).toBe(0);
    expect(bridge.deathAge()).toBeCloseTo(1.6, 6);
    bridge.dispose();
  });

  test('a strike lands in the box, on the ten-bit coordinates the event carries', () => {
    const bridge = open();
    const out = new Float32Array(8);

    for (let index = 0; index < 40; index += 1) {
      expect(bridge.strike(SEED, index, out)).toBe(0);
      const [serverX, serverY, clientX, clientY, top, bottom, wireX, wireY] =
        out;

      expect(Math.abs((serverX ?? 0) - 13.985)).toBeLessThanOrEqual(250.01);
      expect(Math.abs((serverY ?? 0) + 344.408)).toBeLessThanOrEqual(250.01);
      expect(Math.abs((clientX ?? 0) - 13.985)).toBeLessThanOrEqual(250.01);
      expect(Math.abs((clientY ?? 0) + 344.408)).toBeLessThanOrEqual(250.01);
      expect(top).toBeCloseTo(787.7, 3);
      expect(bottom).toBeCloseTo(-12.3, 3);
      expect(wireX).toBeGreaterThanOrEqual(0);
      expect(wireX).toBeLessThanOrEqual(1);
      expect(wireY).toBeGreaterThanOrEqual(0);
      expect(wireY).toBeLessThanOrEqual(1);
      // `clientX = wire * 500 + 13.985 - 250`.
      expect(clientX).toBeCloseTo((wireX ?? 0) * 500 + 13.985 - 250, 2);
    }
    const again = new Float32Array(8);

    bridge.strike(SEED, 7, out);
    bridge.strike(SEED, 7, again);
    expect([...again]).toEqual([...out]);
    bridge.dispose();
  });

  test('the thunder is distance over 330, at once when 0.03 s away, with a sound in range', () => {
    const bridge = open();
    const out = new Float32Array(3);

    expect(bridge.thunder(SEED, 3, [0, 0], [330, 0], 4, out)).toBe(0);
    expect(out[0]).toBe(1);
    expect(out[1]).toBeCloseTo(1, 6);
    expect(out[2]).toBeLessThan(4);
    expect(bridge.thunder(SEED, 3, [0, 0], [5, 0], 4, out)).toBe(0);
    expect(out[0]).toBe(0);
    expect(out[1]).toBe(0);
    bridge.dispose();
  });

  test('the segments are the shape and the colour of the bolt at its age', () => {
    const bridge = open();

    expect(bridge.emit(SEED, 3, 0, [30, -200, 12.5])).toBe(0);
    // 0.24 s: the bolts that have begun are solid (fadeTime 0.2) or just fading; none is hidden for long.
    const count = bridge.emit(SEED, 3, 0.4, [30, -200, 12.5]);

    expect(count).toBeGreaterThan(20);
    const records = bridge.records();

    expect(records.length).toBe(1700 * RECORD_FLOATS);
    for (let record = 0; record < count; record += 1) {
      const at = record * RECORD_FLOATS;

      // Half width `strikeWidth * 0.5` for the main bolts, `max(width, 0.75) * 0.3 ...` for splits: at most 0.25 here.
      expect(records[at + 3]).toBeGreaterThan(0);
      expect(records[at + 3]).toBeLessThanOrEqual(0.375 + 1e-6);
      expect(Number.isFinite(records[at + 19])).toBe(true);
    }
    // The first segment's first point is the top of the box.
    expect(records[2]).toBeCloseTo(787.7, 3);
    // The bolts have faded by 1.0 s after they began; the strike itself lives to 1.6 s.
    expect(bridge.emit(SEED, 3, 1.4, [30, -200, 12.5])).toBe(0);
    bridge.dispose();
  });

  test('a small buffer truncates, and memory does not grow over many emits', () => {
    const small = open(5);

    expect(small.emit(SEED, 3, 0.4, [30, -200, 12.5])).toBe(5);
    small.dispose();
    const bridge = open();

    bridge.emit(SEED, 3, 0.4, [30, -200, 12.5]);
    const before = bridge.records().buffer.byteLength;

    for (let step = 0; step < 300; step += 1) {
      bridge.emit(SEED, step % 20, 0.4, [30, -200, 12.5]);
    }
    expect(bridge.records().buffer.byteLength).toBe(before);
    bridge.dispose();
  });
});
