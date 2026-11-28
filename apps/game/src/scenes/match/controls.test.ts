import { getHotkeyManager } from '@tanstack/hotkeys';
import { describe, expect, test } from 'bun:test';

import { writePreferences } from '../../engine/device-preferences.ts';
import {
  createControls,
  gestureSlotBase,
  quantiseAngle,
  quantiseAxis,
  tabPlayersSlot
} from './controls.ts';
import { createInputSource } from './sim/input-source.ts';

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

  test('keyboard and mouse write the same camera flags on each edge', () => {
    const controls = createControls();
    controls.key('KeyE', true);
    controls.button(1, true);
    controls.button(1, false);
    expect(controls.view().firstPerson).toBe(false);
    controls.button(2, true);
    controls.key('KeyQ', true);
    controls.key('KeyQ', false);
    expect(controls.view().blimp).toBe(false);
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

  test('the capture click is consumed and the next locked press fires', () => {
    const calls: string[] = [];
    const target = Object.assign(new EventTarget(), {
      /** Records the lock request. */
      requestPointerLock: () => calls.push('lock')
    });
    const pointer = target as unknown as HTMLElement;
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
    target.dispatchEvent(Object.assign(new Event('mousedown'), { button: 0 }));
    expect(calls).toEqual(['lock']);
    expect(controls.sample().fire).toBe(false);
    documentStub.pointerLockElement = pointer;
    target.dispatchEvent(Object.assign(new Event('mouseup'), { button: 0 }));
    expect(controls.sample().fire).toBe(false);
    target.dispatchEvent(Object.assign(new Event('mousedown'), { button: 0 }));
    expect(controls.sample().fire).toBe(true);
    target.dispatchEvent(
      Object.assign(new Event('keydown'), { code: 'Escape', repeat: false })
    );
    expect(calls).toEqual(['lock', 'exit']);
    detach();
  });
});

describe('gestures (game.cs:1175 serverCmdPlayGr; chat commands, T-181)', () => {
  test('gesture 1..10 send the reserved slots once, and equip nothing', () => {
    for (let n = 1; n <= 10; n += 1) {
      const controls = createControls({ trayCount: 3 });

      controls.gesture(n);
      expect(controls.sample().equipSlot).toBe(gestureSlotBase + n);
      expect(controls.sample().equipSlot).toBeNull();
    }
  });

  test('numbers outside 1..10 send nothing', () => {
    const controls = createControls({ trayCount: 3 });

    for (const n of [0, 11, -1, 1.5, Number.NaN]) {
      controls.gesture(n);
      expect(controls.sample().equipSlot).toBeNull();
    }
  });

  test('the low-level equipment handler leaves modified digits to the gesture shortcut', () => {
    const controls = createControls({ trayCount: 3 });

    for (const code of ['Digit1', 'Digit5', 'Digit0']) {
      expect(controls.key(code, true, true)).toBe(false);
      expect(controls.sample().equipSlot).toBeNull();
    }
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

// T-161 oracle item 3, moved from shell/hud/player-list.test.ts with the file move (T-376): F2 is a control.
describe('F2', () => {
  test('the list starts open and F2 toggles it on the press (`playGui.cs:31`, `togglePlayerList` `default.bind.cs:42-46`)', () => {
    const controls = createControls();

    expect(controls.view().playerList).toBe(true);
    controls.key('F2', true);
    controls.key('F2', false);
    expect(controls.view().playerList).toBe(false);
    controls.key('F2', true);
    expect(controls.view().playerList).toBe(true);
  });
});

/**
 * Runs `body` with an exclusive scope active, so the `global` scope is not (a dialog or the Escape menu is open).
 * @param body the code to run while the scope is inactive
 */
const withScopeInactive = (body: () => void) => {
  const release = getHotkeyManager().activateScope('touch-test-dialog', {
    exclusive: true
  });
  try {
    body();
  } finally {
    release();
  }
};

// spec: docs/specs/ui/touch.md#the-controls-seam
describe('touch seam (design section 9, check 1)', () => {
  test('the stick rounds to the 1/16 lattice before the truncating pack', () => {
    const controls = createControls();
    controls.touch.axes(0.5, 0);
    expect(controls.sample().axes).toEqual([0.5, 0, 0]);
    // Mutation 2: -0.03 must not become -1/16.
    controls.touch.axes(-0.03, 0.03);
    expect(controls.sample().axes).toEqual([0, 0, 0]);
    controls.touch.axes(-0.5, 0.97);
    expect(controls.sample().axes).toEqual([-0.5, 1, 0]);
    controls.touch.axes(0.33, -0.33);
    expect(controls.sample().axes).toEqual([0.3125, -0.3125, 0]);
  });

  test('keys and the stick add, then clamp to 1', () => {
    const controls = createControls();
    controls.key('KeyD', true);
    controls.touch.axes(1, 0);
    expect(controls.sample().axes[0]).toBe(1);
    controls.touch.axes(-0.5, 0);
    expect(controls.sample().axes[0]).toBe(0.5);
  });

  test('with the global scope inactive every touch entry leaves the sample at rest (mutation 4)', () => {
    const controls = createControls({ trayCount: 3 });
    withScopeInactive(() => {
      controls.touch.axes(1, 1);
      controls.touch.look(100, 100);
      controls.touch.fire(true);
      controls.touch.jump();
      controls.touch.equip(2);
      controls.touch.cycle(1);
      controls.touch.nextBot();
      controls.touch.zoom(1);
      controls.touch.freeLook(true);
      controls.touch.togglePlayerList();
      controls.touch.toggleTrajectory();
    });
    expect(controls.sample()).toEqual({
      axes: [0, 0, 0],
      equipSlot: null,
      fire: false,
      firstPerson: false,
      freeLook: false,
      jump: false,
      pitch: 0,
      yaw: 0
    });
    expect(controls.view()).toMatchObject({
      blimp: false,
      firstPerson: false,
      freeLook: false,
      playerList: true,
      trajectoryMode: 0
    });
  });

  test('scope loss clears the stick and the zoom latch (mutation 5)', () => {
    const target = new EventTarget();
    Object.assign(globalThis, {
      document: {
        /** Does nothing: no pointer lock in the test. */
        exitPointerLock: () => undefined,
        pointerLockElement: null
      }
    });
    const controls = createControls();
    const detach = controls.attach(target as unknown as Window);
    controls.touch.axes(1, 1);
    controls.touch.zoom(1);
    controls.touch.freeLook(true);
    expect(controls.view().firstPerson).toBe(true);
    withScopeInactive(() => {
      expect(controls.sample().axes).toEqual([0, 0, 0]);
      expect(controls.view().firstPerson).toBe(false);
      expect(controls.view().freeLook).toBe(false);
    });
    detach();
  });

  test('fire(true) twice then fire(false) is exactly one held span (mutation 6)', () => {
    const controls = createControls();
    controls.touch.fire(true);
    expect(controls.sample().fire).toBe(true);
    controls.touch.fire(true);
    expect(controls.sample().fire).toBe(true);
    controls.touch.fire(false);
    expect(controls.sample().fire).toBe(false);
    controls.touch.fire(false);
    expect(controls.sample().fire).toBe(false);
    // A press and release between two samples still fires once, as a tapped mouse button does.
    controls.touch.fire(true);
    controls.touch.fire(false);
    expect(controls.sample().fire).toBe(true);
    expect(controls.sample().fire).toBe(false);
  });

  test('the zoom ladder visits blimp, third, 90, 45, 18, 9, 4.5 and stops at both ends', () => {
    const controls = createControls();
    /** The `rung` member. */
    const rung = () => {
      const view = controls.view();
      return view.blimp ? 'blimp' : view.firstPerson ? view.fov : 'third';
    };
    const seen: (number | string)[] = [rung()];
    for (let step = 0; step < 7; step += 1) {
      controls.touch.zoom(1);
      seen.push(rung());
    }
    expect(seen).toEqual(['third', 90, 45, 18, 9, 4.5, 4.5, 4.5]);
    const back: (number | string)[] = [];
    for (let step = 0; step < 8; step += 1) {
      controls.touch.zoom(-1);
      back.push(rung());
    }
    expect(back).toEqual([9, 18, 45, 90, 'third', 'blimp', 'blimp', 'blimp']);
  });

  // spec: docs/specs/ui/touch.md#gestures
  test('the scope (FIRE held) is the held e: first person while held, the pinched camera back on release', () => {
    const controls = createControls();
    controls.touch.scope(true);
    expect(controls.view().firstPerson).toBe(true);
    controls.touch.scope(false);
    expect(controls.view().firstPerson).toBe(false);
    controls.touch.zoom(-1);
    expect(controls.view().blimp).toBe(true);
    controls.touch.scope(true);
    expect(controls.view().blimp).toBe(false);
    expect(controls.view().firstPerson).toBe(true);
    // A second press while held changes nothing it would restore.
    controls.touch.scope(true);
    controls.touch.scope(false);
    expect(controls.view().blimp).toBe(true);
    expect(controls.view().firstPerson).toBe(false);
  });

  test('jump is one tapped press; equip, cycle and nextBot send their slots once', () => {
    const controls = createControls({ trayCount: 3 });
    controls.touch.jump();
    expect(controls.sample().jump).toBe(true);
    expect(controls.sample().jump).toBe(false);
    controls.touch.equip(2);
    expect(controls.sample().equipSlot).toBe(2);
    controls.touch.cycle(1);
    expect(controls.sample().equipSlot).toBe(0);
    controls.touch.cycle(-1);
    expect(controls.sample().equipSlot).toBe(2);
    controls.touch.equip(12);
    expect(controls.sample().equipSlot).toBeNull();
    controls.touch.nextBot();
    expect(controls.sample().equipSlot).toBe(tabPlayersSlot);
  });

  test('look moves yaw and pitch like the mouse; reset releases the trigger and the camera latches', () => {
    const controls = createControls();
    controls.touch.look(100, -40);
    const sample = controls.sample();
    expect(sample.yaw).toBe(quantiseAngle(100 * 0.005));
    expect(sample.pitch).toBe(quantiseAngle(-40 * 0.005));
    controls.touch.fire(true);
    controls.touch.zoom(-1);
    controls.touch.axes(1, 0);
    controls.touch.reset();
    expect(controls.view().blimp).toBe(false);
    const after = controls.sample();
    expect(after.axes).toEqual([0, 0, 0]);
    // Released after a press in the same move: a tap, so the charge fires (OPEN 3: the desktop behaviour).
    expect(after.fire).toBe(true);
    expect(controls.sample().fire).toBe(false);
  });

  test('the player list toggles from a tap and can start closed (OPEN 2)', () => {
    const controls = createControls();
    controls.touch.setPlayerList(false);
    expect(controls.view().playerList).toBe(false);
    controls.touch.togglePlayerList();
    expect(controls.view().playerList).toBe(true);
    controls.touch.toggleTrajectory();
    expect(controls.view().trajectoryMode).toBe(1);
  });
});

// spec: docs/specs/ui/gamepad.md#the-pad-seam
describe('pad seam (gamepad design section 7, check 4)', () => {
  test('pad.axes(0.5, 0) samples 0.5; with keyboard D it clamps to 1; it adds to the touch stick', () => {
    const controls = createControls();
    controls.pad.axes(0.5, 0);
    expect(controls.sample().axes).toEqual([0.5, 0, 0]);
    controls.key('KeyD', true);
    expect(controls.sample().axes[0]).toBe(1);
    controls.key('KeyD', false);
    controls.touch.axes(-0.25, 0);
    expect(controls.sample().axes[0]).toBe(0.25);
  });

  test('with the global scope inactive every pad entry leaves the sample at rest (mutation 7)', () => {
    const controls = createControls({ trayCount: 3 });
    withScopeInactive(() => {
      controls.pad.axes(1, 1);
      controls.pad.look(100, 100);
      controls.pad.fire(true);
      controls.pad.jump();
      controls.pad.cycle(1);
      controls.pad.nextBot();
      controls.pad.zoom(1);
      controls.pad.freeLook(true);
      controls.pad.toggleFirstPerson();
      controls.pad.togglePlayerList();
      controls.pad.toggleTrajectory();
    });
    expect(controls.sample()).toEqual({
      axes: [0, 0, 0],
      equipSlot: null,
      fire: false,
      firstPerson: false,
      freeLook: false,
      jump: false,
      pitch: 0,
      yaw: 0
    });
    expect(controls.view()).toMatchObject({
      blimp: false,
      firstPerson: false,
      freeLook: false,
      playerList: true,
      trajectoryMode: 0
    });
  });

  test('scope loss zeroes the pad stick and its free-look latch (mutation 8)', () => {
    const target = new EventTarget();
    Object.assign(globalThis, {
      document: {
        /** Does nothing: no pointer lock in the test. */
        exitPointerLock: () => undefined,
        pointerLockElement: null
      }
    });
    const controls = createControls();
    const detach = controls.attach(target as unknown as Window);
    controls.pad.axes(1, -1);
    controls.pad.freeLook(true);
    withScopeInactive(() => {
      expect(controls.sample().axes).toEqual([0, 0, 0]);
      expect(controls.view().freeLook).toBe(false);
    });
    expect(controls.sample().axes).toEqual([0, 0, 0]);
    detach();
  });

  test('pad.reset zeroes the stick and releases only the pad trigger', () => {
    const controls = createControls();
    controls.pad.axes(1, 0);
    controls.pad.fire(true);
    expect(controls.sample().fire).toBe(true);
    controls.pad.reset();
    const after = controls.sample();
    expect(after.axes).toEqual([0, 0, 0]);
    expect(after.fire).toBe(false);
    // The touch layer resetting (the mode switched to gamepad) never releases the trigger the pad holds.
    controls.pad.fire(true);
    controls.touch.reset();
    expect(controls.sample().fire).toBe(true);
    expect(controls.sample().fire).toBe(true);
  });

  test('toggleFirstPerson twice returns to third person', () => {
    const controls = createControls();
    controls.pad.zoom(1);
    controls.pad.zoom(1);
    expect(controls.view().fov).toBe(45);
    controls.pad.toggleFirstPerson();
    expect(controls.view().firstPerson).toBe(false);
    controls.pad.toggleFirstPerson();
    expect(controls.view()).toMatchObject({
      blimp: false,
      firstPerson: true,
      fov: 90
    });
    controls.pad.toggleFirstPerson();
    expect(controls.view().firstPerson).toBe(false);
  });

  test('pad, touch FIRE and the mouse share one trigger without a parity desync', () => {
    const controls = createControls();
    controls.pad.fire(true);
    expect(controls.sample().fire).toBe(true);
    // The mouse presses and releases while the pad holds: the trigger stays held throughout.
    controls.button(0, true);
    expect(controls.sample().fire).toBe(true);
    controls.button(0, false);
    expect(controls.sample().fire).toBe(true);
    controls.touch.fire(true);
    controls.pad.fire(false);
    expect(controls.sample().fire).toBe(true);
    controls.touch.fire(false);
    expect(controls.sample().fire).toBe(false);
    expect(controls.sample().fire).toBe(false);
    // Each device alone still holds and releases.
    controls.button(0, true);
    expect(controls.sample().fire).toBe(true);
    controls.button(0, false);
    expect(controls.sample().fire).toBe(false);
  });
});

// spec: docs/specs/game/scenes/match.md#precision
describe('precision (owner, 2026-11-28)', () => {
  /** One 100 px move on both axes, as yaw and pitch. */
  const look = (controls: ReturnType<typeof createControls>) => {
    controls.mouseMove(100, 100);
    const { pitch, yaw } = controls.sample();

    return [yaw, pitch];
  };
  const full = [quantiseAngle(0.5), quantiseAngle(0.5)];
  const half = [quantiseAngle(0.25), quantiseAngle(0.25)];

  test('the key halves yaw and pitch at the default 50 and releases', () => {
    writePreferences({ precision: 50, sensitivity: 100 });
    const controls = createControls();
    expect(look(controls)).toEqual(full);
    controls.key('precision', true);
    expect(look(controls)).toEqual(half);
    controls.key('precision', false);
    expect(look(controls)).toEqual(full);
  });

  test('the factor is the Precision setting', () => {
    writePreferences({ precision: 20, sensitivity: 100 });
    const controls = createControls();
    controls.key('precision', true);
    expect(look(controls)).toEqual([quantiseAngle(0.1), quantiseAngle(0.1)]);
    writePreferences({ precision: 50 });
  });

  test('a mouse side button holds it, and one device never releases another', () => {
    writePreferences({ precision: 50, sensitivity: 100 });
    const controls = createControls();
    controls.button(3, true);
    controls.key('precision', true);
    controls.button(3, false);
    expect(look(controls)).toEqual(half);
    controls.button(4, true);
    controls.key('precision', false);
    expect(look(controls)).toEqual(half);
    controls.button(4, false);
    expect(look(controls)).toEqual(full);
  });

  test('the pad holds it through its own bit and its right stick look is scaled', () => {
    writePreferences({ precision: 50, sensitivity: 100 });
    const controls = createControls();
    controls.pad.precision(true);
    controls.key('precision', true);
    controls.key('precision', false);
    controls.pad.look(100, 100);
    expect(controls.sample().yaw).toBe(quantiseAngle(0.25));
    controls.pad.reset();
    expect(look(controls)).toEqual(full);
  });

  test('touch look stays unscaled while another device holds precision', () => {
    writePreferences({ precision: 50, sensitivity: 100 });
    const controls = createControls();
    controls.key('precision', true);
    controls.touch.look(100, 100);
    expect(controls.sample().yaw).toBe(quantiseAngle(0.5));
  });

  test('a reset clears every holder', () => {
    writePreferences({ precision: 50, sensitivity: 100 });
    const target = new EventTarget();
    const controls = createControls();
    const detach = controls.attach(target as unknown as Window);
    controls.key('precision', true);
    controls.button(3, true);
    target.dispatchEvent(new Event('blur'));
    expect(look(controls)).toEqual(full);
    detach();
  });
});
