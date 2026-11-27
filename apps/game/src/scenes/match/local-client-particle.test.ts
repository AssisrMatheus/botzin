// spec: docs/research/player-water.md#how-the-original-draws-the-spray
// Expected values read from the named ParticleData objects in the original Swamp match.
import { describe, expect, test } from 'bun:test';

import { PARTICLES } from './data/datablocks.ts';
import { localClientParticle } from './local-client-particle.ts';

describe('localClientParticle', () => {
  test('reproduces the foam and bubble alpha and preserves the authored keys', () => {
    const source = PARTICLES.PlayerFoamParticle.data;
    const foam = localClientParticle(source);
    const bubbles = localClientParticle(PARTICLES.PlayerBubbleParticle.data);
    expect(foam.colors[0]?.[3]).toBe(Math.fround(24 / 127));
    expect(bubbles.colors[0]?.[3]).toBe(Math.fround(49 / 127));
    expect(foam.sizes[3]).toBe(1);
    expect(foam.times[3]).toBe(2);
    expect(source.colors[0][3]).toBe(0.2);
  });

  test('preserves the constant size of the untextured entry spray', () => {
    const spray = localClientParticle(PARTICLES.PlayerSplashParticle.data);
    const measured = 0.49441492557525635;
    expect(spray.sizes.slice(0, 3)).toEqual([measured, measured, measured]);
  });

  test('PlayerSplashMist matches the live mist datablock', () => {
    const local = localClientParticle(PARTICLES.PlayerSplashMist.data);
    expect(local.dragCoefficient).toBeCloseTo(1.9990225, 6);
    expect(local.gravityCoefficient).toBeCloseTo(-0.0561661, 6);
    expect(local.colors[0]?.slice(0, 3)).toEqual([
      expect.closeTo(0.692913, 5),
      expect.closeTo(0.787402, 5),
      1
    ]);
    expect(local.colors[1]?.[3]).toBeCloseTo(0.496063, 5);
    expect(local.sizes.slice(0, 3)).toEqual([
      0.49441492557525635, 0.49441492557525635, 0.7965574264526367
    ]);
    expect(local.times[1]).toBeCloseTo(0.498039, 5);
    expect(local.lifetimeMs).toBe(384);
    expect(local.lifetimeVarianceMs).toBe(96);
    expect(local.spinRandomMin).toBe(-90);
    expect(local.spinRandomMax).toBe(500);
    expect(local.windCoefficient).toBe(1);
  });

  test('PlayerFoamDroplets inherited velocity and gravity', () => {
    const local = localClientParticle(
      PARTICLES.PlayerFoamDropletsParticle.data
    );
    expect(local.inheritedVelFactor).toBeCloseTo(0.1976517, 6);
    expect(local.gravityCoefficient).toBeCloseTo(0.1978022, 6);
    expect(local.dragCoefficient).toBeCloseTo(0.9970675, 6);
    expect(local.lifetimeMs).toBe(576);
  });
});
