import { describe, expect, test } from 'bun:test';

import {
  createControls,
  gestureSlotBase,
  quantiseAngle,
  quantiseAxis,
  tabPlayersSlot
} from './controls.ts';
import { createInputSource } from './input-source.ts';

/** Presses a key, samples one move, releases it. */
const hold = (code: string) => {
  const controls = createControls({ trayCount: 3 });
  controls.key(code, true);
  const sample = controls.sample();
  controls.key(code, false);

  return { controls, sample };
};

describe('bindings of default.bind.cs:580-619', () => {
  test('a d w s fill the axes (moveleft/right/forward/backward)', () => {
    expect(hold('KeyA').sample.axes).toEqual([-1, 0, 0]);
    expect(hold('KeyD').sample.axes).toEqual([1, 0, 0]);
    expect(hold('KeyW').sample.axes).toEqual([0, 1, 0]);
    expect(hold('KeyS').sample.axes).toEqual([0, -1, 0]);
  });

  test('opposing keys cancel and release returns to neutral', () => {
    const controls = createControls();
    controls.key('KeyA', true);
    controls.key('KeyD', true);
    expect(controls.sample().axes).toEqual([0, 0, 0]);
    controls.key('KeyD', false);
    controls.key('KeyA', false);
    expect(controls.sample().axes).toEqual([0, 0, 0]);
  });

  test('space is the jump trigger (trigger 2), held while the count is odd, a tap still counts', () => {
    const controls = createControls();
    controls.key('Space', true);
    expect(controls.sample().jump).toBe(true);
    expect(controls.sample().jump).toBe(true);
    controls.key('Space', false);
    // Released after a held sample: even count, previous odd, so no trigger.
    expect(controls.sample().jump).toBe(false);
    controls.key('Space', true);
    controls.key('Space', false);
    expect(controls.sample().jump).toBe(true);
    expect(controls.sample().jump).toBe(false);
  });

  test('mouse button 0 is the fire trigger (trigger 0)', () => {
    const controls = createControls();
    controls.button(0, true);
    expect(controls.sample().fire).toBe(true);
    controls.button(0, false);
    expect(controls.sample().fire).toBe(false);
  });

  test('mouse motion accumulates into yaw and pitch once, scaled by 0.005 (0.002 in first person)', () => {
    const controls = createControls();
    controls.mouseMove(100, -40);
    controls.mouseMove(100, 0);
    const sample = controls.sample();
    expect(sample.yaw).toBe(quantiseAngle(200 * 0.005));
    expect(sample.pitch).toBe(quantiseAngle(-40 * 0.005));
    expect(controls.sample().yaw).toBe(0);
    controls.button(1, true);
    controls.mouseMove(100, 0);
    expect(controls.sample().yaw).toBe(quantiseAngle(100 * 0.002));
  });

  test('digits equip tray slots once; the wheel cycles with wrap (changeWeapon)', () => {
    const controls = createControls({ trayCount: 3 });
    controls.key('Digit2', true);
    expect(controls.sample().equipSlot).toBe(1);
    expect(controls.sample().equipSlot).toBeNull();
    controls.wheel(-1);
    expect(controls.sample().equipSlot).toBe(2);
    controls.wheel(-1);
    expect(controls.sample().equipSlot).toBe(0);
    controls.wheel(1);
    expect(controls.sample().equipSlot).toBe(2);
  });

  test('camera keys: e / mouse 1 first person, q / mouse 2 blimp, z free look, r zoom cycle, t trajectory', () => {
    const controls = createControls();
    controls.key('KeyE', true);
    controls.button(2, true);
    controls.key('KeyZ', true);
    expect(controls.view()).toMatchObject({
      blimp: true,
      firstPerson: true,
      freeLook: true
    });
    controls.key('KeyR', true);
    expect(controls.view().fov).toBe(45);
    controls.key('KeyR', true);
    expect(controls.view().fov).toBe(18);
    controls.key('KeyR', true);
    expect(controls.view().fov).toBe(9);
    controls.key('KeyT', true);
    controls.key('KeyT', true);
    controls.key('KeyT', true);
    expect(controls.view().trajectoryMode).toBe(0);
  });

  test('unbound keys are not consumed', () => {
    expect(createControls().key('KeyP', true)).toBe(false);
  });
});

describe('tabPlayers (default.bind.cs:54,597)', () => {
  test('tab sends the TabPlayers command once per press, as the reserved slot', () => {
    const controls = createControls({ trayCount: 3 });
    controls.key('Tab', true);
    expect(controls.sample().equipSlot).toBe(tabPlayersSlot);
    expect(controls.sample().equipSlot).toBeNull();
    controls.key('Tab', false);
    expect(controls.sample().equipSlot).toBeNull();
  });

  test('F2 toggles the player list; tab does not (togglePlayerList, default.bind.cs:42,596)', () => {
    const controls = createControls();
    controls.key('Tab', true);
    expect(controls.view().playerList).toBe(true);
    controls.key('F2', true);
    controls.key('F2', false);
    expect(controls.view().playerList).toBe(false);
    controls.key('F2', true);
    expect(controls.view().playerList).toBe(true);
  });
});

describe('Move lattice', () => {
  test('axes and angles land on the lattice the sim decodes to', () => {
    expect(quantiseAxis(0.01)).toBe(0);
    expect(quantiseAxis(-0.01)).toBe(-0.0625);
    expect(quantiseAxis(5)).toBe(1);
    expect(quantiseAngle(0.1)).toBe(
      Math.fround(1043 * 0.000_095_873_799_242_852_57)
    );
    expect(quantiseAngle(-0.1)).toBe(
      Math.fround(-1043 * 0.000_095_873_799_242_852_57)
    );
    expect(quantiseAngle(4)).toBe(
      Math.fround(-23_815 * 0.000_095_873_799_242_852_57)
    );
  });
});

describe('input source with controls', () => {
  test('every client gets the sampled move; the scripted trigger still ORs in', () => {
    const controls = createControls();
    controls.key('KeyW', true);
    const source = createInputSource({ clientIds: [0, 1], controls });
    const inputs = source({} as never, 0);
    expect(inputs.map((input) => input.clientId)).toEqual([0, 1]);
    expect(inputs.every((input) => input.axes[1] === 1)).toBe(true);
  });

  test('a hot-seat tab press reaches only the client whose turn it is', () => {
    const controls = createControls();
    controls.key('Tab', true);
    const source = createInputSource({ clientIds: [0, 1], controls });
    const inputs = source({ hud: { turnClient: 1 } } as never, 0);
    expect(inputs.map((input) => input.equipSlot)).toEqual([
      null,
      tabPlayersSlot
    ]);
  });
});

describe('T-151: look routing, zoom and pointer lock', () => {
  test('the mouse amount uses the FOV last given to setFov: the default until first person is held', () => {
    const controls = createControls();
    controls.key('KeyR', true);
    controls.mouseMove(100, 0);
    // Zoomed to 45 but in third person: `$cameraFov` is still 90, so the amount is 100 * 1 * 0.005.
    expect(controls.sample().yaw).toBe(quantiseAngle(0.5));
    controls.key('KeyE', true);
    controls.mouseMove(100, 0);
    // First person with 45: 100 * (45 / 90) * 0.002.
    expect(controls.sample().yaw).toBe(quantiseAngle(0.1));
  });

  test('a routed look reaches only the client whose turn it is', () => {
    const controls = createControls();
    controls.mouseMove(10, 10);
    const source = createInputSource({
      clientIds: [0, 1],
      controls,
      /** The routed deltas. */
      look: () => ({ pitch: 0.25, yaw: -0.5 })
    });
    const inputs = source({ hud: { turnClient: 1 } } as never, 0);
    expect(inputs.map((input) => [input.yaw, input.pitch])).toEqual([
      [0, 0],
      [-0.5, 0.25]
    ]);
  });

  test('a click on the pointer element requests the lock; Escape releases it', () => {
    const calls: string[] = [];
    const listeners = new Map<string, () => void>();
    const pointer = {
      /** Records the listener. */
      addEventListener: (name: string, listener: () => void) => {
        listeners.set(name, listener);
      },
      /** Forgets the listener. */
      removeEventListener: (name: string) => {
        listeners.delete(name);
      },
      /** Records the lock request. */
      requestPointerLock: () => {
        calls.push('lock');
      }
    } as unknown as HTMLElement;
    const target = new EventTarget();
    const documentStub = {
      /** Records the release. */
      exitPointerLock: () => {
        calls.push('exit');
      },
      pointerLockElement: null as unknown
    };
    Object.assign(globalThis, { document: documentStub });
    const controls = createControls();
    const detach = controls.attach(target as unknown as Window, pointer);
    listeners.get('mousedown')?.();
    expect(calls).toEqual(['lock']);
    // While the lock is held, Escape exits it.
    documentStub.pointerLockElement = pointer;
    target.dispatchEvent(
      Object.assign(new Event('keydown'), { code: 'Escape', repeat: false })
    );
    expect(calls).toEqual(['lock', 'exit']);
    detach();
    expect(listeners.size).toBe(0);
  });
});

describe('gestures (default.bind.cs:609-618, serverCmdPlayGr)', () => {
  test('ctrl 1..0 send gesture 1..10 as the reserved slots, once per press, and equip nothing', () => {
    const codes = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map(
      (digit) => `Digit${digit}`
    );

    codes.forEach((code, index) => {
      const controls = createControls({ trayCount: 3 });

      controls.key(code, true, true);
      expect(controls.sample().equipSlot).toBe(gestureSlotBase + index + 1);
      expect(controls.sample().equipSlot).toBeNull();
      controls.key(code, false, true);
      expect(controls.sample().equipSlot).toBeNull();
    });
  });

  test('a digit without ctrl still equips the tray slot', () => {
    const controls = createControls({ trayCount: 3 });

    controls.key('Digit2', true);
    expect(controls.sample().equipSlot).toBe(1);
  });

  test('the gesture slots clear the tray (0..9) and TabPlayers (255)', () => {
    expect(gestureSlotBase + 1).toBeGreaterThan(9);
    expect(gestureSlotBase + 10).toBeLessThan(tabPlayersSlot);
  });
});
