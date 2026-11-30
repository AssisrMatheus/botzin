// T-517: stylized direct lighting rules (soft wrapped terminator on shapes, tight metal/glass-only direct sun
// highlight, lit-side-only bot rim, sunVisibility property placeholder).
// spec: docs/modern-rendering/lighting-shadows.md#stylized-direct-lighting-t-517
import { describe, expect, test } from 'bun:test';

import {
  botRimFactor,
  reflectionLevers,
  specExponentOf,
  wrappedLambert
} from './features/reflection-params.ts';
import {
  isBotMaterial,
  REFLECTIVE_CLASSES,
  REFLECTIVE_TABLE
} from './features/reflective-materials.ts';
import { RealtimeLambertModel, sunVisibility } from './realtime-lambert.ts';

describe('stylized direct lighting (T-517)', () => {
  test('wrappedLambert softens the terminator on shapes and reduces to standard Lambert at wrap 0', () => {
    expect(wrappedLambert(0, 0)).toBe(0);
    expect(wrappedLambert(-0.05, 0)).toBe(0);
    expect(wrappedLambert(0, 0.08)).toBeCloseTo(0.08 / 1.08, 6);
    expect(wrappedLambert(-0.08, 0.08)).toBe(0);
    expect(wrappedLambert(1, 0.08)).toBe(1);
    expect(wrappedLambert(0.5, 0.08)).toBeGreaterThan(wrappedLambert(0.5, 0));
  });

  test('direct sun highlight is strictly gated to metal classes and glass (zero on matte, worn-metal, env-mapped)', () => {
    const withSpec = REFLECTIVE_CLASSES.filter(
      (cls) => REFLECTIVE_TABLE[cls].specStrength > 0
    ).sort();

    expect(withSpec).toEqual([
      'glass',
      'painted-metal',
      'painted-structure',
      'plated-metal'
    ]);
    expect(REFLECTIVE_TABLE.matte.specStrength).toBe(0);
    expect(REFLECTIVE_TABLE['worn-metal'].specStrength).toBe(0);
    expect(REFLECTIVE_TABLE['env-mapped'].specStrength).toBe(0);
    // Rougher surfaces have lower Blinn-Phong exponents than smooth glass.
    expect(
      specExponentOf(REFLECTIVE_TABLE.glass.specRoughness)
    ).toBeGreaterThan(
      specExponentOf(REFLECTIVE_TABLE['plated-metal'].specRoughness)
    );
    expect(
      specExponentOf(REFLECTIVE_TABLE['plated-metal'].specRoughness)
    ).toBeGreaterThan(
      specExponentOf(REFLECTIVE_TABLE['painted-structure'].specRoughness)
    );
  });

  test('lit-side bot rim is strictly zero on shaded backsides and in shadow, and gated to bot materials', () => {
    expect(isBotMaterial('player')).toBe(true);
    expect(isBotMaterial('BOT_G202')).toBe(true);
    expect(isBotMaterial('skins/player.png')).toBe(true);
    expect(isBotMaterial('metalplate4')).toBe(false);
    expect(isBotMaterial('rock1')).toBe(false);

    const power = reflectionLevers.defaults.botRimPower;

    expect(botRimFactor(0.1, 0, 1, power)).toBe(0);
    expect(botRimFactor(0.1, -0.5, 1, power)).toBe(0);
    expect(botRimFactor(0.1, 0.8, 0, power)).toBe(0);
    expect(botRimFactor(1, 0.8, 1, power)).toBe(0);
    expect(botRimFactor(0.1, 0.8, 1, power)).toBeGreaterThan(0.5);
    expect(botRimFactor(0.1, 0.8, 1, power)).toBeGreaterThan(
      botRimFactor(0.5, 0.8, 1, power)
    );
  });

  test('RealtimeLambertModel disables stock Phong specular and exposes sunVisibility property', () => {
    const model = new RealtimeLambertModel();

    expect(model.specular).toBe(false);
    expect(sunVisibility).toBeDefined();
  });
});
