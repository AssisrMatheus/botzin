// T-457 attempt 2: screen-anchored HUD materials carry the zero-motion override only while the scene pass writes MRT
// velocity, recompile when it changes, and leave the registry when disposed; Classic (no velocity) keeps no override.
// spec: docs/modern-rendering/lens-effects.md#motion-blur-motion-blur-amount
import { describe, expect, test } from 'bun:test';
import { MeshBasicNodeMaterial, SpriteNodeMaterial } from 'three/webgpu';

import {
  markScreenAnchored,
  screenAnchoredCount,
  setVelocityWritten,
  withoutScreenAnchored
} from './hud-velocity.ts';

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
      expect(Object.keys(bars.mrtNode?.outputNodes ?? {}).toSorted()).toEqual([
        'output',
        'velocity'
      ]);
      expect(bars.version).toBeGreaterThan(version);
      setVelocityWritten(false);
      expect(bars.mrtNode).toBeNull();
    }

    bars.dispose();
    tag.dispose();
    expect(screenAnchoredCount()).toBe(before);
  });

  // spec: docs/modern-rendering/reflections.md#reflections-as-built-t-459
  test("another camera's draw (the planar reflection) runs with every screen-anchored material hidden, then restored", () => {
    const shown = new MeshBasicNodeMaterial();
    const hidden = new MeshBasicNodeMaterial();

    hidden.visible = false;
    markScreenAnchored(shown);
    markScreenAnchored(hidden);

    let during: boolean[] = [];

    withoutScreenAnchored(() => {
      during = [shown.visible, hidden.visible];
    });
    expect(during).toEqual([false, false]);
    expect([shown.visible, hidden.visible]).toEqual([true, false]);
    expect(() => {
      withoutScreenAnchored(() => {
        throw new Error('draw failed');
      });
    }).toThrow('draw failed');
    expect(shown.visible).toBe(true);
    shown.dispose();
    hidden.dispose();
  });

  // T-466: the nameplates' restart clear disposes the bar material and draws it again; it must be hidden again.
  test('registering again is a no-op, and a material disposed then reused is registered again', () => {
    setVelocityWritten(true);

    const bars = new MeshBasicNodeMaterial({ transparent: true });
    const before = screenAnchoredCount();

    markScreenAnchored(bars);
    markScreenAnchored(bars);
    expect(screenAnchoredCount()).toBe(before + 1);
    bars.dispose();
    expect(screenAnchoredCount()).toBe(before);
    markScreenAnchored(bars);
    expect(screenAnchoredCount()).toBe(before + 1);
    expect(bars.mrtNode).not.toBeNull();
    withoutScreenAnchored(() => {
      expect(bars.visible).toBe(false);
    });
    expect(bars.visible).toBe(true);
    bars.dispose();
    expect(screenAnchoredCount()).toBe(before);
    setVelocityWritten(false);
  });
});
