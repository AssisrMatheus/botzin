// Exercises the physical keyboard through the match's mounted HUD and device listener.
import { flush, render } from '@botzin/ui-testing/render';
import { getHotkeyManager } from '@tanstack/hotkeys';
import { expect, mock, test } from 'bun:test';

import { createControls, tabPlayersSlot } from './scenes/match/controls.ts';
import { attachDemoKeys, createDemoSpeed } from './scenes/match/demo/keys.ts';
import { busInMatch } from './shell/match-hud/hud-test-support.tsx';
import { MatchHud } from './shell/match-hud/MatchHud.tsx';
import {
  loadCustomHotkeys,
  shortcutStore
} from './shell/shortcuts/bindings.ts';

/** Delivers a real DOM keyboard edge with separate layout key and physical position. */
const press = (key: string, code: string, type = 'keydown') => {
  document.body.dispatchEvent(
    new KeyboardEvent(type, { bubbles: true, cancelable: true, code, key })
  );
  flush();
};

test('movement uses position, opening the sheet releases held controls, and a saved sequence dispatches Tab once', () => {
  const view = render(() => (
    <main>
      <MatchHud bus={busInMatch()} />
    </main>
  ));
  const controls = createControls();
  const detach = controls.attach(window);
  try {
    press('z', 'KeyW');
    expect(controls.sample().axes[1]).toBe(1);
    press('F1', 'F1');
    expect(view.container.querySelector('dialog[open]')).toBeTruthy();
    expect(controls.sample().axes[1]).toBe(0);
    press('Tab', 'Tab');
    expect(controls.sample().equipSlot).toBeNull();
    press('F1', 'F1', 'keyup');
    press('F1', 'F1');
    expect(view.container.querySelector('dialog')).toBeNull();
    expect(shortcutStore.setCustomHotkey('Tab', ['H', 'H'])).toEqual([]);
    expect(loadCustomHotkeys().Tab).toEqual(['H', 'H']);
    press('Tab', 'Tab');
    expect(controls.sample().equipSlot).toBeNull();
    press('h', 'KeyH');
    press('h', 'KeyH', 'keyup');
    expect(controls.sample().equipSlot).toBeNull();
    press('h', 'KeyH');
    expect(controls.sample().equipSlot).toBe(tabPlayersSlot);
    expect(
      shortcutStore.findConflicts('F2', ['H', 'H']).map((command) => command.id)
    ).toContain('Tab');
  } finally {
    shortcutStore.resetCustomHotkey('Tab');
    detach();
    view.unmount();
  }
});

test('recording in the sheet rejects a conflicting binding and saves a new chord', () => {
  const view = render(() => (
    <main>
      <MatchHud bus={busInMatch()} />
    </main>
  ));
  const controls = createControls();
  const detach = controls.attach(window);
  try {
    press('F1', 'F1');
    expect(
      view.container.querySelector('[data-testid=shortcut-help]')
    ).toBeTruthy();
    view.getByRole('button', { name: 'Edit keys' }).click();
    flush();
    const change = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Next Bot"]'
    );
    expect(change).toBeTruthy();
    change?.click();
    press('q', 'KeyQ');
    press('Enter', 'Enter');
    expect(
      view.container.querySelector('dialog [role=status]')?.textContent
    ).toBe('Shortcut already in use');
    expect(shortcutStore.get('Tab')?.hotkey).toBe('Tab');
    press('Backspace', 'Backspace');
    press('j', 'KeyJ');
    press('Enter', 'Enter');
    expect(loadCustomHotkeys().Tab).toBe('J');
  } finally {
    shortcutStore.resetCustomHotkey('Tab');
    detach();
    view.unmount();
  }
});

// spec: docs/specs/ui/hud.md#keyboard-shortcuts
test('the sheet edits demo bindings and exclusive playback keeps Escape out of the match menu', () => {
  const view = render(() => <MatchHud bus={busInMatch()} />);
  const detachControls = createControls().attach(window);
  const stop = mock(() => undefined);
  const detachRecording = attachDemoKeys(window, {
    record: { start: mock(() => undefined), stop }
  });
  const speed = createDemoSpeed();
  const exit = mock(() => undefined);
  let detachPlayback: (() => void) | undefined;

  try {
    const registrations = getHotkeyManager().registrations.state;
    expect(
      [...registrations.values()].filter(
        ({ options }) => options.appHotkeyId === 'demoStart'
      )
    ).toHaveLength(1);
    expect(
      [...registrations.values()].filter(
        ({ options }) => options.appHotkeyId === 'demoExit'
      )
    ).toHaveLength(0);

    press('F1', 'F1');
    press('F1', 'F1', 'keyup');
    view.getByRole('button', { name: 'Edit keys' }).click();
    flush();
    expect(
      view.container.querySelector('button[aria-label="Start recording"]')
    ).toBeTruthy();
    const pause = view.container.querySelector<HTMLButtonElement>(
      'button[aria-label="Pause or resume playback"]'
    );
    expect(pause).toBeTruthy();
    pause?.click();
    press('p', 'KeyP');
    press('p', 'KeyP', 'keyup');
    press('Enter', 'Enter');
    press('Enter', 'Enter', 'keyup');
    expect(loadCustomHotkeys().demoPause).toBe('P');
    press('F1', 'F1');
    press('F1', 'F1', 'keyup');
    expect(view.container.querySelector('dialog')).toBeNull();

    detachPlayback = attachDemoKeys(window, { playback: { exit, speed } });
    press('F4', 'F4');
    press('F4', 'F4', 'keyup');
    press('F1', 'F1');
    press('F1', 'F1', 'keyup');
    expect(stop).toHaveBeenCalledTimes(0);
    expect(view.container.querySelector('dialog')).toBeNull();
    press('p', 'KeyP');
    expect(speed.speed()).toBe(1);
    press('p', 'KeyP', 'keyup');
    expect(speed.speed()).toBe(0);
    press('Escape', 'Escape');
    expect(exit).toHaveBeenCalledTimes(0);
    press('Escape', 'Escape', 'keyup');
    expect(exit).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('dialog')).toBeNull();

    detachPlayback();
    detachPlayback = undefined;
    press('Escape', 'Escape');
    press('Escape', 'Escape', 'keyup');
    expect(view.container.querySelector('dialog[open]')).toBeTruthy();
  } finally {
    detachPlayback?.();
    detachRecording();
    detachControls();
    shortcutStore.resetCustomHotkey('demoPause');
    view.unmount();
  }
});

test('the right mouse button holds first person and the middle button holds the map camera', () => {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const controls = createControls();
  const detach = controls.attach(window);
  try {
    canvas.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, button: 2 })
    );
    expect(controls.view().firstPerson).toBe(true);
    canvas.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, button: 2 })
    );
    expect(controls.view().firstPerson).toBe(false);
    canvas.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, button: 1 })
    );
    expect(controls.view().blimp).toBe(true);
    canvas.dispatchEvent(
      new MouseEvent('mouseup', { bubbles: true, button: 1 })
    );
    expect(controls.view().blimp).toBe(false);
  } finally {
    detach();
    canvas.remove();
  }
});

test('unmatched mouse releases after a HUD click or scope reset keep fire released', () => {
  const view = render(() => (
    <main>
      <MatchHud bus={busInMatch()} />
    </main>
  ));
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  const controls = createControls();
  const detach = controls.attach(window, canvas);
  try {
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.body.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(controls.sample().fire).toBe(false);
    canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(controls.sample().fire).toBe(true);
    press('F1', 'F1');
    press('F1', 'F1', 'keyup');
    press('F1', 'F1');
    canvas.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(controls.sample().fire).toBe(false);
    expect(controls.sample().fire).toBe(false);
  } finally {
    detach();
    view.unmount();
    canvas.remove();
  }
});

// spec: docs/specs/ui/hud.md#keyboard-shortcuts
test('opening Escape discards queued actions and isolates mouse and keyboard until dismissal', () => {
  const view = render(() => <MatchHud bus={busInMatch()} />);
  const controls = createControls({ mouseSensitivity: 1, trayCount: 3 });
  const detach = controls.attach(window);
  /** Sends a relative mouse movement just as the window listener receives it. */
  const move = () => {
    const event = new MouseEvent('mousemove', { bubbles: true });
    Object.defineProperties(event, {
      movementX: { value: 25 },
      movementY: { value: 12 }
    });
    document.body.dispatchEvent(event);
  };
  try {
    press('w', 'KeyW');
    expect(controls.sample().axes[1]).toBe(1);
    window.dispatchEvent(new WheelEvent('wheel', { deltaY: 1 }));
    move();
    press('Escape', 'Escape');
    press('Escape', 'Escape', 'keyup');
    expect(view.container.querySelector('dialog[open]')).toBeTruthy();
    move();
    window.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
    window.dispatchEvent(new WheelEvent('wheel', { deltaY: 1 }));
    press('2', 'Digit2');
    expect(controls.sample()).toMatchObject({
      axes: [0, 0, 0],
      equipSlot: null,
      fire: false,
      pitch: 0,
      yaw: 0
    });
    // Loading and failed menu data both expose a close control.
    view.getByRole('button', { name: 'Cancel' }).click();
    flush();
    move();
    expect(controls.sample().yaw).not.toBe(0);
    window.dispatchEvent(new WheelEvent('wheel', { deltaY: -1 }));
    expect(controls.sample().equipSlot).toBe(1);
  } finally {
    detach();
    view.unmount();
  }
});
