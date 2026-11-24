// T-457: what each resolved settings mix builds of the output and lens part of the frame, without a GPU. All-classic
// builds nothing and keeps the original's camera; the Modern output follows the lighting model (ADR 0051); each lens
// setting reaches its piece.
// spec: docs/modern-rendering/lens-effects.md
import {
  applyToAll,
  resolveSettings
} from '@botzin/graphics-presets/resolve-settings';
import { SettingsError } from '@botzin/graphics-presets/settings';
import { describe, expect, test } from 'bun:test';

import {
  cameraTasteOf,
  CLASSIC_CAMERA,
  CLASSIC_LENS,
  lensSetupOf,
  sameLens
} from './lens-setup.ts';

/** The parameters of a choice, which must resolve. */
const paramsOf = (choice: Readonly<Record<string, unknown>>) => {
  const resolved = resolveSettings(choice);

  if (resolved instanceof SettingsError) throw resolved;

  return resolved.params;
};

describe('the output and lens setup of a mix', () => {
  test('all-classic builds nothing and keeps the original camera', () => {
    const params = paramsOf(applyToAll('classic'));

    expect(lensSetupOf(params)).toEqual(CLASSIC_LENS);
    expect(cameraTasteOf(params)).toEqual(CLASSIC_CAMERA);
  });

  test('the Modern output follows the lighting model, not a setting (ADR 0051)', () => {
    expect(
      lensSetupOf(paramsOf({ ...applyToAll('classic'), shadowQuality: 'low' }))
        .output
    ).toBe('modern');
    // Modern fog with the baked lighting keeps the identity output.
    expect(
      lensSetupOf(
        paramsOf({ ...applyToAll('classic'), volumetricsQuality: 'ultra' })
      ).output
    ).toBe('identity');
  });

  test('Depth effects levels: off at classic and low, gaussian at half, bokeh at half and full size', () => {
    /** The depth of field a Depth effects level builds. */
    const at = (level: string) =>
      lensSetupOf(paramsOf({ ...applyToAll('classic'), depthEffects: level }))
        .dof;

    expect(at('classic')).toBeNull();
    expect(at('low')).toBeNull();
    expect(at('medium')).toEqual({ kind: 'gaussian', scale: 0.5 });
    expect(at('high')).toEqual({ kind: 'bokeh', scale: 0.5 });
    expect(at('ultra')).toEqual({ kind: 'bokeh', scale: 1 });
  });

  test('the taste settings reach their pieces', () => {
    const params = paramsOf({
      ...applyToAll('classic'),
      cameraFov: 100,
      cameraShake: 0.25,
      chromaticAberration: true,
      lensDistortion: true,
      motionBlur: 0.5
    });
    const lens = lensSetupOf(params);

    expect(lens).toMatchObject({
      aberration: true,
      distortion: true,
      motionBlur: 0.5
    });
    expect(cameraTasteOf(params)).toEqual({
      horizontalFov: 100,
      shakeScale: 0.25
    });
    // Motion blur above 0 asks the frame for MRT velocity (quality-tiers.md, "Shared inputs").
    expect(params['scenePass.velocity']).toBe(true);
    expect(sameLens(lens, CLASSIC_LENS)).toBe(false);
    expect(sameLens(lensSetupOf(params), lens)).toBe(true);
  });

  test('values out of range are clamped, unknown kinds are off', () => {
    expect(
      lensSetupOf({ 'dof.kind': 'tilt', 'motionBlur.amount': 3 })
    ).toMatchObject({ dof: null, motionBlur: 1 });
    expect(
      cameraTasteOf({ 'camera.horizontalFov': 200, 'camera.shakeScale': -1 })
    ).toEqual({
      horizontalFov: 110,
      shakeScale: 0
    });
  });
});
