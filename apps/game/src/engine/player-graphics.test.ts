// spec: docs/specs/ui/classic-menu.md#options-access
import { expect, test } from 'bun:test';

import {
  applyBenchmarkGraphics,
  attachPlayerGraphics,
  playerGraphicsSettings,
  setPlayerGraphics
} from './player-graphics.ts';

/** Saved and live preferences share one allowlist independent of any debug registry. */
test('ordinary settings survive a scene change and restricted settings cannot reach the renderer', () => {
  const updates: Record<string, unknown>[] = [];
  expect(setPlayerGraphics('targetFps', 60)).toBe(true);
  expect(setPlayerGraphics('depthEffects', 'ultra')).toBe(false);
  expect(setPlayerGraphics('viewDistance', 'ultra')).toBe(false);
  expect(setPlayerGraphics('frame.view', 'depth')).toBe(false);
  expect(setPlayerGraphics('targetFps', Number.NaN)).toBe(false);
  expect(setPlayerGraphics('cameraShake', -999)).toBe(false);
  expect(new Set(playerGraphicsSettings.map((row) => row.id)).size).toBe(
    playerGraphicsSettings.length
  );
  const detach = attachPlayerGraphics({
    /** The fixture has no renderer overrides. */
    get: () => undefined,
    /** Records a live edit. */
    set: (id, value) => updates.push({ [id]: value }),
    /** Records the choices applied at match entry. */
    setMany: (values) => updates.push({ ...values })
  });
  try {
    expect(updates).toEqual([{ targetFps: 60 }]);
    expect(setPlayerGraphics('limitFps', true)).toBe(true);
    expect(updates.at(-1)).toEqual({ limitFps: true });
  } finally {
    detach();
  }
});

/** A failed final candidate cannot leave any partial benchmark settings in the active scene. */
// spec: docs/specs/ui/classic-menu.md#graphics-benchmark
test('benchmark settings are validated together and applied once', () => {
  const batches: Record<string, unknown>[] = [];
  const detach = attachPlayerGraphics({
    /** Leaves renderer defaults untouched. */
    get: () => undefined,
    /** Detects partial writes. */
    set: () => {
      throw new Error('Unexpected single setting write');
    },
    /** Records the complete transaction. */
    setMany: (values) => batches.push({ ...values })
  });
  try {
    batches.length = 0;
    expect(
      applyBenchmarkGraphics({ limitFps: false, viewDistance: 'ultra' })
    ).toBe(false);
    expect(batches).toHaveLength(0);
    expect(applyBenchmarkGraphics({ limitFps: false, targetFps: 70 })).toBe(
      true
    );
    expect(batches).toEqual([{ limitFps: false, targetFps: 70 }]);
  } finally {
    detach();
  }
});
