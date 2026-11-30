import { describe, expect, test } from 'bun:test';

import { activeLook, type MapGrade, selectMapLook } from '../modern-look.ts';
import {
  bakeGradeInto,
  bakeInverseGradeInto,
  clampMapGrade,
  createModernGrade,
  evaluateGrade,
  GRADE_LUT_SIZE
} from './output-transform.ts';
import { GRADE_LIMITS, gradeLevers, gradeParams } from './tone-params.ts';

/** An identity grade row. */
const IDENTITY_GRADE: MapGrade = {
  contrast: 0,
  highlightTint: [0, 0, 0],
  saturation: 1,
  shadowTint: [0, 0, 0],
  strength: 1,
  whiteBalance: [1, 1, 1]
};

// spec: docs/adr/0051-modern-output-transform.md#amendment-2-t-517-2026-11-29-khronos-pbr-neutral-unclamped-hdr-and-per-map-procedural-grade
describe('bounded procedural 32^3 display LUT grade (T-517)', () => {
  test('clampMapGrade enforces hard bounds on WB (+-0.06), tints (+-0.035) and S-contrast (+-0.10)', () => {
    const clamped = clampMapGrade({
      contrast: 0.5,
      highlightTint: [0.5, -0.5, 0.02],
      saturation: 2,
      shadowTint: [-0.4, 0.4, -0.01],
      strength: 5,
      whiteBalance: [1.5, 0.5, 1.03]
    });

    expect(clamped.whiteBalance).toEqual([
      1 + GRADE_LIMITS.whiteBalanceOffsetMax,
      1 - GRADE_LIMITS.whiteBalanceOffsetMax,
      1.03
    ]);
    expect(clamped.shadowTint).toEqual([
      -GRADE_LIMITS.tintMax,
      GRADE_LIMITS.tintMax,
      -0.01
    ]);
    expect(clamped.highlightTint).toEqual([
      GRADE_LIMITS.tintMax,
      -GRADE_LIMITS.tintMax,
      0.02
    ]);
    expect(clamped.contrast).toBe(GRADE_LIMITS.contrastMax);
    expect(clamped.saturation).toBe(GRADE_LIMITS.saturationMax);
    expect(clamped.strength).toBe(1);
  });

  test('identity grade leaves every colour unchanged; bounded split-tones keep pure black and pure white neutral', () => {
    for (const [r, g, b] of [
      [0, 0, 0],
      [0.25, 0.5, 0.75],
      [1, 1, 1]
    ] as const) {
      const out = evaluateGrade(r, g, b, IDENTITY_GRADE);

      expect(out[0]).toBeCloseTo(r, 12);
      expect(out[1]).toBeCloseTo(g, 12);
      expect(out[2]).toBeCloseTo(b, 12);
    }

    const tinted: MapGrade = {
      contrast: 0.1,
      highlightTint: [0.035, 0.02, -0.035],
      saturation: 1.05,
      shadowTint: [-0.035, 0, 0.035],
      strength: 1,
      whiteBalance: [1, 1, 1]
    };

    expect(evaluateGrade(0, 0, 0, tinted)).toEqual([0, 0, 0]);
    expect(evaluateGrade(1, 1, 1, tinted)).toEqual([1, 1, 1]);
  });

  test('bakeGradeInto writes 32^3 RGBA8 texels red-fastest matching evaluateGrade', () => {
    const data = new Uint8Array(GRADE_LUT_SIZE ** 3 * 4);
    const sampleGrade: MapGrade = {
      contrast: 0.06,
      highlightTint: [0.02, 0.01, -0.015],
      saturation: 1.06,
      shadowTint: [-0.015, -0.005, 0.02],
      strength: 1,
      whiteBalance: [1.02, 1, 0.97]
    };

    bakeGradeInto(data, sampleGrade);

    const step = 1 / (GRADE_LUT_SIZE - 1);

    for (const [r, g, b] of [
      [0, 0, 0],
      [15, 16, 17],
      [31, 0, 12],
      [31, 31, 31]
    ] as const) {
      const offset = ((b * GRADE_LUT_SIZE + g) * GRADE_LUT_SIZE + r) * 4;
      const expected = evaluateGrade(r * step, g * step, b * step, sampleGrade);

      expect(data[offset]).toBe(Math.round(expected[0] * 255));
      expect(data[offset + 1]).toBe(Math.round(expected[1] * 255));
      expect(data[offset + 2]).toBe(Math.round(expected[2] * 255));
      expect(data[offset + 3]).toBe(255);
    }
  });

  test('createModernGrade reuses one buffer and Data3DTexture, rebakes only on map select or lever change, and disposes cleanly', () => {
    Object.assign(gradeParams, gradeLevers.defaults);
    selectMapLook('world_1');

    const grade = createModernGrade();

    try {
      const buffer = grade.buffer();
      const texture = grade.texture();

      expect(grade.ownedResources()).toBe(1);
      expect(grade.bakeCount()).toBe(1);

      // Steady frames never rebake.
      grade.sync();
      grade.sync();
      expect(grade.bakeCount()).toBe(1);

      // Selecting another map rebakes in place into the same buffer and texture.
      selectMapLook('iceland');
      grade.sync();
      expect(grade.bakeCount()).toBe(2);
      expect(grade.buffer()).toBe(buffer);
      expect(grade.texture()).toBe(texture);
      expect(activeLook.grade.whiteBalance[2]).toBeGreaterThan(1);

      // Moving a grade lever rebakes once, then stays idle.
      gradeParams.warmth = 0.02;
      grade.sync();
      expect(grade.bakeCount()).toBe(3);
      grade.sync();
      expect(grade.bakeCount()).toBe(3);
    } finally {
      Object.assign(gradeParams, gradeLevers.defaults);
      grade.dispose();
      grade.dispose();
      expect(grade.ownedResources()).toBe(0);
    }
  });

  test('the inverse table undoes the graded display (T-517 Part G: liquids leave the grade as Classic shows them)', () => {
    const grade: MapGrade = {
      contrast: 0.08,
      highlightTint: [0.03, 0.01, -0.03],
      saturation: 1.2,
      shadowTint: [-0.02, 0, 0.03],
      strength: 1,
      whiteBalance: [1.05, 1, 0.95]
    };
    const strength = 0.8;
    const inverse = new Uint8Array(GRADE_LUT_SIZE ** 3 * 4);
    const step = 1 / (GRADE_LUT_SIZE - 1);

    bakeInverseGradeInto(inverse, grade, strength);
    // Interior grid points (the edges clip): grade(inverse(y)) lands back on y within two 8-bit steps.
    for (const [r, g, b] of [
      [8, 12, 20],
      [16, 16, 16],
      [24, 10, 6],
      [5, 25, 15]
    ] as const) {
      const offset = ((b * GRADE_LUT_SIZE + g) * GRADE_LUT_SIZE + r) * 4;
      const x = [inverse[offset], inverse[offset + 1], inverse[offset + 2]].map(
        (value) => (value ?? Number.NaN) / 255
      );
      const graded = evaluateGrade(x[0] ?? 0, x[1] ?? 0, x[2] ?? 0, grade);

      [r, g, b].forEach((target, channel) => {
        const shown =
          (x[channel] ?? 0) +
          ((graded[channel] ?? 0) - (x[channel] ?? 0)) * strength;

        expect(Math.abs(shown - target * step)).toBeLessThan(2 / 255);
      });
    }
  });
});
