// Exercises the physical keyboard through the match's mounted HUD and device listener.
import { flush, render } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';

import { createControls, tabPlayersSlot } from './scenes/match/controls.ts';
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

// spec: docs/specs/ui/hud.md#keyboard-shortcuts
test('Escape released in the open F1 sheet closes it and returns the keys to the match', () => {
  const view = render(() => (
    <main>
      <MatchHud bus={busInMatch()} />
    </main>
  ));
  const controls = createControls();
  const detach = controls.attach(window);
  /** Delivers an Escape edge from the focused control inside the sheet, as a browser does under a modal dialog. */
  const escape = (type: string) => {
    const inside = view.container.querySelector('dialog[open] button');
    if (!(inside instanceof HTMLElement))
      throw new Error('no control in the sheet');
    inside.focus();
    inside.dispatchEvent(
      new KeyboardEvent(type, {
        bubbles: true,
        cancelable: true,
        code: 'Escape',
        key: 'Escape'
      })
    );
    flush();
  };
  try {
    press('F1', 'F1');
    press('F1', 'F1', 'keyup');
    const sheet = view.container.querySelector('dialog[open]');
    if (!(sheet instanceof HTMLDialogElement)) throw new Error('no sheet');
    // A browser's modal dialog closes on a close request (`showModal`); the test DOM has no `:modal`, so the sheet
    // reports it the way TanStack reads it, and the document-level hotkeys yield Escape to it as in Chrome.
    Object.defineProperty(sheet, 'closedBy', { value: 'closerequest' });
    escape('keydown');
    escape('keyup');
    expect(view.container.querySelector('dialog')).toBeNull();
    press('w', 'KeyW');
    expect(controls.sample().axes[1]).toBe(1);
    press('w', 'KeyW', 'keyup');
  } finally {
    detach();
    view.unmount();
  }
});

// spec: docs/specs/ui/hud.md#keyboard-shortcuts
test('a browser that closes the F1 sheet itself returns the keys to the match', () => {
  const view = render(() => (
    <main>
      <MatchHud bus={busInMatch()} />
    </main>
  ));
  const controls = createControls();
  const detach = controls.attach(window);
  try {
    press('F1', 'F1');
    press('F1', 'F1', 'keyup');
    const sheet = view.container.querySelector('dialog[open]');
    if (!(sheet instanceof HTMLDialogElement)) throw new Error('no sheet');
    // What `HTMLDialogElement.close()` does (the test DOM has no `close`): drop `open`, then fire `close`.
    sheet.removeAttribute('open');
    sheet.dispatchEvent(new Event('close'));
    flush();
    expect(view.container.querySelector('dialog')).toBeNull();
    press('w', 'KeyW');
    expect(controls.sample().axes[1]).toBe(1);
    press('w', 'KeyW', 'keyup');
  } finally {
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

// spec: docs/specs/ui/touch.md#laptop-touchpads
test('a touchpad swipe turns the camera by its raw deltas and a pinch zooms; a notch still cycles the tray', () => {
  const controls = createControls({ mouseSensitivity: 1, trayCount: 3 });
  const detach = controls.attach(window);
  /** Sends a cancelable wheel event with the legacy ticks a browser adds. */
  const wheel = (init: WheelEventInit, ticksX: number, ticksY: number) => {
    const event = new WheelEvent('wheel', { cancelable: true, ...init });
    Object.defineProperties(event, {
      wheelDeltaX: { value: ticksX },
      wheelDeltaY: { value: ticksY }
    });
    window.dispatchEvent(event);
    return event;
  };
  try {
    const swipe = wheel({ deltaX: 12.5, deltaY: -4 }, -37, 12);
    expect(swipe.defaultPrevented).toBe(true);
    const turned = controls.sample();
    expect(turned.equipSlot).toBeNull();
    expect(turned.yaw).toBeGreaterThan(0);
    expect(turned.pitch).toBeLessThan(0);
    // The same pixels of mouse motion turn the camera by the same amount.
    const mouse = createControls({ mouseSensitivity: 1, trayCount: 3 });
    mouse.mouseMove(12.5, -4);
    const moved = mouse.sample();
    expect(turned.yaw).toBe(moved.yaw);
    expect(turned.pitch).toBe(moved.pitch);
    // Fingers spreading: the third-person camera steps to first person, and the page does not zoom.
    const pinch = wheel({ ctrlKey: true, deltaY: -30 }, 0, 90);
    expect(pinch.defaultPrevented).toBe(true);
    expect(controls.view().firstPerson).toBe(true);
    expect(controls.sample().equipSlot).toBeNull();
  } finally {
    detach();
  }
  // A mouse notch, after the stream's gap, is the tray as before and leaves the page's default alone.
  const later = createControls({ trayCount: 3 });
  const detachLater = later.attach(window);
  try {
    const notch = wheel({ deltaY: -100 }, 0, 120);
    expect(notch.defaultPrevented).toBe(false);
    expect(later.sample().equipSlot).toBe(1);
  } finally {
    detachLater();
  }
});
