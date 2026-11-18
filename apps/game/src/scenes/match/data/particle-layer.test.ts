// T-150: the particle layers over the real Rust emitters (`packages/movie/dist`, skipped when it is not built): the
// datablock values give the counts the stock rules give (`particleDensity` 75 in one burst, one particle per
// `ejectionPeriodMS` for the emitter's `lifetimeMS`), every layer's pool holds what its emitter makes, a restart returns it
// to empty, and the oriented layer carries the velocity.
import { loadMovieWasm } from '@botzin/movie/movie-wasm';
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CustomBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  SrcAlphaFactor,
  ZeroFactor
} from 'three/webgpu';

import {
  createParticleLayer,
  type LayerRule,
  whiteTexture
} from '../../../render-kit/effects/particle-layer.ts';
import { LAYER_POOLS } from '../singlecannon-effects.ts';
import {
  DEBRIS,
  EMITTERS,
  EXPLOSIONS,
  PARTICLES,
  PROJECTILES,
  SPLASHES
} from './datablocks.ts';

const WASM = join(
  import.meta.dir,
  '../../../../../../packages/movie/dist/botzin_movie.wasm'
);
const present = existsSync(WASM);

/** A layer over the real emitters of `name`. */
const layerOf = async (name: keyof typeof LAYER_POOLS) => {
  const wasm = await loadMovieWasm(readFileSync(WASM));

  if (wasm instanceof Error) {
    throw wasm;
  }

  const emitter = EMITTERS[name];
  const particle = PARTICLES[emitter.particles];
  const pool = LAYER_POOLS[name];
  const rule = wasm.createParticles({
    cap: pool.cap,
    emitter: { ...emitter.data, particle: particle.data },
    slots: pool.slots
  });

  if (rule instanceof Error) {
    throw rule;
  }

  return createParticleLayer({
    capacity: pool.cap,
    map: whiteTexture(),
    name,
    oriented: emitter.orientParticles,
    renderOrder: 0,
    rule,
    slots: pool.slots,
    useInverseAlpha: particle.useInverseAlpha
  });
};

describe.skipIf(!present)('the layers over the Rust emitters', () => {
  test('every datablock is accepted by the Rust validation and has the pool the datablock needs', async () => {
    for (const name of Object.keys(
      LAYER_POOLS
    ) as (keyof typeof LAYER_POOLS)[]) {
      const layer = await layerOf(name);
      const { cap, slots } = LAYER_POOLS[name];
      const emitter = EMITTERS[name].data;
      const particle = PARTICLES[EMITTERS[name].particles].data;
      // The most one emitter holds in a slot: a burst makes `particleDensity` at once; a running emitter makes one particle a
      // period for its own lifetime (or, with none, for as long as it is kept: a trail's particle lifetime is the bound).
      const bursts = Object.values(EXPLOSIONS)
        .filter((block) => block.data.particleEmitter === name)
        .map((block) => block.data.particleDensity);
      const users: readonly string[] = [
        ...Object.values(EXPLOSIONS).flatMap((block) => block.data.emitters),
        ...Object.values(DEBRIS).flatMap((block) => block.data.emitters),
        ...SPLASHES.WeaponSplash1.data.emitters,
        PROJECTILES.SingleCannonProjectile.data.particleEmitter,
        PROJECTILES.SingleCannonProjectile.data.particleWaterEmitter
      ];
      const running = users.includes(name);
      const aliveMs = particle.lifetimeMs + particle.lifetimeVarianceMs;
      const continuous = running
        ? Math.min(
            aliveMs,
            emitter.lifetimeMs === 0
              ? aliveMs
              : emitter.lifetimeMs + emitter.lifetimeVarianceMs
          ) / emitter.ejectionPeriodMs
        : 0;

      expect(Math.floor(cap / slots)).toBeGreaterThanOrEqual(
        Math.min(Math.max(continuous, ...bursts), 1300)
      );
      layer.dispose();
    }
  });

  test('the burst is the datablock density: 75 fire particles, 375 bubbles', async () => {
    const fire = await layerOf('WeaponExplosionFireEmitter2');
    const bubbles = await layerOf('WeaponExplosionBubbleEmitter1');

    fire.rule.burst(
      fire.begin(),
      [0, 0, 0],
      [0, 0, 1],
      2,
      [0, 0, 0],
      EXPLOSIONS.SingleCannonExplosion.data.particleDensity
    );
    bubbles.rule.burst(
      bubbles.begin(),
      [0, 0, 0],
      [0, 0, 1],
      2,
      [0, 0, 0],
      EXPLOSIONS.SingleCannonWaterExplosion.data.particleDensity
    );
    expect(fire.upload()).toBe(75);
    expect(bubbles.upload()).toBe(375);
    fire.dispose();
    bubbles.dispose();
  });

  test('a smoke emitter makes a particle a millisecond for its 250 ms, then no more', async () => {
    const smoke = await layerOf('WeaponExplosionSmokeEmitter8');
    const slot = smoke.begin();

    smoke.rule.emit(slot, [0, 0, 0], [0, 0, 1], [0, 0, 0], 250);
    expect(smoke.upload()).toBeGreaterThanOrEqual(240);
    expect(smoke.upload()).toBeLessThanOrEqual(250);
    smoke.rule.advance(251);
    const before = smoke.upload();

    smoke.rule.emit(slot, [0, 0, 0], [0, 0, 1], [0, 0, 0], 100);
    expect(smoke.upload()).toBeLessThanOrEqual(before);
    smoke.reset();
    expect(smoke.upload()).toBe(0);
    expect(smoke.mesh.geometry.instanceCount).toBe(0);
    smoke.dispose();
  });

  test('a restart gives a slot a fresh emitter; particles die at their lifetime (smoke 2200 +- 300 ms)', async () => {
    const smoke = await layerOf('WeaponExplosionSmokeEmitter3');
    const slot = smoke.begin();

    smoke.rule.emit(slot, [0, 0, 0], [0, 0, 1], [0, 0, 0], 100);
    smoke.rule.advance(100);
    expect(smoke.upload()).toBeGreaterThan(50);
    smoke.rule.advance(2400);
    smoke.rule.advance(100);
    expect(smoke.upload()).toBe(0);
    smoke.dispose();
  });

  test('the spark layer is oriented and its records carry a velocity', async () => {
    const sparks = await layerOf('WeaponExplosionSparkEmitter2');

    expect(EMITTERS.WeaponExplosionSparkEmitter2.orientParticles).toBe(true);
    sparks.rule.emit(sparks.begin(), [0, 0, 0], [0, 0, 1], [0, 0, 0], 99);
    sparks.rule.advance(10);
    const count = sparks.upload();
    const records = sparks.rule.orientedRecords();

    // 99 ms at one per 3 ms: 33 particles; speed 5 +- 1 along a hemisphere, so every record has a velocity.
    expect(count).toBeGreaterThanOrEqual(30);
    expect(count).toBeLessThanOrEqual(33);
    for (let index = 0; index < count; index += 1) {
      const speed = Math.hypot(
        records[index * 11 + 8] ?? 0,
        records[index * 11 + 9] ?? 0,
        records[index * 11 + 10] ?? 0
      );

      expect(speed).toBeGreaterThan(0);
    }
    sparks.dispose();
  });

  test('the trail emitter (period 4 ms, particles 5000 +- 300 ms) fits its pool for a long flight', async () => {
    const trail = await layerOf('WeaponBoltEmitter5');
    const slot = trail.begin();

    // A 4 s flight in 32 ms ticks, as the simulation reports it.
    for (let tick = 0; tick < 125; tick += 1) {
      trail.rule.emit(slot, [tick * 0.5, 0, 10], [0, -1, 0], [60, 0, 0], 32);
      trail.rule.advance(32);
    }
    expect(trail.upload()).toBeLessThanOrEqual(
      LAYER_POOLS.WeaponBoltEmitter5.cap / 4
    );
    expect(trail.upload()).toBeGreaterThan(900);
    trail.dispose();
  });
});

// CreatePixelFormat, bin:0x5c9f30: cAlphaBits = 0 (T-200).
test('inverse-alpha particles keep frame alpha and their colour blend', () => {
  const rule = {
    /** Releases the stub rule. */
    dispose: () => undefined
  } as LayerRule;
  const layer = createParticleLayer({
    capacity: 1,
    map: whiteTexture(),
    name: 'test',
    oriented: false,
    renderOrder: 0,
    rule,
    slots: 1,
    useInverseAlpha: true
  });
  const material = layer.mesh.material;
  expect(material.blending).toBe(CustomBlending);
  expect(material.blendSrc).toBe(SrcAlphaFactor);
  expect(material.blendDst).toBe(OneMinusSrcAlphaFactor);
  expect(material.blendSrcAlpha).toBe(ZeroFactor);
  expect(material.blendDstAlpha).toBe(OneFactor);
  layer.dispose();
});
