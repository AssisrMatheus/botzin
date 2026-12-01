import { describe, expect, test } from 'bun:test';

import {
  groundDropModeCell,
  groundDropParams,
  setFootIkSetting
} from './ground-drop-params.ts';

// spec: docs/specs/game/engine/animation.md#foot-ik-setting
describe('Foot IK setting and the groundDrop.mode lever (T-537)', () => {
  test('the setting picks ik or drop until a lever write overrides it', () => {
    expect(groundDropParams.mode).toBe('ik');
    setFootIkSetting(false);
    expect(groundDropParams.mode).toBe('drop');
    setFootIkSetting(true);
    expect(groundDropModeCell.read()).toBe('ik');
    groundDropModeCell.write('off');
    expect(groundDropParams.mode).toBe('off');
    setFootIkSetting(false);
    expect(groundDropParams.mode).toBe('off');
    groundDropModeCell.write('ik');
    expect(groundDropModeCell.read()).toBe('ik');
  });
});
