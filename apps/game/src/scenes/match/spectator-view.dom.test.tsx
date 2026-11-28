// spec: docs/specs/networking/classic-directory.md#live-spectators
// The spectator's free camera and trajectory preview controls: the defaults, the toggles, typing left alone, and the
// pose integration.
import type { RenderSnapshot } from '@botzin/snapshot/types';

import { getHotkeyManager } from '@tanstack/hotkeys';
import { describe, expect, test } from 'bun:test';
import { PerspectiveCamera, Vector3 } from 'three/webgpu';

import {
  createSpectatorView,
  dragFreePose,
  FREE_MAX_STEP,
  FREE_SPEED,
  type FreePose,
  SPECTATOR_KEYS,
  stepFreePose
} from './spectator-view.ts';

/** A snapshot of bots `[id, team, x, y, z, yaw]` (Torque position), interpolated at alpha 1. */
const snapshotOf = (
  bots: readonly (readonly [number, number, number, number, number, number])[]
) =>
  ({
    alpha: 1,
    entities: bots.map(([id, team, x, y, z, yaw]) => ({
      curr: { position: [x, y, z], yaw },
      id,
      kind: 'bot',
      prev: { position: [x, y, z], yaw },
      team
    }))
  }) as unknown as RenderSnapshot;

/** A pose at the origin facing -Z. */
const origin = (): FreePose => ({ pitch: 0, x: 0, y: 0, yaw: 0, z: 0 });

describe('stepFreePose', () => {
  test('W moves along the view, D to the right; E and Space go up, Q and both Shifts down, no boost; one step is capped', () => {
    const pose = origin();
    stepFreePose(pose, new Set([SPECTATOR_KEYS.forward]), 0.05);
    expect(pose.z).toBeCloseTo(-FREE_SPEED * 0.05);
    expect(pose.x).toBeCloseTo(0);
    stepFreePose(pose, new Set([SPECTATOR_KEYS.right]), 0.05);
    expect(pose.x).toBeCloseTo(FREE_SPEED * 0.05);
    expect(FREE_SPEED).toBe(24);
    for (const code of ['KeyE', 'Space']) {
      const climbing = origin();
      stepFreePose(climbing, new Set([code]), 0.05);
      expect(climbing.y).toBeCloseTo(FREE_SPEED * 0.05);
    }
    for (const code of ['KeyQ', 'ShiftLeft', 'ShiftRight']) {
      const sinking = origin();
      stepFreePose(sinking, new Set([code]), 0.05);
      expect(sinking.y).toBeCloseTo(-FREE_SPEED * 0.05);
    }
    // Shift is "down", never a speed boost: Shift with W moves at the plain speed.
    const shifted = origin();
    stepFreePose(shifted, new Set(['KeyW', 'ShiftLeft']), 0.05);
    expect(shifted.z).toBeCloseTo(-FREE_SPEED * 0.05);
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
      view.place(snapshotOf([]));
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
    view.place(snapshotOf([]));
    expect(camera.position.x).toBeCloseTo(1);
    expect(camera.position.y).toBeCloseTo(2);
    expect(camera.position.z).toBeCloseTo(3 - FREE_SPEED * 0.05);
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
    advance(50);
    view.place(snapshotOf([]));
    expect(camera.position.z).toBeCloseTo(3 - FREE_SPEED * 0.05);
    field.remove();
    detach();
  });
});

describe('the free camera orbit and player controls', () => {
  /** A view with a counter for the player's controls attaching and detaching. */
  const setup = () => {
    const camera = new PerspectiveCamera();
    const player = { attached: 0, detached: 0 };
    let time = 0;
    const view = createSpectatorView({
      camera,
      /** The test clock. */
      now: () => time,
      /** Reports the change. */
      onChange: () => 0,
      orbitDistance: 10,
      orbitHeight: 0
    });
    const detach = view.attach(window, document.createElement('canvas'), () => {
      player.attached += 1;

      return () => {
        player.detached += 1;
      };
    });
    const bots = snapshotOf([
      [5, 2, 100, 0, 0, 0],
      [3, 1, 0, 0, 0, 0],
      [4, 1, 20, 30, 7, 0]
    ]);

    return {
      /** Starts the player controls. */
      advance: (ms: number) => {
        time += ms;
      },
      bots,
      camera,
      detach,
      player,
      view
    };
  };
  /** Presses and releases a key on the window. */
  const tap = (code: string, init: KeyboardEventInit = {}) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { ...init, code }));
    window.dispatchEvent(new KeyboardEvent('keyup', { ...init, code }));
  };

  test('the player controls are attached outside the free camera and released inside it', () => {
    const { detach, player } = setup();
    expect(player).toEqual({ attached: 1, detached: 0 });
    tap('KeyC');
    expect(player).toEqual({ attached: 1, detached: 1 });
    tap('KeyC');
    expect(player).toEqual({ attached: 2, detached: 1 });
    detach();
    expect(player).toEqual({ attached: 2, detached: 2 });
  });

  test('a digit picks team A bots by id, Shift+digit team B, and the camera orbits the bot behind and above', () => {
    const { advance, bots, camera, detach, view } = setup();
    tap('KeyC');
    view.place(bots);
    tap('Digit2');
    advance(16);
    view.place(bots);
    // Team A's second bot is id 4 at Torque (20, 30, 7), scene (20, 7, -30); yaw 0 faces -Z, so the camera is behind (+Z)
    // and above (the start pitch looks down).
    expect(camera.position.x).toBeCloseTo(20);
    expect(camera.position.z).toBeGreaterThan(-30);
    expect(camera.position.y).toBeGreaterThan(7);
    expect(camera.position.distanceTo(new Vector3(20, 7, -30))).toBeCloseTo(10);
    tap('Digit1', { shiftKey: true });
    advance(16);
    view.place(bots);
    expect(camera.position.x).toBeCloseTo(100, -1);
    // No team B bot 2: ignored, the orbit stays on bot 1.
    tap('Digit2', { shiftKey: true });
    advance(16);
    view.place(bots);
    expect(camera.position.x).toBeCloseTo(100, -1);
    detach();
  });

  test('the orbit follows the bot as it moves', () => {
    const { advance, camera, detach, view } = setup();
    tap('KeyC');
    view.place(snapshotOf([[3, 1, 0, 0, 0, 0]]));
    tap('Digit1');
    view.place(snapshotOf([[3, 1, 50, 0, 0, 0]]));
    advance(16);
    view.place(snapshotOf([[3, 1, 50, 0, 0, 0]]));
    expect(camera.position.x).toBeCloseTo(50);
    detach();
  });

  test('Escape ends the orbit and is swallowed on both edges; without an orbit it passes', () => {
    const { advance, bots, camera, detach, view } = setup();
    const seen: string[] = [];
    /** A later bubbling listener, like the menu's hotkey. */
    const menu = (event: Event) => seen.push(event.type);
    window.addEventListener('keydown', menu);
    window.addEventListener('keyup', menu);
    tap('KeyC');
    view.place(bots);
    seen.length = 0;
    tap('Escape');
    expect(seen).toEqual(['keydown', 'keyup']);
    tap('Digit1');
    advance(16);
    view.place(bots);
    const at = camera.position.clone();
    seen.length = 0;
    tap('Escape');
    expect(seen).toEqual([]);
    // The camera stays where it is and flies freely: W moves it, not the old orbit.
    advance(16);
    view.place(bots);
    expect(camera.position.distanceTo(at)).toBeCloseTo(0);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    advance(50);
    view.place(bots);
    expect(camera.position.distanceTo(at)).toBeGreaterThan(0.5);
    // A second Escape, no orbit: untouched.
    seen.length = 0;
    tap('Escape');
    expect(seen).toEqual(['keydown', 'keyup']);
    window.removeEventListener('keydown', menu);
    window.removeEventListener('keyup', menu);
    detach();
  });

  test('the mouse turns the free camera while the pointer is locked or dragged', () => {
    const { advance, camera, detach, view } = setup();
    tap('KeyC');
    const canvas = document.createElement('canvas');
    let locks = 0;
    /** Counts the pointer lock request. */
    canvas.requestPointerLock = () => {
      locks += 1;

      return Promise.resolve();
    };
    const stop = view.attach(window, canvas);
    canvas.dispatchEvent(new MouseEvent('mousedown'));
    expect(locks).toBe(1);
    const event = new MouseEvent('mousemove');
    Object.defineProperties(event, {
      movementX: { value: 100 },
      movementY: { value: 0 }
    });
    window.dispatchEvent(event);
    advance(16);
    view.place(snapshotOf([]));
    expect(camera.rotation.y).toBeLessThan(0);
    stop();
    detach();
  });
});
