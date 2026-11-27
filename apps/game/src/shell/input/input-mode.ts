// spec: docs/specs/ui/gamepad.md#input-mode
// Which input the player last used: `pointer` (keyboard and mouse), `touch` or `gamepad` (design section 2). The mode
// is presentation only: no device is ever disabled, so keyboard, mouse, touch and pad all keep feeding the match. The
// UI changes only when a pad is actually used (a button press or a stick past half deflection), never on connect, and
// any trusted keyboard, mouse or touch input flips it back at once (owner rules, 2026-11-27). The root element carries
// `data-input-mode`, the one scope every mode style sits under.
//
// Desktop cost in pointer mode: one `pointerdown` and one `gamepadconnected` listener. `keydown`, `mousemove` and
// `wheel` are attached only while the mode is not `pointer`. The pad poller (`pad-poll.ts`) is a lazy chunk loaded on
// the first `gamepadconnected` (or at start when the browser already exposes a pad); it runs one animation-frame loop
// only while a pad is connected and the page is visible.
import {
  type Accessor,
  createContext,
  createEffect,
  createSignal,
  getOwner,
  onSettled,
  untrack,
  useContext
} from 'solid-js';

import type { PadEnvironment, PadPoller, PadSink } from './pad-poll.ts';

import {
  createPadState,
  createPadTuning,
  type PadEdge,
  type PadEdgeListener,
  type PadFrameListener,
  type PadState,
  type PadTuning
} from './pad-state.ts';

/** The input the player last used. */
export type InputMode = 'gamepad' | 'pointer' | 'touch';

/** The attribute on the root element that names the mode. */
export const INPUT_MODE_ATTRIBUTE = 'data-input-mode';

/** Accumulated mouse movement, in CSS px, that counts as using the mouse (a still cursor under a layout change does not). */
export const MOUSE_SLOP = 4;

/** What the mode reads from the browser; a test injects its own. */
export type InputEnvironment = PadEnvironment & {
  /** Where `visibilitychange` arrives (`document`). */
  readonly document: EventTarget;
  /** The element that carries `data-input-mode` (`document.documentElement`). */
  readonly root: Pick<Element, 'removeAttribute' | 'setAttribute'>;
  /** Where the input listeners go (`window`). */
  readonly target: EventTarget;
};

/** The input mode of one page. */
export type InputModeState = {
  /** Synchronous read of the mode (the signal may lag a write until Solid flushes). */
  readonly current: () => InputMode;
  /** Removes every listener, stops the poller and releases the root attribute. Safe to call twice. */
  readonly dispose: () => void;
  /** The mode, as a signal: written only on a change. */
  readonly mode: Accessor<InputMode>;
  /**
   * Calls `listener` synchronously inside `set`, after the mode and the attribute changed and before `set` returns.
   * @param listener the listener
   * @returns the function that stops it
   */
  readonly onChange: (
    listener: (next: InputMode, previous: InputMode) => void
  ) => () => void;
  /** The pad's events. */
  readonly pad: PadEvents;
  /**
   * Sets the mode; nothing happens when it is already `next`.
   * @param next the mode
   */
  readonly set: (next: InputMode) => void;
};

/** The pad's events, available before the poller loads. */
export type PadEvents = {
  /** Whether a pad is connected and polled. */
  readonly connected: () => boolean;
  /**
   * Whether a player's match owns the pad (`pad-match.ts` is attached): it then handles Start (the Escape menu) and,
   * while the `global` hotkey scope is active, every in-match control. Menu navigation acts on Start only when false.
   */
  readonly inMatch: () => boolean;
  /**
   * Calls `listener` when a pad connects (true) or the last one goes (false).
   * @param listener the listener
   * @returns the function that stops it
   */
  readonly onConnection: (listener: (connected: boolean) => void) => () => void;
  /**
   * Calls `listener` on every control edge: press, release and the held-direction repeat (D-pad and stick directions).
   * @param listener the listener
   * @param options `first`: call it before every listener added without it (the match mapping, so it reads the hotkey
   * scope before a menu acts on the same press)
   * @returns the function that stops it
   */
  readonly onEdge: (
    listener: PadEdgeListener,
    options?: { readonly first?: boolean }
  ) => () => void;
  /**
   * Calls `listener` once per poll while a pad is connected, after the edges (continuous input: aim, scroll).
   * @param listener the listener
   * @returns the function that stops it
   */
  readonly onFrame: (listener: PadFrameListener) => () => void;
  /**
   * Rumbles the active pad briefly, where the browser can (`vibrationActuator.playEffect('dual-rumble')`).
   * @param durationMs the length
   * @param weak the weak (high-frequency) motor, 0 to 1
   * @param strong the strong motor, 0 to 1
   */
  readonly rumble: (durationMs: number, weak: number, strong: number) => void;
  /**
   * Marks the match as the pad's owner, or releases it.
   * @param on whether a match's pad bindings are attached
   */
  readonly setInMatch: (on: boolean) => void;
  /** The active pad's state, rewritten in place on every poll. */
  readonly state: PadState;
  /** The page's pad tuning (the `gamepad` levers write it). */
  readonly tuning: PadTuning;
};

/**
 * Whether an element is a text field the device's own keyboard types into.
 * @param target the event's target
 * @returns true for inputs, text areas and editable content
 */
const isEditable = (target: EventTarget | null) => {
  if (target === null || typeof target !== 'object' || !('tagName' in target))
    return false;
  const element = target as HTMLElement;
  return (
    element.tagName === 'INPUT' ||
    element.tagName === 'TEXTAREA' ||
    element.isContentEditable
  );
};

/**
 * The browser's environment, or undefined on the server.
 * @returns the environment
 */
export const browserInputEnvironment = (): InputEnvironment | undefined =>
  typeof window === 'undefined' || typeof document === 'undefined'
    ? undefined
    : {
        /** Cancels a frame. */
        cancelFrame: (handle) => {
          cancelAnimationFrame(handle);
        },
        document,
        /** Reads the pads. */
        getGamepads: () =>
          typeof navigator !== 'undefined' &&
          typeof navigator.getGamepads === 'function'
            ? navigator.getGamepads()
            : [],
        /** Whether the page is hidden. */
        hidden: () => document.visibilityState === 'hidden',
        /** Asks for a frame. */
        requestFrame: (callback) => requestAnimationFrame(callback),
        root: document.documentElement,
        target: window
      };

/**
 * Adds a listener to a copy-on-write array (the emitters loop over it by index, so a poll allocates no iterator).
 * @param list the current array
 * @param listener the listener
 * @returns the new array
 */
const added = <T>(list: readonly T[], listener: T): readonly T[] => [
  ...list,
  listener
];

/** Loads the poller's lazy chunk. */
const PAD_LOAD = () => import('./pad-poll.ts');

/**
 * Creates the page's input mode. Inside a component it starts after the first settle and disposes with the owner;
 * outside one (a test, a script) it starts at once and the caller disposes it.
 * @param touchOnly whether the device is touch-only (`TouchOnly.touchOnly`): the mode to fall back to
 * @param options the environment, the poller's loader and the tuning; the real ones by default
 * @param options.environment the browser's environment
 * @param options.loadPoller loads the poller's chunk
 * @param options.tuning the pad tuning to share
 * @returns the state
 */
export const createInputMode = (
  touchOnly: Accessor<boolean>,
  options: {
    readonly environment?: () => InputEnvironment | undefined;
    readonly loadPoller?: () => Promise<{
      readonly createPadPoller: (
        sink: PadSink,
        environment: PadEnvironment
      ) => PadPoller;
    }>;
    readonly tuning?: PadTuning;
  } = {}
): InputModeState => {
  const [mode, setMode] = createSignal<InputMode>('pointer');
  let current: InputMode = 'pointer';
  let env: InputEnvironment | undefined;
  let disposed = false;
  let changeListeners: readonly ((
    next: InputMode,
    previous: InputMode
  ) => void)[] = [];
  let edgeListeners: readonly PadEdgeListener[] = [];
  let frameListeners: readonly PadFrameListener[] = [];
  let connectionListeners: readonly ((connected: boolean) => void)[] = [];
  let poller: PadPoller | undefined;
  let loading = false;
  let matchOwns = false;
  let wideListeners = false;
  // Mouse movement since the mode left `pointer`, in px.
  const moved = new Float64Array(1);
  const state = createPadState();
  const tuning = options.tuning ?? createPadTuning();

  /** The mode without a pad: touch on a touch-only device, else pointer. */
  const fallback = (): InputMode => (untrack(touchOnly) ? 'touch' : 'pointer');

  /**
   * A trusted key press: back to pointer, except the phone's own keyboard (a field's typing, a composition, the
   * `Process`/`Unidentified` keys of Android IMEs) in touch mode.
   * @param event the key event
   */
  const onKey = (event: Event) => {
    if (!event.isTrusted) return;
    const key = event as KeyboardEvent;
    if (
      current === 'touch' &&
      (key.isComposing ||
        key.key === 'Process' ||
        key.key === 'Unidentified' ||
        isEditable(key.target))
    )
      return;
    set('pointer');
  };
  /**
   * A trusted mouse move: back to pointer once it travelled `MOUSE_SLOP` px.
   * @param event the mouse event
   */
  const onMouseMove = (event: Event) => {
    if (!event.isTrusted) return;
    const mouse = event as MouseEvent;
    const total =
      (moved[0] ?? 0) + Math.abs(mouse.movementX) + Math.abs(mouse.movementY);
    moved[0] = total;
    if (total >= MOUSE_SLOP) set('pointer');
  };
  /**
   * A trusted wheel turn: back to pointer.
   * @param event the wheel event
   */
  const onWheel = (event: Event) => {
    if (event.isTrusted) set('pointer');
  };
  /**
   * A trusted pointer press: touch for a finger, else pointer.
   * @param event the pointer event
   */
  const onPointerDown = (event: Event) => {
    if (!event.isTrusted) return;
    set((event as PointerEvent).pointerType === 'touch' ? 'touch' : 'pointer');
  };

  const capture = { capture: true, passive: true } as const;

  /** Attaches `keydown`, `mousemove` and `wheel` only while the mode is not `pointer`. */
  const syncWideListeners = () => {
    const target = env?.target;
    const want = !disposed && current !== 'pointer';
    if (target === undefined || want === wideListeners) return;
    wideListeners = want;
    if (want) {
      moved[0] = 0;
      target.addEventListener('keydown', onKey, capture);
      target.addEventListener('mousemove', onMouseMove, capture);
      target.addEventListener('wheel', onWheel, capture);
    } else {
      target.removeEventListener('keydown', onKey, capture);
      target.removeEventListener('mousemove', onMouseMove, capture);
      target.removeEventListener('wheel', onWheel, capture);
    }
  };

  /**
   * Sets the mode, the attribute and the listeners, then tells the change listeners synchronously.
   * @param next the mode
   */
  const set = (next: InputMode) => {
    if (next === current || disposed) return;
    const previous = current;
    current = next;
    env?.root.setAttribute(INPUT_MODE_ATTRIBUTE, next);
    setMode(next);
    syncWideListeners();
    for (const listener of changeListeners) listener(next, previous);
  };

  const sink: PadSink = {
    /**
     * Tells the connection listeners.
     * @param connected whether a pad is connected
     */
    connection: (connected) => {
      if (!connected && current === 'gamepad') set(fallback());
      for (const listener of connectionListeners) listener(connected);
    },
    /**
     * Tells the edge listeners.
     * @param control the control
     * @param edge the edge
     */
    edge: (control: number, edge: PadEdge) => {
      for (const listener of edgeListeners) listener(control, edge, state);
    },
    /** Tells the frame listeners. */
    frame: () => {
      for (const listener of frameListeners) listener(state);
    },
    state,
    tuning,
    /**
     * The pad was used: switch to gamepad.
     * @returns whether the mode changed
     */
    used: () => {
      if (current === 'gamepad') return false;
      set('gamepad');
      return true;
    }
  };

  /** Loads the poller once, then wakes it. */
  const wake = () => {
    const environment = env;
    if (disposed || environment === undefined) return;
    if (poller !== undefined) {
      poller.wake();
      return;
    }
    if (loading) return;
    loading = true;
    void (options.loadPoller ?? PAD_LOAD)()
      .then((module) => {
        if (disposed) return;
        poller = module.createPadPoller(sink, environment);
        poller.wake();
      })
      .catch(() => {
        loading = false;
      });
  };

  /** A pad connected, or the page came back: read the pads. The connect event itself is never input. */
  const onConnected = () => {
    wake();
  };
  /** The page was hidden or shown: pause the poll, or read once. */
  const onVisibility = () => {
    if (env?.hidden() === true) poller?.pause();
    else if (poller !== undefined) poller.wake();
  };

  /** Starts reading the browser once. */
  const start = () => {
    if (env !== undefined || disposed) return;
    const environment = (options.environment ?? browserInputEnvironment)();
    if (environment === undefined) return;
    env = environment;
    current = fallback();
    environment.root.setAttribute(INPUT_MODE_ATTRIBUTE, current);
    setMode(current);
    environment.target.addEventListener('pointerdown', onPointerDown, capture);
    environment.target.addEventListener('gamepadconnected', onConnected);
    environment.target.addEventListener('pageshow', onConnected);
    environment.document.addEventListener('visibilitychange', onVisibility);
    syncWideListeners();
    // A pad the browser already exposes (a page reload while one is in use) starts the poll without a connect event.
    if (environment.getGamepads().some((pad) => pad !== null)) wake();
  };

  /** Stops everything. */
  const dispose = () => {
    if (disposed) return;
    poller?.dispose();
    disposed = true;
    syncWideListeners();
    const environment = env;
    if (environment === undefined) return;
    environment.target.removeEventListener(
      'pointerdown',
      onPointerDown,
      capture
    );
    environment.target.removeEventListener('gamepadconnected', onConnected);
    environment.target.removeEventListener('pageshow', onConnected);
    environment.document.removeEventListener('visibilitychange', onVisibility);
    environment.root.removeAttribute(INPUT_MODE_ATTRIBUTE);
  };

  if (getOwner() === null) {
    start();
  } else {
    onSettled(() => {
      start();
      return dispose;
    });
    // The touch-only state settles after the first paint: while no input was used yet, follow it.
    createEffect(touchOnly, (touch) => {
      if (env !== undefined && current !== 'gamepad')
        set(touch ? 'touch' : 'pointer');
    });
  }

  return {
    /** The attached controls. */
    current: () => current,
    dispose,
    mode,
    /** Adds a change listener. */
    onChange: (listener) => {
      changeListeners = added(changeListeners, listener);
      return () => {
        changeListeners = changeListeners.filter((item) => item !== listener);
      };
    },
    pad: {
      /** Whether a pad is connected. */
      connected: () => state.connected,
      /** Whether a match owns the pad. */
      inMatch: () => matchOwns,
      /** Adds a connection listener. */
      onConnection: (listener) => {
        connectionListeners = added(connectionListeners, listener);
        return () => {
          connectionListeners = connectionListeners.filter(
            (item) => item !== listener
          );
        };
      },
      /** Adds an edge listener, at the front when it asks to be first. */
      onEdge: (listener, options) => {
        edgeListeners =
          options?.first === true
            ? [listener, ...edgeListeners]
            : added(edgeListeners, listener);
        return () => {
          edgeListeners = edgeListeners.filter((item) => item !== listener);
        };
      },
      /** Adds a frame listener. */
      onFrame: (listener) => {
        frameListeners = added(frameListeners, listener);
        return () => {
          frameListeners = frameListeners.filter((item) => item !== listener);
        };
      },
      /** Rumbles the active pad. */
      rumble: (durationMs, weak, strong) => {
        poller?.rumble(durationMs, weak, strong);
      },
      /** Marks the match as the owner. */
      setInMatch: (on) => {
        matchOwns = on;
      },
      state,
      tuning
    },
    set
  };
};

/** The page's one input mode, provided by the page island so the menu and the match share it. */
export const InputModeContext = createContext<InputModeState | null>(null);

/**
 * The page's input mode: the shared one when the page provides it, else one of this owner's own (a test, a story, the
 * match page without the island).
 * @param touchOnly whether the device is touch-only, for the fallback state
 * @returns the input mode
 */
export const useInputMode = (touchOnly: Accessor<boolean>): InputModeState =>
  useContext(InputModeContext) ?? createInputMode(touchOnly);
