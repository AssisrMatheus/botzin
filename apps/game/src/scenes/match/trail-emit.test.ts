import {
  loadMovieWasm,
  PARTICLE_RECORD_FLOATS,
  TRAIL,
  TRAIL_MODE
} from '@botzin/movie/movie-wasm';
// The Rust trail emission against the TypeScript it replaced (T-328): the same recorded flight through water, emitted once the
// old way (velocity, `hypotInto`, axis and `rule.emit` in doubles) and once through `createTrail`, leaves every particle record of
// the dry and the wet emitter bit-equal.
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { hypotInto } from '../../render-kit/effects/hypot.ts';
import { createWaterVolume } from '../../render-kit/effects/water-volume.ts';
import { WORLD_1_WATER } from '../../render-kit/world/world-environment.ts';
import { EMITTERS, PARTICLES, PROJECTILES } from './data/datablocks.ts';
import { clientLifetime } from './singlecannon-effects.ts';

const WASM = join(
  import.meta.dir,
  '../../../../../packages/movie/dist/botzin_movie.wasm'
);
const PROJECTILE = PROJECTILES.SingleCannonProjectile.data;
const TICK_MS = 32;
const SLOT = 1;
const CAP = 400;

/** One particle datablock input the way `singlecannon-effects.ts` makes it. */
const inputOf = (name: keyof typeof EMITTERS) => {
  const emitter = EMITTERS[name];
  const particle = PARTICLES[emitter.particles];

  return {
    cap: CAP,
    emitter: {
      ...emitter.data,
      lifetimeMs: clientLifetime(emitter.data.lifetimeMs),
      particle: {
        ...particle.data,
        lifetimeMs: clientLifetime(particle.data.lifetimeMs),
        lifetimeVarianceMs: clientLifetime(particle.data.lifetimeVarianceMs)
      }
    },
    slots: 4
  };
};

/** The records of a rule after its last step, as bytes. */
const bytesOf = (rule: {
  readonly recordsInto?: (target: Float32Array) => number;
}) => {
  const target = new Float32Array(CAP * PARTICLE_RECORD_FLOATS);
  const count = rule.recordsInto?.(target) ?? 0;

  return {
    bytes: Buffer.from(
      target.buffer,
      0,
      count * PARTICLE_RECORD_FLOATS * Float32Array.BYTES_PER_ELEMENT
    ),
    count
  };
};

describe.skipIf(!existsSync(WASM))('trail emission in Rust (T-328)', () => {
  test('a flight through the water emits the same particles as the TypeScript segment code', async () => {
    const wasm = await loadMovieWasm(readFileSync(WASM));

    if (wasm instanceof Error) {
      throw wasm;
    }

    /** Makes one emitter of `name`, or fails the test. */
    const make = (name: keyof typeof EMITTERS) => {
      const rule = wasm.createParticles(inputOf(name));

      if (rule instanceof Error) {
        throw rule;
      }

      return rule;
    };
    const dryName = PROJECTILE.particleEmitter as keyof typeof EMITTERS;
    const wetName = PROJECTILE.particleWaterEmitter as keyof typeof EMITTERS;
    const referenceDry = make(dryName);
    const referenceWet = make(wetName);
    const dry = make(dryName);
    const wet = make(wetName);
    const trail = wasm.createTrail();
    const water = createWaterVolume(WORLD_1_WATER);
    const [px, py] = WORLD_1_WATER.position;

    expect(water.containsAt([px, py, water.surfaceZ - 1])).toBe(true);

    // The old code, as `emitTrail` was before the Rust module.
    const velocity: [number, number, number] = [0, 0, 0];
    const axis: [number, number, number] = [0, 0, 0];
    const crossing: [number, number, number] = [0, 0, 0];
    const length = new Float64Array(1);
    /** The TypeScript emission of one segment, as `emitTrail` did before the Rust module. */
    const emitOld = (
      from: [number, number, number],
      to: [number, number, number]
    ) => {
      for (let i = 0; i < 3; i += 1) {
        velocity[i] = ((to[i] ?? 0) - (from[i] ?? 0)) / (TICK_MS / 1000);
      }
      hypotInto(velocity, length);

      const len = length[0] ?? 0;

      for (let i = 0; i < 3; i += 1) {
        axis[i] = len === 0 ? (i === 2 ? 1 : 0) : -(velocity[i] ?? 0) / len;
      }

      const fromWater = water.containsAt(from);
      const toWater = water.containsAt(to);

      if (!fromWater && !toWater) {
        referenceDry.emit(SLOT, to, axis, velocity, TICK_MS);
      } else if (fromWater && toWater) {
        referenceWet.emit(SLOT, to, axis, velocity, TICK_MS);
      } else if (water.surfaceCrossing(from, to, crossing)) {
        if (fromWater) {
          referenceDry.emit(SLOT, to, axis, velocity, TICK_MS);
          referenceWet.emit(SLOT, crossing, axis, velocity, TICK_MS);
        } else {
          referenceDry.emit(SLOT, crossing, axis, velocity, TICK_MS);
          referenceWet.emit(SLOT, to, axis, velocity, TICK_MS);
        }
      }
    };
    // The new code: the same decisions, the segment into the cells, one call.
    /** The new emission of one segment: the decisions, then the segment into the cells and one call. */
    const emitNew = (
      from: [number, number, number],
      to: [number, number, number]
    ) => {
      const fromWater = water.containsAt(from);
      const toWater = water.containsAt(to);
      let mode: number = TRAIL_MODE.none;

      if (!fromWater && !toWater) {
        mode = TRAIL_MODE.dry;
      } else if (fromWater && toWater) {
        mode = TRAIL_MODE.wet;
      } else if (water.surfaceCrossing(from, to, crossing)) {
        mode = fromWater ? TRAIL_MODE.leaving : TRAIL_MODE.entering;
      }

      const cells = trail.cells();

      cells[TRAIL.mode] = mode;
      cells[TRAIL.dryHandle] = dry.handle;
      cells[TRAIL.drySlot] = SLOT;
      cells[TRAIL.wetHandle] = wet.handle;
      cells[TRAIL.wetSlot] = SLOT;
      cells[TRAIL.ms] = TICK_MS;
      for (let i = 0; i < 3; i += 1) {
        cells[TRAIL.from + i] = from[i] ?? 0;
        cells[TRAIL.to + i] = to[i] ?? 0;
        cells[TRAIL.crossing + i] = crossing[i] ?? 0;
      }
      trail.emit();
    };

    referenceDry.restart(SLOT);
    referenceWet.restart(SLOT);
    dry.restart(SLOT);
    wet.restart(SLOT);

    // Down through the surface at a shallow angle, a stretch under water, then up through it, with a standing tick.
    const surface = water.surfaceZ;
    let at: [number, number, number] = [px - 20, py - 7, surface + 12.3];
    let compared = 0;
    let crossed = 0;
    let wetMost = 0;
    let dryMost = 0;

    for (let tick = 0; tick < 260; tick += 1) {
      const down = tick < 120;
      const next: [number, number, number] = [
        at[0] + 0.37 + 0.001 * tick,
        at[1] + 0.11,
        tick === 60 ? at[2] : at[2] + (down ? -0.21 : 0.17)
      ];

      if (water.containsAt(at) !== water.containsAt(next)) {
        crossed += 1;
      }
      emitOld(at, next);
      emitNew(at, next);
      referenceDry.advance(TICK_MS);
      referenceWet.advance(TICK_MS);
      dry.advance(TICK_MS);
      wet.advance(TICK_MS);

      const a = bytesOf(referenceDry);
      const b = bytesOf(dry);
      const c = bytesOf(referenceWet);
      const d = bytesOf(wet);

      expect(b.count).toBe(a.count);
      expect(d.count).toBe(c.count);
      expect(b.bytes.equals(a.bytes)).toBe(true);
      expect(d.bytes.equals(c.bytes)).toBe(true);
      compared += a.count + c.count;
      wetMost = Math.max(wetMost, d.count);
      dryMost = Math.max(dryMost, b.count);
      at = next;
    }

    // The flight really crossed the surface both ways and emitted into both emitters.
    expect(crossed).toBeGreaterThanOrEqual(2);
    expect(compared).toBeGreaterThan(1000);
    expect(wetMost).toBeGreaterThan(0);
    expect(dryMost).toBeGreaterThan(0);
    trail.dispose();
  });
});
