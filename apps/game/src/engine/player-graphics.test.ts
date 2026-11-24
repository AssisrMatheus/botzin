// spec: docs/specs/ui/classic-menu.md#options-access
import { expect, test } from 'bun:test';

import {
  attachPlayerGraphics,
  playerGraphicsSettings,
  setPlayerGraphics
} from './player-graphics.ts';

/** Saved and live preferences share one allowlist independent of any debug registry. */
test('ordinary settings survive a scene change and restricted settings cannot reach the renderer', () => {
  const updates: Record<string, unknown>[] = [];
  expect(setPlayerGraphics('targetFps', 60)).toBe(true);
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
