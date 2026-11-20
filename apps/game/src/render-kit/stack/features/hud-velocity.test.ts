// T-457 attempt 2: screen-anchored HUD materials carry the zero-motion override only while the scene pass writes MRT
// velocity, recompile when it changes, and leave the registry when disposed; Classic (no velocity) keeps no override.
// spec: docs/modern-rendering/lens-effects.md#motion-blur-motion-blur-amount
import { describe, expect, test } from 'bun:test';
import { MeshBasicNodeMaterial, SpriteNodeMaterial } from 'three/webgpu';

import { markScreenAnchored, screenAnchoredCount, setVelocityWritten } from './hud-velocity.ts';

describe('screen-anchored draws write no motion', () => {
  test('the override follows the velocity attachment, three times, and a disposed material is forgotten', () => {
    setVelocityWritten(false);

    const bars = new MeshBasicNodeMaterial({ transparent: true });
    const tag = new SpriteNodeMaterial({ transparent: true });
    const before = screenAnchoredCount();

    markScreenAnchored(bars);
    markScreenAnchored(tag);
    expect(bars.mrtNode).toBeNull();
    expect(screenAnchoredCount()).toBe(before + 2);

    for (let cycle = 0; cycle < 3; cycle += 1) {
      const version = bars.version;

      setVelocityWritten(true);
      expect(bars.mrtNode).not.toBeNull();
      expect(tag.mrtNode).toBe(bars.mrtNode);
      expect(Object.keys(bars.mrtNode?.outputNodes ?? {}).toSorted()).toEqual(['output', 'velocity']);
      expect(bars.version).toBeGreaterThan(version);
      setVelocityWritten(false);
      expect(bars.mrtNode).toBeNull();
    }

    bars.dispose();
    tag.dispose();
    expect(screenAnchoredCount()).toBe(before);
  });
});
