// T-453: which pieces of the frame backbone a resolved settings mix builds (frame.md, "The frame backbone as built";
// quality-tiers.md, "Shared inputs, derived, not a setting"), and the frame inputs registry.
// spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
import {
  applyToAll,
  resolveSettings
} from '@botzin/graphics-presets/resolve-settings';
import { SettingsError } from '@botzin/graphics-presets/settings';
import { describe, expect, test } from 'bun:test';

import {
  CLASSIC_FRAME,
  createFrameInputs,
  type FrameSetup,
  frameSetupOf,
  sameFrame
} from './frame-setup.ts';

/** The frame setup of all-classic plus `choice`. */
const frameOf = (choice: Readonly<Record<string, unknown>>) => {
  const resolved = resolveSettings({ ...applyToAll('classic'), ...choice });

  if (resolved instanceof SettingsError) throw resolved;

  return frameSetupOf(resolved.params);
};

describe('the frame backbone a mix builds', () => {
  test('all-classic builds nothing: the baked lights, no pre-pass, no pyramid, no velocity', () => {
    expect(frameOf({})).toEqual(CLASSIC_FRAME);
    expect(CLASSIC_FRAME).toEqual({
      depthPyramid: false,
      lightingModel: 'baked',
      prePassScale: null,
      velocity: false
    });
  });

  test('Shadow quality above classic turns the real-time lighting model on, and nothing else', () => {
    for (const level of ['low', 'medium', 'high', 'ultra']) {
      const frame = frameOf({ shadowQuality: level });

      expect(frame.lightingModel).toBe('realtime');
      expect(frame.depthPyramid).toBe(false);
      expect(frame.velocity).toBe(false);
    }

    // `low` has no contact shadows and a light pool, so nothing reads a pre-pass; `medium` has the light buffer (0.5),
    // `high` contact shadows (1).
    expect(frameOf({ shadowQuality: 'low' }).prePassScale).toBeNull();
    expect(frameOf({ shadowQuality: 'medium' }).prePassScale).toBe(0.5);
    expect(frameOf({ shadowQuality: 'high' }).prePassScale).toBe(1);
  });

  test('the pre-pass takes its largest consumer scale; the pyramid only for the pyramid reflection march', () => {
    expect(frameOf({ aoQuality: 'low' }).prePassScale).toBeNull();
    // AO needs the real-time lighting model (T-458, `ambient-needs-realtime-lighting`).
    expect(frameOf({ aoQuality: 'medium' }).prePassScale).toBeNull();
    expect(frameOf({ aoQuality: 'medium', shadowQuality: 'low' })).toEqual({
      ...CLASSIC_FRAME,
      lightingModel: 'realtime',
      prePassScale: 0.5
    });
    expect(frameOf({ reflectionQuality: 'low' }).prePassScale).toBeNull();
    expect(frameOf({ reflectionQuality: 'medium' })).toEqual({
      ...CLASSIC_FRAME,
      prePassScale: 0.5
    });
    expect(frameOf({ reflectionQuality: 'high' })).toEqual({
      ...CLASSIC_FRAME,
      depthPyramid: true,
      prePassScale: 0.5
    });
    // T-459 attempt 2: Reflection quality ultra marches at 0.75 (its per-pass budget).
    expect(frameOf({ reflectionQuality: 'ultra' })).toEqual({
      ...CLASSIC_FRAME,
      depthPyramid: true,
      prePassScale: 0.75
    });
    expect(
      frameOf({ aoQuality: 'medium', reflectionQuality: 'ultra' }).prePassScale
    ).toBe(0.75);
  });

  test('velocity follows a temporal anti-aliasing or a motion blur above 0', () => {
    expect(frameOf({ motionBlur: 0.5 })).toEqual({
      ...CLASSIC_FRAME,
      velocity: true
    });
    expect(frameOf({ antiAliasing: 'medium' }).velocity).toBe(false);
    expect(frameOf({ antiAliasing: 'high' }).velocity).toBe(true);
    expect(frameOf({ antiAliasing: 'ultra' }).velocity).toBe(true);
  });

  test('every setting at ultra builds every piece', () => {
    const resolved = resolveSettings(applyToAll('ultra'));

    if (resolved instanceof SettingsError) throw resolved;
    expect(frameSetupOf(resolved.params)).toEqual({
      depthPyramid: true,
      lightingModel: 'realtime',
      prePassScale: 1,
      velocity: true
    });
  });

  test('a pyramid is never asked for without its pre-pass, and sameFrame compares every field', () => {
    expect(
      frameSetupOf({ depthPyramid: true, 'prePass.scale': null }).depthPyramid
    ).toBe(false);

    const full: FrameSetup = {
      depthPyramid: true,
      lightingModel: 'realtime',
      prePassScale: 1,
      velocity: true
    };

    expect(sameFrame(full, { ...full })).toBe(true);
    for (const key of Object.keys(full) as (keyof FrameSetup)[]) {
      expect(sameFrame(full, { ...full, [key]: CLASSIC_FRAME[key] })).toBe(
        false
      );
    }
  });
});

describe('the frame inputs registry', () => {
  test('lists built inputs in the declared order and names what is missing', () => {
    const inputs = createFrameInputs<string>();

    expect(inputs.list()).toEqual([]);
    expect(inputs.require('prePassDepth')).toBeInstanceOf(Error);
    inputs.set('velocity', 'v');
    inputs.set('prePassDepth', 'd');
    expect(inputs.list()).toEqual(['prePassDepth', 'velocity']);
    expect(inputs.require('prePassDepth')).toBe('d');
    inputs.delete('prePassDepth');
    expect(inputs.get('prePassDepth')).toBeUndefined();
    expect(inputs.list()).toEqual(['velocity']);
  });
});
