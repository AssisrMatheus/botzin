// spec: docs/specs/ui/gamepad.md#outside-the-match
// Design section 7, checks 7 (the container half), 9 and 10: nothing shows until a pad is used; the waking press only
// shows the ring; A clicks with a visible press; the keyboard types "Ab1", deletes, respects maxLength and submits with
// Enter; any other input removes the ring, the keyboard and every pad attribute.
import { flush, render } from '@botzin/ui-testing/render';
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { createSignal } from 'solid-js';

import type { InputMode, InputModeState } from '../input/input-mode.ts';

import {
  createPadState,
  createPadTuning,
  PAD,
  type PadEdge,
  type PadEdgeListener,
  type PadFrameListener
} from '../input/pad-state.ts';
import { PadMenuContainer } from './PadMenuContainer.tsx';

/**
 * A page's input mode driven by the test: `set` flips the mode, `edge` sends a pad edge.
 * @returns the state and the drivers
 */
const fakeInput = () => {
  const [mode, setMode] = createSignal<InputMode>('pointer');
  let current: InputMode = 'pointer';
  const changes = new Set<(next: InputMode, previous: InputMode) => void>();
  const edges = new Set<PadEdgeListener>();
  const frames = new Set<PadFrameListener>();
  const state = createPadState();
  state.connected = true;
  const input: InputModeState = {
    /** The mode, read synchronously. */
    current: () => current,
    /** Nothing to release. */
    dispose: () => undefined,
    mode,
    /** Adds a mode listener. */
    onChange(listener) {
      changes.add(listener);
      return () => changes.delete(listener);
    },
    pad: {
      /** A pad is always connected here. */
      connected: () => true,
      /** No match owns the pad. */
      inMatch: () => false,
      /** Connections never change here. */
      onConnection: () => () => undefined,
      /** Adds an edge listener. */
      onEdge(listener) {
        edges.add(listener);
        return () => edges.delete(listener);
      },
      /** Adds a frame listener. */
      onFrame(listener) {
        frames.add(listener);
        return () => frames.delete(listener);
      },
      /** No motors. */
      rumble: () => undefined,
      /** No match. */
      setInMatch: () => undefined,
      state,
      tuning: createPadTuning()
    },
    /** Flips the mode and calls the listeners, as the page does. */
    set(next) {
      if (next === current) return;
      const previous = current;
      current = next;
      setMode(next);
      document.documentElement.setAttribute('data-input-mode', next);
      for (const listener of changes) listener(next, previous);
    }
  };
  let now = 0;
  return {
    /**
     * Sends one edge at the next clock step (20 ms later).
     * @param control the control
     * @param edge press, release or repeat
     * @param wakes whether this press switched the mode
     */
    edge(control: number, edge: PadEdge = 'press', wakes = false) {
      now += 20;
      state.time[0] = now;
      state.modeChanged = wakes;
      for (const listener of edges) listener(control, edge, state);
      flush();
    },
    input,
    /**
     * Presses and releases a control 200 ms apart.
     * @param control the control
     */
    tap(control: number) {
      this.edge(control, 'press');
      now += 180;
      this.edge(control, 'release');
    }
  };
};

/** The rect of an element: `data-rect="x y w h"`, a grid cell for a keyboard key, else empty. */
function fakeRect(this: Element): DOMRect {
  const own = this.getAttribute('data-rect');
  let x = 0;
  let y = 0;
  let w = 0;
  let h = 0;
  if (own) [x = 0, y = 0, w = 0, h = 0] = own.split(' ').map(Number);
  else if (this.hasAttribute('data-pad-key')) {
    const keys = [
      ...(this.closest('[data-pad-keyboard]')?.querySelectorAll(
        '[data-pad-key]'
      ) ?? [])
    ];
    const index = keys.indexOf(this);
    [x, y, w, h] = [
      (index % 10) * 40,
      400 + Math.floor(index / 10) * 22,
      36,
      19
    ];
  } else if (this.hasAttribute('data-pad-keyboard') || this.id === 'stage')
    [x, y, w, h] = [0, 0, 800, 600];
  return new DOMRect(x, y, w, h);
}

/** Runs a frame callback at once, so the settled first focus lands inside the test step. */
const frameNow = (callback: FrameRequestCallback) => {
  callback(0);
  return 1;
};

let rects: undefined | { mockRestore: () => void };
let frames: undefined | { mockRestore: () => void };

beforeEach(() => {
  document.documentElement.setAttribute('data-input-mode', 'pointer');
  rects = spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    fakeRect
  );
  frames = spyOn(globalThis, 'requestAnimationFrame').mockImplementation(
    frameNow
  );
});

afterEach(() => {
  rects?.mockRestore();
  frames?.mockRestore();
  document.documentElement.removeAttribute('data-input-mode');
});

/**
 * Mounts a menu stage with two buttons and a name field, and the pad navigation over it.
 * @returns the drivers and the elements
 */
const mount = () => {
  const pad = fakeInput();
  const stage = document.createElement('div');
  stage.id = 'stage';
  stage.className = 'classic-menu-stage';
  stage.innerHTML = `
    <div id="frame">
      <button id="avatar" data-rect="0 0 100 20">Avatar</button>
      <div class="contents" data-pad-initial><button id="novice" data-rect="0 300 100 60">Novice</button></div>
      <button id="advanced" data-rect="200 300 100 60">Advanced</button>
      <input id="name" type="text" maxlength="3" data-rect="0 500 200 20" />
    </div>`;
  document.body.append(stage);
  /** Finds a control of the stage by its id. */
  const byId = (id: string): HTMLElement => {
    const element = stage.querySelector<HTMLElement>(`#${id}`);
    if (!element) throw new Error(`no #${id}`);
    return element;
  };
  const frame = byId('frame');
  const view = render(() => (
    <PadMenuContainer
      active={() => true}
      frame={frame}
      input={pad.input}
      revision={() => ''}
      stage={stage}
      zoom={() => 1}
    />
  ));
  return { byId, pad, stage, view };
};

/** The ring, when it exists. */
const ring = () => document.querySelector<HTMLElement>('[data-pad-ring]');

describe('PadMenuContainer', () => {
  test('nothing shows in pointer mode: no ring, no keyboard, no pad attribute', () => {
    const { pad, stage, view } = mount();
    pad.edge(PAD.a);
    expect(ring()).toBeNull();
    expect(document.querySelector('[data-pad-keyboard]')).toBeNull();
    expect(
      stage.querySelector('[data-pad-focus], [data-pad-pressed]')
    ).toBeNull();
    view.unmount();
    stage.remove();
  });

  test('the waking press shows the ring on the stamped control and clicks nothing', () => {
    const { byId, pad, stage, view } = mount();
    let clicks = 0;
    byId('novice').addEventListener('click', () => {
      clicks += 1;
    });
    pad.input.set('gamepad');
    flush();
    pad.edge(PAD.a, 'press', true);
    expect(clicks).toBe(0);
    expect(document.activeElement).toBe(byId('novice'));
    expect(byId('novice').hasAttribute('data-pad-focus')).toBe(true);
    expect(ring()?.hasAttribute('data-hidden')).toBe(false);
    expect(ring()?.style.translate).toBe('0px 300px');
    expect(ring()?.style.width).toBe('100px');
    view.unmount();
    stage.remove();
  });

  test('A clicks once with a visible press held until release; the D-pad moves the ring', () => {
    const { byId, pad, stage, view } = mount();
    pad.input.set('gamepad');
    flush();
    pad.edge(PAD.a, 'press', true);
    let clicks = 0;
    byId('novice').addEventListener('click', () => {
      clicks += 1;
    });
    pad.edge(PAD.a);
    expect(clicks).toBe(1);
    expect(byId('novice').hasAttribute('data-pad-pressed')).toBe(true);
    expect(ring()?.hasAttribute('data-pressed')).toBe(true);
    pad.edge(PAD.a, 'release');
    // Released 20 ms after the press: the feedback stays for its 100 ms minimum.
    expect(byId('novice').hasAttribute('data-pad-pressed')).toBe(true);
    pad.tap(PAD.right);
    expect(document.activeElement).toBe(byId('advanced'));
    expect(byId('advanced').hasAttribute('data-pad-focus')).toBe(true);
    expect(byId('novice').hasAttribute('data-pad-focus')).toBe(false);
    expect(ring()?.style.translate).toBe('200px 300px');
    view.unmount();
    stage.remove();
  });

  test('the keyboard types "Ab1", deletes, respects maxLength and submits with Enter', () => {
    const { byId, pad, stage, view } = mount();
    const field = byId('name') as HTMLInputElement;
    const edits: string[] = [];
    const keys: string[] = [];
    field.addEventListener('input', () => edits.push(field.value));
    field.addEventListener('keydown', (event) => keys.push(event.key));
    pad.input.set('gamepad');
    flush();
    pad.edge(PAD.a, 'press', true);
    pad.tap(PAD.down);
    expect(document.activeElement).toBe(field);
    pad.tap(PAD.a);
    const keyboard = document.querySelector('[data-pad-keyboard]');
    expect(keyboard?.getAttribute('aria-modal')).toBe('true');
    /** Focuses one key and presses A on it. */
    const type = (name: string) => {
      const key = keyboard?.querySelector<HTMLElement>(
        `[data-pad-key="${name}"]`
      );
      if (!key) throw new Error('no key ' + name);
      key.focus();
      pad.tap(PAD.a);
    };
    pad.tap(PAD.l3);
    type('A');
    type('b');
    type('1');
    expect(field.value).toBe('Ab1');
    pad.tap(PAD.x);
    expect(field.value).toBe('Ab');
    type('c');
    type('d');
    expect(field.value).toBe('Abc');
    expect(edits).toEqual(['A', 'Ab', 'Ab1', 'Ab', 'Abc']);
    expect(keyboard?.querySelector('[data-pad-echo]')?.textContent).toBe('Abc');
    pad.tap(PAD.start);
    expect(keys).toEqual(['Enter']);
    expect(document.querySelector('[data-pad-keyboard]')).toBeNull();
    expect(document.activeElement).toBe(field);
    view.unmount();
    stage.remove();
  });

  test('B closes the keyboard without submitting', () => {
    const { byId, pad, stage, view } = mount();
    const field = byId('name') as HTMLInputElement;
    const keys: string[] = [];
    field.addEventListener('keydown', (event) => keys.push(event.key));
    pad.input.set('gamepad');
    flush();
    field.focus();
    pad.tap(PAD.a);
    expect(document.querySelector('[data-pad-keyboard]')).not.toBeNull();
    pad.tap(PAD.b);
    expect(document.querySelector('[data-pad-keyboard]')).toBeNull();
    expect(keys).toEqual([]);
    view.unmount();
    stage.remove();
  });

  test('any other input returns the desktop look: no ring, no keyboard, no pad attribute, no pad focus', () => {
    const { byId, pad, stage, view } = mount();
    pad.input.set('gamepad');
    flush();
    pad.edge(PAD.a, 'press', true);
    pad.edge(PAD.a);
    expect(ring()).not.toBeNull();
    pad.input.set('pointer');
    flush();
    expect(ring()).toBeNull();
    expect(
      stage.querySelector('[data-pad-focus], [data-pad-pressed]')
    ).toBeNull();
    expect(document.activeElement).not.toBe(byId('novice'));
    view.unmount();
    stage.remove();
  });
});
