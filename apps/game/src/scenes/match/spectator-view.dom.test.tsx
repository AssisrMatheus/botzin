// spec: docs/specs/networking/classic-directory.md#live-spectators
// The spectator's free camera and trajectory preview controls: the defaults, the toggles, typing left alone, and the
// pose integration.
import { getHotkeyManager } from '@tanstack/hotkeys';
import { describe, expect, test } from 'bun:test';
import { PerspectiveCamera } from 'three/webgpu';

import {
  createSpectatorView,
  dragFreePose,
  FREE_MAX_STEP,
  FREE_SPEED,
  type FreePose,
  SPECTATOR_KEYS,
  stepFreePose
} from './spectator-view.ts';

/** A pose at the origin facing -Z. */
const origin = (): FreePose => ({ pitch: 0, x: 0, y: 0, yaw: 0, z: 0 });

describe('stepFreePose', () => {
  test('W moves along the view, D to the right, E up; Shift boosts; one step is capped', () => {
    const pose = origin();
    stepFreePose(pose, new Set([SPECTATOR_KEYS.forward]), 0.05);
    expect(pose.z).toBeCloseTo(-FREE_SPEED * 0.05);
    expect(pose.x).toBeCloseTo(0);
    stepFreePose(pose, new Set([SPECTATOR_KEYS.right]), 0.05);
    expect(pose.x).toBeCloseTo(FREE_SPEED * 0.05);
    stepFreePose(
      pose,
      new Set([SPECTATOR_KEYS.boost, SPECTATOR_KEYS.up]),
      0.05
    );
    expect(pose.y).toBeCloseTo(FREE_SPEED * 4 * 0.05);
    const capped = origin();
    stepFreePose(capped, new Set([SPECTATOR_KEYS.forward]), 60);
    expect(capped.z).toBeCloseTo(-FREE_SPEED * FREE_MAX_STEP);
  });

  test('the arrows and a drag turn, and the pitch stays short of the poles', () => {
    const pose = origin();
    stepFreePose(pose, new Set([SPECTATOR_KEYS.lookLeft]), 0.1);
    expect(pose.yaw).toBeGreaterThan(0);
    dragFreePose(pose, 0, -100_000);
    expect(pose.pitch).toBeLessThanOrEqual(1.5);
  });
});

describe('createSpectatorView', () => {
  /** A view over a camera, with the clock and the changes it reported. */
  const setup = () => {
    const camera = new PerspectiveCamera();
    camera.position.set(1, 2, 3);
    const changes: unknown[] = [];
    let time = 0;
    const view = createSpectatorView({
      camera,
      /** The test clock. */
      now: () => time,
      /** Records the change. */
      onChange: (next) => changes.push(next)
    });
    const canvas = document.createElement('canvas');
    const detach = view.attach(window, canvas);

    return {
      /** Moves the clock on. */
      advance: (ms: number) => {
        time += ms;
      },
      camera,
      canvas,
      changes,
      detach,
      view
    };
  };
  /** Presses and releases a key on the window. */
  const tap = (code: string, init: KeyboardEventInit = {}) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { ...init, code }));
    window.dispatchEvent(new KeyboardEvent('keyup', { ...init, code }));
  };

  test('the preview is on and the camera is the match camera by default; T and C toggle', () => {
    const { changes, detach, view } = setup();
    expect(view.view()).toEqual({ freeCamera: false, trajectory: true });
    tap('KeyT');
    expect(view.view().trajectory).toBe(false);
    tap('KeyT');
    expect(view.view().trajectory).toBe(true);
    tap('KeyC');
    expect(view.view().freeCamera).toBe(true);
    expect(changes).toHaveLength(3);
    detach();
    tap('KeyT');
    expect(view.view().trajectory).toBe(true);
  });

  test('a modal ends spectator movement and drag until fresh input', () => {
    const { advance, camera, canvas, detach, view } = setup();
    tap('KeyC');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    canvas.dispatchEvent(new MouseEvent('mousedown'));
    const close = getHotkeyManager().activateScope('chat-input', {
      exclusive: true
    });
    try {
      tap('KeyT');
      tap('KeyC');
      canvas.dispatchEvent(new MouseEvent('mousedown'));
      expect(view.view()).toEqual({ freeCamera: true, trajectory: true });
    } finally {
      close();
    }
    try {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'KeyW', repeat: true })
      );
      const event = new MouseEvent('mousemove');
      Object.defineProperties(event, {
        movementX: { value: 10 },
        movementY: { value: 5 }
      });
      window.dispatchEvent(event);
      advance(50);
      view.place();
      expect(camera.position.z).toBe(3);
      expect(camera.rotation.y).toBe(0);
      tap('KeyT');
      expect(view.view().trajectory).toBe(false);
    } finally {
      detach();
    }
  });

  test('the free camera starts at the match camera and moves with held keys; typing and modifiers are ignored', () => {
    const { advance, camera, detach, view } = setup();
    const field = document.createElement('input');
    document.body.append(field);
    field.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, code: 'KeyC' })
    );
    expect(view.view().freeCamera).toBe(false);
    tap('KeyC', { ctrlKey: true });
    expect(view.view().freeCamera).toBe(false);
    tap('KeyC');
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    advance(50);
    view.place();
    expect(camera.position.x).toBeCloseTo(1);
    expect(camera.position.y).toBeCloseTo(2);
    expect(camera.position.z).toBeCloseTo(3 - FREE_SPEED * 0.05);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
    advance(50);
    view.place();
    expect(camera.position.z).toBeCloseTo(3 - FREE_SPEED * 0.05);
    field.remove();
    detach();
  });
});
