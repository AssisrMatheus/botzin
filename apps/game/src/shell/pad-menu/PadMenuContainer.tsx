// spec: docs/specs/ui/gamepad.md#outside-the-match
// Gamepad navigation of the Classic menus (design `work/mobile-touch/gamepad-design.md` section 4), a lazy chunk the
// menu loads the first time a pad is used. It turns the pad's edges (`InputModeState.pad`) into focus moves, clicks,
// Back, tabs, slider steps and list scrolls through `pad-focus.ts`, draws the focus ring and the press feedback, and
// opens the on-screen keyboard on a text field. Everything it shows exists only in gamepad mode: any keyboard or mouse
// input returns the desktop look at once (no ring, no keyboard, no attribute left behind).
import { MessagesContext } from '@botzin/ui/messages';
import { PadFocusRing, PadKeyboard } from '@botzin/ui/pad';
import { GameRoot } from '@botzin/ui/root';
import { Portal } from '@solidjs/web';
import {
  createEffect,
  createSignal,
  flush,
  onCleanup,
  onSettled,
  Show,
  untrack
} from 'solid-js';

import type { InputModeState } from '../input/input-mode.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { PAD, type PadState } from '../input/pad-state.ts';
import { createPadFocus, isTextField } from './pad-focus.ts';
import {
  deleteFrom,
  type PadTextField,
  submitField,
  typeInto
} from './pad-keyboard.ts';
import './pad-menu.css';
import {
  NAV_DOWN,
  NAV_LEFT,
  NAV_RIGHT,
  NAV_UP,
  type NavDirection
} from './pad-nav.ts';

/** The shortest visible press, so a tap shorter than a frame still shows (ms). */
const PRESS_MIN_MS = 100;

/** The right stick's dead zone for scrolling (the aim dead zone of the design). */
const SCROLL_DEAD_ZONE = 0.12;

/** The direction each navigation control moves (D-pad and left stick). */
const DIRECTIONS: Readonly<Partial<Record<number, NavDirection>>> = {
  [PAD.down]: NAV_DOWN,
  [PAD.left]: NAV_LEFT,
  [PAD.leftStickDown]: NAV_DOWN,
  [PAD.leftStickLeft]: NAV_LEFT,
  [PAD.leftStickRight]: NAV_RIGHT,
  [PAD.leftStickUp]: NAV_UP,
  [PAD.right]: NAV_RIGHT,
  [PAD.up]: NAV_UP
};

/** Props of the menu's pad navigation. */
export type PadMenuContainerProps = {
  /** Whether the menu owns the pad now: always outside a match, and in a match while its menu or a dialog is open. */
  readonly active: () => boolean;
  /** The menu frame (800 x 600 units, scaled): the on-screen keyboard sits at its bottom centre. */
  readonly frame: HTMLElement;
  /** The shell's first focus of a scope, or null for the generic rule (stamps, a pressed tab, the top-left control). */
  readonly initial?: (scope: Element) => Element | null;
  /** The page's input mode and pad events. */
  readonly input: InputModeState;
  /** Changes whenever the screen, an overlay or a dialog changes: the first focus is placed again. */
  readonly revision: () => string;
  /** Names the screen behind every overlay: when it changes, its stamp or pressed tab takes focus from the top bar. */
  readonly screen?: () => string;
  /** The menu stage: the scope when no dialog is open. */
  readonly stage: HTMLElement;
  /** The menu frame's scale, so the ring's band is 2 frame units wide. */
  readonly zoom: () => number;
};

/**
 * The pad navigation of the Classic menus: focus ring, press feedback and on-screen keyboard.
 * @param props the menu's hooks
 * @returns the ring and, while a field is being typed, the keyboard
 */
export function PadMenuContainer(props: PadMenuContainerProps) {
  const input = untrack(() => props.input);
  const [gamepad, setGamepad] = createSignal(input.current() === 'gamepad');
  const [ringShown, setRingShown] = createSignal(false);
  const [ringPressed, setRingPressed] = createSignal(false);
  const [field, setField] = createSignal<null | PadTextField>(null);
  const [echo, setEcho] = createSignal('');
  const [shift, setShift] = createSignal(false);
  const [symbols, setSymbols] = createSignal(false);
  let ring: HTMLElement | undefined;
  /** The control the ring sits on (`data-pad-focus`). */
  let target: HTMLElement | null = null;
  /** The control `data-pad-pressed` marks, and the pad control holding it. */
  let pressedElement: Element | null = null;
  let pressedControl = -1;
  let pressedAt = 0;
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;
  /** Elements this navigation focused, blurred when the mode leaves gamepad (so no desktop focus ring is left). */
  let focusedByPad = false;
  let syncFrame = 0;
  /** The screen the last first focus was placed on: a different one is a fresh screen. */
  let lastScreen: string | undefined;
  /** The list the right stick scrolls, resolved on the first deflection after a focus change (undefined: not yet). */
  let scroller: HTMLElement | null | undefined;

  /** Whether the pad navigation acts now. */
  const live = () => input.current() === 'gamepad' && props.active();

  const focus = createPadFocus({
    /**
     * The shell's stamp for a scope.
     * @param scope the scope
     * @returns its first control, or null
     */
    initial: (scope) => props.initial?.(scope) ?? null,
    /**
     * Opens the keyboard on a text field and moves focus into it.
     * @param element the field
     */
    openKeyboard: (element) => {
      setShift(false);
      setSymbols(false);
      setEcho(element.value);
      setField(element);
      queueSync();
    },
    /**
     * The menu stage.
     * @returns the stage
     */
    root: () => props.stage
  });

  /** Finds the focused control, marks it and moves the ring onto it, or hides the ring. Also forgets the stick's list. */
  const place = () => {
    const next = live() ? focus.focused() : null;
    if (next !== target) {
      target?.removeAttribute('data-pad-focus');
      next?.setAttribute('data-pad-focus', '');
      target = next;
      scroller = undefined;
    }
    setRingShown(next !== null);
    measure();
  };

  /** Moves the ring onto the control it already sits on (one rect read: a scroll or a resize moved it). */
  const measure = () => {
    const next = target;
    if (!next || !ring) return;
    // A slider's focus is its thumb's hidden range input: the ring marks the whole slider.
    const box = (
      next.closest('[data-slot="slider"]') ?? next
    ).getBoundingClientRect();
    ring.style.translate = `${String(box.left)}px ${String(box.top)}px`;
    ring.style.width = `${String(box.width)}px`;
    ring.style.height = `${String(box.height)}px`;
  };

  /** Clears the press feedback now. */
  const clearPress = () => {
    clearTimeout(releaseTimer);
    pressedElement?.removeAttribute('data-pad-pressed');
    pressedElement = null;
    pressedControl = -1;
    setRingPressed(false);
  };

  /**
   * Shows the press feedback on the ring and a control until the pad control is released (at least 100 ms).
   * @param control the pad control
   * @param element the control acted on, if any
   * @param now the poll's clock
   */
  const press = (control: number, element: Element | null, now: number) => {
    clearPress();
    pressedControl = control;
    pressedAt = now;
    pressedElement = element;
    element?.setAttribute('data-pad-pressed', '');
    setRingPressed(true);
  };

  /**
   * Ends the press feedback of a released pad control, keeping it visible for the minimum time.
   * @param control the pad control
   * @param now the poll's clock
   */
  const release = (control: number, now: number) => {
    if (control !== pressedControl) return;
    const left = PRESS_MIN_MS - (now - pressedAt);
    if (left <= 0) clearPress();
    else {
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(clearPress, left);
    }
  };

  /** Shows a short press on the ring alone (an action with no target: the edge of a list, nothing to go back to). */
  const flash = (control: number, now: number) => {
    press(control, null, now);
    release(control, now);
  };

  /** Places the first focus of the current scope and the ring; a new screen's own first control wins. */
  const sync = () => {
    if (!live()) {
      place();
      return;
    }
    scroller = undefined;
    const screen = props.screen?.() ?? '';
    const fresh = screen !== lastScreen;
    lastScreen = screen;
    const next = focus.sync(fresh);
    if (next) focusedByPad = true;
    place();
  };

  /** Closes the keyboard and returns focus to its field. */
  const closeKeyboard = () => {
    const element = untrack(field);
    setField(null);
    // Remove the keyboard now, so the field's scope (not the closing keyboard) is the scope focus returns to.
    flush();
    if (element?.isConnected) element.focus({ preventScroll: true });
    queueSync();
  };

  /** Places the first focus after the DOM of a new screen or dialog has settled (one frame, not per frame). */
  const queueSync = () => {
    cancelAnimationFrame(syncFrame);
    syncFrame = requestAnimationFrame(() => {
      syncFrame = 0;
      sync();
    });
  };

  /**
   * One key of the keyboard by its pad shortcut, with its press feedback.
   * @param control the pad control
   * @param name the key's `data-pad-key`
   * @param now the poll's clock
   */
  const keyboardKey = (control: number, name: string, now: number) => {
    const key = props.frame.querySelector(`[data-pad-key="${name}"]`);
    if (key instanceof HTMLElement) {
      key.click();
      press(control, key, now);
    }
  };

  /**
   * Acts on one pad edge while the keyboard is open.
   * @param control the pad control
   * @param now the poll's clock
   * @returns whether the keyboard took it
   */
  const keyboardEdge = (control: number, now: number) => {
    if (control === PAD.b) {
      press(control, null, now);
      closeKeyboard();
      return true;
    }
    if (control === PAD.x) keyboardKey(control, 'delete', now);
    else if (control === PAD.y) keyboardKey(control, 'space', now);
    else if (control === PAD.l3) keyboardKey(control, 'shift', now);
    else if (control === PAD.lt) keyboardKey(control, 'symbols', now);
    else if (control === PAD.start) keyboardKey(control, 'done', now);
    else return false;
    return true;
  };

  /**
   * Acts on one pad edge.
   * @param control the pad control
   * @param edge press, release or repeat
   * @param state the pad state
   */
  const onEdge = (control: number, edge: string, state: PadState) => {
    if (!live()) return;
    const now = state.time[0] ?? 0;
    if (edge === 'release') {
      release(control, now);
      return;
    }
    // The press that switched to gamepad mode only wakes the UI: the ring appears where focus is.
    if (state.modeChanged) {
      if (edge === 'press') sync();
      return;
    }
    const direction = DIRECTIONS[control];
    if (direction !== undefined) {
      if (!focus.move(direction)) flash(control, now);
      focusedByPad = true;
      place();
      return;
    }
    if (edge !== 'press') return;
    if (untrack(field) && keyboardEdge(control, now)) return;
    switch (control) {
      case PAD.a: {
        const element = focus.activate();
        focusedByPad = true;
        press(control, element, now);
        break;
      }
      case PAD.b: {
        const element = focus.back();
        if (element) press(control, element, now);
        else flash(control, now);
        break;
      }
      case PAD.lb:
      case PAD.rb: {
        const tab = focus.tab(control === PAD.lb ? -1 : 1);
        if (tab) press(control, tab, now);
        else flash(control, now);
        break;
      }
      case PAD.lt:
      case PAD.rt: {
        if (!focus.page(control === PAD.lt ? -1 : 1)) flash(control, now);
        else press(control, focus.focused(), now);
        break;
      }
      default:
        return;
    }
    place();
    // An action may change the screen or settle a pending request after this poll: repair focus once it has.
    queueSync();
  };

  /**
   * The right stick scrolls the focused list, per poll only while it is deflected.
   * @param state the pad state
   */
  const onFrame = (state: PadState) => {
    const y = state.axes[3] ?? 0;
    const magnitude = Math.abs(y);
    if (magnitude <= SCROLL_DEAD_ZONE || !live()) return;
    const scaled = (magnitude - SCROLL_DEAD_ZONE) / (1 - SCROLL_DEAD_ZONE);
    const dt = state.time[1] ?? 0;
    scroller ??= focus.scroller();
    if (scroller)
      scroller.scrollTop +=
        Math.sign(y) *
        input.pad.tuning.scrollSpeed *
        scaled *
        scaled *
        (dt / 1000);
  };

  onSettled(() => {
    const stopEdge = input.pad.onEdge(onEdge);
    const stopFrame = input.pad.onFrame(onFrame);
    const stopMode = input.onChange((next) => {
      setGamepad(next === 'gamepad');
      if (next === 'gamepad') {
        queueSync();
        return;
      }
      // Any other input returns the exact desktop look: no keyboard, no ring, no pad attribute, no focus the pad left.
      setField(null);
      clearPress();
      target?.removeAttribute('data-pad-focus');
      target = null;
      setRingShown(false);
      const active = document.activeElement;
      if (focusedByPad && active instanceof HTMLElement && !isTextField(active))
        active.blur();
      focusedByPad = false;
    });
    /** A focus change finds the ring's control again (event-driven, never per frame). */
    const follow = () => {
      if (untrack(gamepad)) place();
    };
    /** A scroll or a resize moves the ring's control: measure it again, with no query. */
    const remeasure = () => {
      if (untrack(gamepad)) measure();
    };
    const events = new AbortController();
    const options = { capture: true, passive: true, signal: events.signal };
    document.addEventListener('focusin', follow, options);
    document.addEventListener('scroll', remeasure, options);
    window.addEventListener('resize', remeasure, options);
    if (input.current() === 'gamepad') queueSync();
    return () => {
      stopEdge();
      stopFrame();
      stopMode();
      events.abort();
      cancelAnimationFrame(syncFrame);
      clearPress();
      target?.removeAttribute('data-pad-focus');
    };
  });

  // A new screen, overlay or dialog: place the first focus once its DOM has settled.
  createEffect(
    () => [props.revision(), props.active()] as const,
    () => {
      if (input.current() === 'gamepad') queueSync();
    }
  );
  onCleanup(() => {
    clearTimeout(releaseTimer);
  });

  return (
    <Show when={gamepad()}>
      <MessagesContext value={m}>
        {/* The app's styles reach only game roots: a box-less one holds the ring at the page level. */}
        <GameRoot class="contents">
          <PadFocusRing
            pressed={ringPressed()}
            ref={(element: HTMLElement) => {
              ring = element;
            }}
            shown={ringShown() && props.active()}
            zoom={props.zoom()}
          />
        </GameRoot>
        <Show when={field()}>
          {(element) => (
            <Portal mount={props.frame}>
              <PadKeyboard
                class="absolute bottom-8 left-200 z-(--game-pad-z-ring)"
                masked={element().type === 'password'}
                onDelete={() => {
                  if (deleteFrom(element())) setEcho(element().value);
                }}
                onDone={() => {
                  const target = element();
                  closeKeyboard();
                  submitField(target);
                }}
                onKey={(text) => {
                  if (typeInto(element(), text)) setEcho(element().value);
                  // Shift is one-shot: it upper-cases the next letter only.
                  if (shift() && text !== ' ') setShift(false);
                }}
                onShift={() => setShift((on) => !on)}
                onSymbols={() => setSymbols((on) => !on)}
                shift={shift()}
                symbols={symbols()}
                value={echo()}
              />
            </Portal>
          )}
        </Show>
      </MessagesContext>
    </Show>
  );
}
