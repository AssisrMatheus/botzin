// spec: docs/specs/ui/touch.md#the-touch-layer
// Design section 9, checks 6 and 7 at the container: the layer mounts with the stick invisible at rest, FIRE shows only
// on this client's own active turn (mutation 7), touch pointers drive the controls through the port, MENU calls the
// match's Escape, and a touch-only device starts with the player list closed.
import { flush, screen } from '@botzin/ui-testing/render';
import { settleTweens } from '@botzin/ui-testing/time';
import { describe, expect, test } from 'bun:test';

import type { InputMode } from '../input/input-mode.ts';
import type { TouchControls } from './touch-port.ts';

import { ClassicMatchContext } from '../classic-menu/match-context.ts';
import { chat } from '../hud/chat-store.ts';
import {
  busInMatch,
  matchAt,
  renderHud
} from '../match-hud/hud-test-support.tsx';
import { createTouchPort } from './touch-port.ts';
import { createTouchTuning } from './touch-tuning.ts';
import { TouchLayerContainer } from './TouchLayerContainer.tsx';

/**
 * Controls that record every call.
 * @returns the controls and the calls
 */
const recordingControls = () => {
  const calls: string[] = [];
  /**
   * A recorder for one entry.
   * @param name the entry
   * @returns the recorder
   */
  const entry =
    (name: string) =>
    (...values: unknown[]) => {
      calls.push(`${name}(${values.map(String).join(',')})`);
    };
  const controls: TouchControls = {
    axes: entry('axes'),
    cycle: entry('cycle'),
    equip: entry('equip'),
    fire: entry('fire'),
    freeLook: entry('freeLook'),
    jump: entry('jump'),
    look: entry('look'),
    nextBot: entry('nextBot'),
    reset: entry('reset'),
    scope: entry('scope'),
    setPlayerList: entry('setPlayerList'),
    togglePlayerList: entry('togglePlayerList'),
    toggleTrajectory: entry('toggleTrajectory'),
    zoom: entry('zoom')
  };
  return { calls, controls };
};

/**
 * Sends one touch pointer event to an element.
 * @param target the element
 * @param type the event type
 * @param id the pointer id
 * @param x the client x
 * @param y the client y
 */
const touch = (
  target: Element,
  type: string,
  id: number,
  x: number,
  y: number
) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, {
    clientX: x,
    clientY: y,
    pointerId: id,
    pointerType: 'touch'
  });
  target.dispatchEvent(event);
};

/**
 * Mounts the layer on an 844x390 stage, with the controls attached.
 * @param escape what MENU calls, or null for a match page without the menu (no `ClassicMatchContext`)
 * @param stick the `touch.stick` lever: the floating move stick on the own turn (on by default)
 * @returns the bus, the layer and the recorded calls
 */
const mount = (escape: (() => void) | null = () => undefined, stick = true) => {
  const tuning = createTouchTuning();
  tuning.stick = stick;
  const modeListeners: ((next: InputMode, previous: InputMode) => void)[] = [];
  const inputMode = {
    /**
     * Keeps a mode listener.
     * @param listener the listener
     * @returns the function that stops it
     */
    onChange: (listener: (next: InputMode, previous: InputMode) => void) => {
      modeListeners.push(listener);
      return () => undefined;
    }
  };
  const bus = busInMatch();
  const port = createTouchPort();
  const { calls, controls } = recordingControls();
  port.set(controls);
  const owner =
    escape === null
      ? null
      : {
          /** Nothing to attach in the test. */
          attach: () => () => undefined,
          escape,
          /** No scores in the test. */
          scores: () => null
        };
  /**
   * The layer, created where it is placed so it reads the context around it.
   * @returns the layer
   */
  const Layer = () => (
    <TouchLayerContainer
      bus={bus}
      inputMode={inputMode}
      port={port}
      tuning={{ current: tuning }}
    />
  );
  const view = renderHud(() => (
    <div data-stage="">
      <div data-hud-element="ChatWindow">
        <div role="log" />
      </div>
      {owner === null ? (
        <Layer />
      ) : (
        <ClassicMatchContext value={owner}>
          <Layer />
        </ClassicMatchContext>
      )}
    </div>
  ));
  const stage = view.container.querySelector<HTMLElement>('[data-stage]');
  if (stage === null) throw new Error('no stage');
  /** The stage's 844x390 box. */
  stage.getBoundingClientRect = () =>
    ({ height: 390, left: 0, top: 0, width: 844 }) as DOMRect;
  // The layer measures the stage again on a window resize (an orientation change), as a resize observer would.
  window.dispatchEvent(new Event('resize'));
  flush();
  const layer = view.container.querySelector<HTMLElement>('[data-touch-layer]');
  if (layer === null) throw new Error('no layer');
  /**
   * Switches the input mode as the page's input mode would.
   * @param next the new mode
   */
  const switchMode = (next: InputMode) => {
    for (const listener of modeListeners) listener(next, 'touch');
  };
  return { bus, calls, layer, stage, switchMode, view };
};

describe('TouchLayerContainer', () => {
  test('the layer mounts; the stick is invisible at rest; the list of a new controller closes', () => {
    const { calls, layer } = mount();
    const stick = layer.querySelector<HTMLElement>('[data-touch-stick]');
    expect(stick?.className).toContain('opacity-0');
    expect(stick?.style.opacity).toBe('');
    expect(stick?.hasAttribute('data-shown')).toBe(false);
    expect(calls).toContain('setPlayerList(false)');
    expect(screen.getByRole('group', { name: 'Touch controls' })).toBe(layer);
    settleTweens();
  });

  test('FIRE shows only on this client own active turn (mutation 7)', () => {
    const { bus } = mount();
    expect(screen.getByRole('button', { name: 'Fire' })).toBeDefined();
    bus.dispatch({ match: matchAt({ phase: 'flying' }), type: 'match/update' });
    flush();
    expect(screen.queryByRole('button', { name: 'Fire' })).toBeNull();
    bus.dispatch({
      match: matchAt({ phase: 'starting' }),
      type: 'match/update'
    });
    flush();
    expect(screen.queryByRole('button', { name: 'Fire' })).toBeNull();
    settleTweens();
  });

  // spec: docs/specs/game/cpu-players.md#in-the-match-shell
  test("in a local match with a CPU, FIRE hides on the CPU's turn and shows on the person's", () => {
    const { bus } = mount();
    bus.dispatch({ seats: [0], type: 'match/local-seats' });
    bus.dispatch({ match: matchAt({ turnClient: 1 }), type: 'match/update' });
    flush();
    expect(screen.queryByRole('button', { name: 'Fire' })).toBeNull();
    bus.dispatch({ match: matchAt({ turnClient: 0 }), type: 'match/update' });
    flush();
    expect(screen.getByRole('button', { name: 'Fire' })).toBeDefined();
    settleTweens();
  });

  test('MENU calls the match Escape', () => {
    let escapes = 0;
    mount(() => {
      escapes += 1;
    });
    screen.getByRole('button', { name: 'Menu' }).click();
    expect(escapes).toBe(1);
    settleTweens();
  });

  test('MENU on a match page without the menu sends the Escape key press and release (mutation X1)', () => {
    mount(null);
    const keys: string[] = [];
    /**
     * Records a key event.
     * @param event the event
     */
    const record = (event: Event) => {
      if (event instanceof KeyboardEvent)
        keys.push(`${event.type}:${event.key}:${event.code}`);
    };
    window.addEventListener('keydown', record);
    window.addEventListener('keyup', record);
    try {
      screen.getByRole('button', { name: 'Menu' }).click();
    } finally {
      window.removeEventListener('keydown', record);
      window.removeEventListener('keyup', record);
    }
    expect(keys).toEqual(['keydown:Escape:Escape', 'keyup:Escape:Escape']);
    settleTweens();
  });

  test('the turn ending releases a held FIRE and stick (mutation X3)', () => {
    const { bus, calls, layer } = mount(undefined, true);
    touch(layer, 'pointerdown', 1, 150, 160);
    touch(layer, 'pointermove', 1, 230, 160);
    calls.length = 0;
    bus.dispatch({ match: matchAt({ phase: 'flying' }), type: 'match/update' });
    flush();
    expect(calls).toContain('axes(0,0)');
    bus.dispatch({ match: matchAt(), type: 'match/update' });
    flush();
    touch(layer, 'pointerdown', 2, 792, 184);
    expect(calls).toContain('fire(true)');
    calls.length = 0;
    bus.dispatch({ match: matchAt({ phase: 'flying' }), type: 'match/update' });
    flush();
    expect(calls).toContain('fire(false)');
    settleTweens();
  });

  // spec: docs/specs/ui/touch.md#the-touch-layer
  test('unmounting mid-match releases the stick and FIRE and resets the controls (mutation X2, latches)', () => {
    const { calls, layer, view } = mount(undefined, true);
    touch(layer, 'pointerdown', 1, 150, 160);
    touch(layer, 'pointermove', 1, 230, 160);
    // FIRE's press lets the walking thumb go (moving would cancel the charge).
    touch(layer, 'pointerdown', 2, 792, 184);
    expect(calls.slice(-3)).toEqual(['axes(0,0)', 'scope(true)', 'fire(true)']);
    calls.length = 0;
    view.unmount();
    expect(calls).toContain('fire(false)');
    expect(calls.at(-1)).toBe('reset()');
    settleTweens();
  });

  test('touch pointers reach the controls: a stick, a held FIRE and a tap on the score bar', () => {
    const { calls, layer } = mount(undefined, true);
    calls.length = 0;
    touch(layer, 'pointerdown', 1, 150, 160);
    touch(layer, 'pointermove', 1, 230, 160);
    touch(layer, 'pointerup', 1, 230, 160);
    touch(layer, 'pointerdown', 2, 792, 184);
    touch(layer, 'pointerup', 2, 792, 184);
    touch(layer, 'pointerdown', 3, 250, 20);
    touch(layer, 'pointerup', 3, 250, 20);
    expect(calls).toContain('axes(1,0)');
    expect(calls.at(-1)).toBe('togglePlayerList()');
    expect(calls).toContain('fire(true)');
    expect(calls).toContain('fire(false)');
    settleTweens();
  });

  // spec: docs/specs/ui/touch.md#gestures
  test('the left side walks; holding FIRE aims down the sight, turns the left side to look and shows CANCEL', () => {
    const { calls, layer } = mount();
    calls.length = 0;
    touch(layer, 'pointerdown', 1, 150, 160);
    touch(layer, 'pointermove', 1, 230, 160);
    touch(layer, 'pointerup', 1, 230, 160);
    expect(calls).toContain('axes(1,0)');
    expect(screen.queryByRole('button', { name: 'Cancel shot' })).toBeNull();
    calls.length = 0;
    touch(layer, 'pointerdown', 2, 792, 184);
    flush();
    expect(calls).toEqual(['scope(true)', 'fire(true)']);
    expect(screen.getByRole('button', { name: 'Cancel shot' })).toBeDefined();
    // With FIRE held, a drag on the left aims: no walking (it would cancel the charge).
    touch(layer, 'pointerdown', 4, 150, 100);
    touch(layer, 'pointermove', 4, 230, 100);
    touch(layer, 'pointerup', 4, 230, 100);
    expect(calls.some((call) => call.startsWith('axes'))).toBe(false);
    expect(calls.some((call) => call.startsWith('look'))).toBe(true);
    calls.length = 2;
    touch(layer, 'pointerup', 2, 792, 184);
    flush();
    expect(calls).toEqual([
      'scope(true)',
      'fire(true)',
      'fire(false)',
      'scope(false)'
    ]);
    expect(screen.queryByRole('button', { name: 'Cancel shot' })).toBeNull();
    settleTweens();
  });

  // spec: docs/specs/ui/touch.md#cancel
  test('CANCEL walks the bot back with the trigger held until the charge empties, then lets it go; FIRE lifts silently', () => {
    const { bus, calls, layer } = mount();
    bus.dispatch({ match: matchAt({ power: 0.4 }), type: 'match/update' });
    touch(layer, 'pointerdown', 2, 792, 184);
    calls.length = 0;
    // CANCEL mirrors FIRE on the left: 16..88 x 148..220 at 844x390.
    touch(layer, 'pointerdown', 3, 52, 184);
    touch(layer, 'pointerup', 3, 52, 184);
    expect(calls).toEqual(['scope(false)', 'axes(0,-1)']);
    // Still charging: the walk goes on, the trigger stays held.
    bus.dispatch({ match: matchAt({ power: 0.45 }), type: 'match/update' });
    expect(calls).toEqual(['scope(false)', 'axes(0,-1)']);
    // The charge emptied (Power left for Moving): the bot stops, the trigger goes.
    bus.dispatch({ match: matchAt({ power: 0 }), type: 'match/update' });
    expect(calls).toEqual([
      'scope(false)',
      'axes(0,-1)',
      'axes(0,0)',
      'fire(false)'
    ]);
    calls.length = 0;
    touch(layer, 'pointerup', 2, 792, 184);
    expect(calls).toEqual([]);
    settleTweens();
  });

  // spec: docs/specs/ui/gamepad.md#input-mode
  test('the pad being used releases every finger the layer holds, at once', () => {
    const { calls, layer, switchMode } = mount(undefined, true);
    touch(layer, 'pointerdown', 1, 150, 160);
    touch(layer, 'pointermove', 1, 230, 160);
    calls.length = 0;
    switchMode('gamepad');
    expect(calls).toContain('reset()');
    expect(calls).toContain('axes(0,0)');
    calls.length = 0;
    switchMode('pointer');
    expect(calls).toEqual([]);
    settleTweens();
  });

  // spec: docs/specs/ui/touch.md#hud-taps
  test('a tap on the chat log opens the line; a drag past the slop (a scroll) does not', () => {
    const { stage } = mount();
    const log = stage.querySelector('[role="log"]');
    if (log === null) throw new Error('no log');
    chat.close();
    touch(log, 'pointerdown', 7, 40, 300);
    touch(log, 'pointermove', 7, 40, 330);
    touch(log, 'pointerup', 7, 40, 330);
    expect(chat.getState().open).toBeNull();
    touch(log, 'pointerdown', 8, 40, 300);
    touch(log, 'pointercancel', 8, 40, 300);
    expect(chat.getState().open).toBeNull();
    touch(log, 'pointerdown', 9, 40, 300);
    touch(log, 'pointerup', 9, 42, 301);
    expect(chat.getState().open).toEqual({ team: false });
    chat.close();
    settleTweens();
  });
});
