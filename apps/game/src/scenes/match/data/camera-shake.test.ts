// T-150: the camera shake against `SingleCannonExplosion` (frequency 10 11 10, amplitude 1, 0.5 s, radius 10) and
// `SingleCannonWaterExplosion` (8 9 7, amplitude 3, 1.3 s, radius 20), by the stock formulas (`cameraFXMgr.cc`, `explosion.cc`).
import { describe, expect, test } from 'bun:test';

import { createCameraShake } from '../../../render-kit/effects/camera-shake.ts';
import { createRandom } from '../../../render-kit/effects/random.ts';
import { EXPLOSIONS } from './datablocks.ts';

const DRY = EXPLOSIONS.SingleCannonExplosion.data.shake;
const WET = EXPLOSIONS.SingleCannonWaterExplosion.data.shake;

describe('the camera shake', () => {
  test('an explosion at or beyond its radius shakes nothing; one inside does', () => {
    const shake = createCameraShake(createRandom());

    expect(shake.start(DRY, 10)).toBe(false);
    expect(shake.start(DRY, 25)).toBe(false);
    expect(shake.live()).toBe(0);
    expect(shake.start(DRY, 9.99)).toBe(true);
    expect(shake.live()).toBe(1);
  });

  test('the amplitude is amp / (1 + 10 d / r)^2 at the start, so 1 at the explosion and 1/121 at the edge', () => {
    for (const [distance, expected] of [
      [0, 1],
      [5, 1 / 36],
      [9.9999, 1 / 121]
    ] as const) {
      const shake = createCameraShake(createRandom());

      shake.start(DRY, distance);
      // The first axis has time offset 0, so after a quarter period of its 10 Hz it is at its peak: sin(pi / 2).
      const effect = shake.update(25);
      const fade = 1 / (1 + (0.025 / 0.5) * 10) ** 2;

      expect(effect.translation[0]).toBeCloseTo(expected * fade, 6);
    }
  });

  test('the shake fades by 1 / (1 + t / duration * falloff)^2 and ends at its duration', () => {
    const shake = createCameraShake(createRandom());

    shake.start(DRY, 0);
    // x peaks again 0.1 s later (period 0.1 s): t = 0.125 s.
    shake.update(25);
    const effect = shake.update(100);

    expect(effect.translation[0]).toBeCloseTo(
      1 / (1 + (0.125 / 0.5) * 10) ** 2,
      6
    );
    shake.update(400);
    expect(shake.live()).toBe(0);
    expect(shake.update(0).translation).toEqual([0, 0, 0]);
  });

  test('the rotation is the offset times 10 degrees', () => {
    const shake = createCameraShake(createRandom());

    shake.start(WET, 0);
    const effect = shake.update(31.25);

    expect(effect.angles[0]).toBeCloseTo(
      (effect.translation[0] * 10 * Math.PI) / 180,
      9
    );
    expect(effect.translation[0]).toBeGreaterThan(0.5);
  });

  test('two shakes add and a restart clears them', () => {
    const shake = createCameraShake(createRandom());

    shake.start(DRY, 0);
    shake.start(WET, 0);
    expect(shake.live()).toBe(2);
    shake.clear();
    expect(shake.live()).toBe(0);
  });
});
