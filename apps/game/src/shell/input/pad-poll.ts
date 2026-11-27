// spec: docs/specs/ui/gamepad.md#the-pad-reader
// The pad poller (design section 2): one animation-frame loop, bound once, that runs only while a pad is connected and
// the page is visible, and reads at most every 12 ms. Each poll copies the active pad into the shared state's typed
// arrays (skipped when the pad's `timestamp` did not change), derives the held controls (triggers and stick directions
// with hysteresis), reports the pad as used when a button is pressed or a stick crosses half deflection, then emits the
// edges and one frame. A poll allocates nothing of its own: the only residue is the array (and the `Gamepad`
// snapshots) `navigator.getGamepads()` returns, which the API forces. This module is a lazy chunk: a page that never
// sees a pad never loads it.
import { createRepeat, REPEAT } from './pad-repeat.ts';
import {
  PAD,
  PAD_AXES,
  PAD_BUTTONS,
  PAD_CONTROLS,
  PAD_USE_THRESHOLD,
  type PadEdge,
  type PadState,
  type PadTuning
} from './pad-state.ts';

/** The browser calls the poller needs; a test injects a fake clock and a fake pad. */
export type PadEnvironment = {
  /** `cancelAnimationFrame`. */
  readonly cancelFrame: (handle: number) => void;
  /** `navigator.getGamepads()`. */
  readonly getGamepads: () => readonly (Gamepad | null)[];
  /** Whether the page is hidden. */
  readonly hidden: () => boolean;
  /** `requestAnimationFrame`. */
  readonly requestFrame: (callback: (time: number) => void) => number;
};

/** The poller's controls. */
export type PadPoller = {
  /** Stops the loop for good. */
  readonly dispose: () => void;
  /** Releases what is held and stops the loop until the next `wake` (the page was hidden). */
  readonly pause: () => void;
  /**
   * Polls once at `now`, outside the loop (a test's clock).
   * @param now the time, ms
   */
  readonly poll: (now: number) => void;
  /** Rumbles the active pad, where the browser can. */
  readonly rumble: (durationMs: number, weak: number, strong: number) => void;
  /** Starts the loop when it is not running (a pad connected, the page came back). */
  readonly wake: () => void;
};

/** Where the poller reports (the input mode's pad events). */
export type PadSink = {
  /** A pad connected (true) or the last one went (false). */
  readonly connection: (connected: boolean) => void;
  /** One control edge. */
  readonly edge: (control: number, edge: PadEdge) => void;
  /** One poll is done. */
  readonly frame: () => void;
  /** The state the poller writes. */
  readonly state: PadState;
  /** The thresholds it reads. */
  readonly tuning: PadTuning;
  /** The pad was used; returns whether the input mode changed. */
  readonly used: () => boolean;
};

/** The shortest time between two polls, ms (a 120 Hz screen polls at 60 Hz or so). */
const MIN_POLL_MS = 12;

/** The longest `dt` a poll reports, ms (a stalled frame never turns into a big aim step). */
const MAX_DT_MS = 50;

/** The first stick-direction control; a stick's four follow in the order up, down, left, right. */
const STICK_BASE = PAD.leftStickUp;

/** No stick direction held. */
const NO_DIRECTION = -1;

/**
 * Whether a control repeats while held: the D-pad and the stick directions.
 * @param control the control
 * @returns true for the directions
 */
const repeats = (control: number) =>
  (control >= PAD.up && control <= PAD.right) || control >= STICK_BASE;

/**
 * Creates the poller.
 * @param sink where it reports
 * @param environment the browser
 * @returns the poller
 */
export const createPadPoller = (
  sink: PadSink,
  environment: PadEnvironment
): PadPoller => {
  const { state, tuning } = sink;
  const previous = new Uint8Array(PAD_CONTROLS);
  const pressed = new Uint8Array(PAD_BUTTONS);
  // Per stick: the held direction (0 up, 1 down, 2 left, 3 right, -1 none) and last poll's deflection.
  const direction = new Int8Array([NO_DIRECTION, NO_DIRECTION]);
  const magnitude = new Float32Array(2);
  // Each pad slot's pressed buttons as a bit mask, so a press on another pad can take over.
  const masks = new Uint32Array(8);
  // [last poll time, last copied timestamp].
  const clock = new Float64Array([Number.NEGATIVE_INFINITY, -1]);
  const repeat = createRepeat(PAD_CONTROLS);
  let active = -1;
  let activePad: Gamepad | null = null;
  let running = false;
  let handle = 0;
  let disposed = false;

  /**
   * The buttons a pad holds, as a bit mask (the triggers by the press threshold).
   * @param pad the pad
   * @returns the mask
   */
  const maskOf = (pad: Gamepad) => {
    const buttons = pad.buttons;
    const count = Math.min(PAD_BUTTONS, buttons.length);
    let mask = 0;
    for (let index = 0; index < count; index += 1) {
      const button = buttons[index];
      if (button === undefined) continue;
      const down =
        index === PAD.lt || index === PAD.rt
          ? button.value >= tuning.triggerPress
          : button.pressed;
      if (down) mask |= 1 << index;
    }
    return mask;
  };

  /**
   * Emits every control edge for the held state at `now`.
   * @param now the time, ms
   */
  const emitEdges = (now: number) => {
    const held = state.held;
    for (let control = 0; control < PAD_CONTROLS; control += 1) {
      const step = repeat.step(
        control,
        held[control] === 1,
        now,
        repeats(control) ? tuning.repeatDelayMs : Number.POSITIVE_INFINITY,
        tuning.repeatMs
      );
      if (step === REPEAT.press) sink.edge(control, 'press');
      else if (step === REPEAT.release) sink.edge(control, 'release');
      else if (step === REPEAT.repeat) sink.edge(control, 'repeat');
    }
  };

  /** Releases every held control (emitting the releases), zeroes the state and reports one frame at rest. */
  const releaseAll = () => {
    state.held.fill(0);
    emitEdges(state.time[0] ?? 0);
    previous.fill(0);
    pressed.fill(0);
    state.axes.fill(0);
    state.values.fill(0);
    direction[0] = NO_DIRECTION;
    direction[1] = NO_DIRECTION;
    magnitude.fill(0);
    clock[1] = -1;
    // One frame at rest, so continuous consumers (the match's stick) see the sticks centred.
    sink.frame();
  };

  /** Stops the loop. */
  const stop = () => {
    running = false;
    if (handle !== 0) environment.cancelFrame(handle);
    handle = 0;
  };

  /** The last pad went: release, stop and tell. */
  const disconnect = () => {
    releaseAll();
    masks.fill(0);
    active = -1;
    activePad = null;
    stop();
    if (state.connected) {
      state.connected = false;
      sink.connection(false);
    }
  };

  /**
   * Copies the active pad into the state when its timestamp moved.
   * @param pad the pad
   */
  const copy = (pad: Gamepad) => {
    const stamp = pad.timestamp;
    // A pad that never stamps (some stubs, old browsers) is copied on every poll.
    if (stamp > 0 && stamp === clock[1]) return;
    clock[1] = stamp;
    const axes = pad.axes;
    for (let index = 0; index < PAD_AXES; index += 1)
      state.axes[index] = axes[index] ?? 0;
    const buttons = pad.buttons;
    for (let index = 0; index < PAD_BUTTONS; index += 1) {
      const button = buttons[index];
      state.values[index] = button?.value ?? 0;
      pressed[index] = button?.pressed === true ? 1 : 0;
    }
  };

  /**
   * One stick's held direction with the nav hysteresis: it starts on the dominant axis at `navEnter` and holds while
   * its own component stays at `navExit` or more.
   * @param stick 0 left, 1 right
   */
  const stickDirection = (stick: number) => {
    const x = state.axes[stick * 2] ?? 0;
    const y = state.axes[stick * 2 + 1] ?? 0;
    let held = direction[stick] ?? NO_DIRECTION;
    if (held !== NO_DIRECTION) {
      const along = held === 0 ? -y : held === 1 ? y : held === 2 ? -x : x;
      if (along < tuning.navExit) held = NO_DIRECTION;
    }
    if (
      held === NO_DIRECTION &&
      Math.max(Math.abs(x), Math.abs(y)) >= tuning.navEnter
    )
      held = Math.abs(x) > Math.abs(y) ? (x < 0 ? 2 : 3) : y < 0 ? 0 : 1;
    direction[stick] = held;
    const base = STICK_BASE + stick * 4;
    for (let index = 0; index < 4; index += 1)
      state.held[base + index] = index === held ? 1 : 0;
  };

  /**
   * Picks the active pad: the one last pressed, else the current one, else the first connected.
   * @param pads the browser's pads
   * @returns the active slot, or -1 when no pad is connected
   */
  const pick = (pads: readonly (Gamepad | null)[]) => {
    let first = -1;
    let pressedNow = -1;
    const count = Math.min(masks.length, pads.length);
    for (let index = 0; index < count; index += 1) {
      const pad = pads[index];
      if (!pad?.connected) {
        masks[index] = 0;
        continue;
      }
      if (first < 0) first = index;
      const mask = maskOf(pad);
      if (index !== active && (mask & ~(masks[index] ?? 0)) !== 0)
        pressedNow = index;
      masks[index] = mask;
    }
    if (pressedNow >= 0) return pressedNow;
    return active >= 0 && pads[active] != null ? active : first;
  };

  /**
   * One poll at `now`.
   * @param now the time, ms
   */
  const poll = (now: number) => {
    const last = clock[0] ?? Number.NEGATIVE_INFINITY;
    if (now - last < MIN_POLL_MS) return;
    clock[0] = now;
    const pads = environment.getGamepads();
    const chosen = pick(pads);
    const pad = chosen >= 0 ? pads[chosen] : null;
    if (pad == null) {
      disconnect();
      return;
    }
    if (chosen !== active) {
      // Another pad took over: the old one's held controls are released first.
      if (active >= 0) releaseAll();
      active = chosen;
    }
    activePad = pad;
    state.time[0] = now;
    state.time[1] = Number.isFinite(last) ? Math.min(MAX_DT_MS, now - last) : 0;
    if (!state.connected) {
      state.connected = true;
      sink.connection(true);
    }
    copy(pad);
    const held = state.held;
    let used = false;
    for (let index = 0; index < PAD_BUTTONS; index += 1) {
      let down: boolean;
      if (index === PAD.lt || index === PAD.rt) {
        const value = state.values[index] ?? 0;
        // The values are float32: compare with the thresholds rounded the same way (0.3 stays 0.3).
        down =
          previous[index] === 1
            ? value > Math.fround(tuning.triggerRelease)
            : value >= Math.fround(tuning.triggerPress);
      } else down = pressed[index] === 1;
      held[index] = down ? 1 : 0;
      if (down && previous[index] !== 1) used = true;
    }
    for (let stick = 0; stick < 2; stick += 1) {
      stickDirection(stick);
      const deflection = Math.hypot(
        state.axes[stick * 2] ?? 0,
        state.axes[stick * 2 + 1] ?? 0
      );
      if (
        deflection >= PAD_USE_THRESHOLD &&
        (magnitude[stick] ?? 0) < PAD_USE_THRESHOLD
      )
        used = true;
      magnitude[stick] = deflection;
    }
    state.modeChanged = used && sink.used();
    emitEdges(now);
    previous.set(held);
    sink.frame();
  };

  /**
   * The loop's frame callback, bound once.
   * @param time the frame time
   */
  const loop = (time: number) => {
    handle = 0;
    if (!running) return;
    // The next frame is asked first: a poll that finds no pad stops the loop and cancels it.
    handle = environment.requestFrame(loop);
    poll(time);
  };

  return {
    /** Stops for good. */
    dispose: () => {
      if (disposed) return;
      stop();
      disposed = true;
    },
    /** Releases and stops until the next wake. */
    pause: () => {
      if (!running) return;
      releaseAll();
      stop();
    },
    poll,
    /** Rumbles the active pad. */
    rumble: (durationMs, weak, strong) => {
      // Not Baseline: Firefox has no actuator, Safari is unconfirmed (design section 1).
      const actuator = activePad?.vibrationActuator as
        GamepadHapticActuator | null | undefined;
      if (typeof actuator?.playEffect !== 'function') return;
      actuator
        .playEffect('dual-rumble', {
          duration: durationMs,
          startDelay: 0,
          strongMagnitude: strong,
          weakMagnitude: weak
        })
        .catch(() => 0);
    },
    /** Starts the loop. */
    wake: () => {
      if (running || disposed || environment.hidden()) return;
      running = true;
      clock[0] = Number.NEGATIVE_INFINITY;
      handle = environment.requestFrame(loop);
    }
  };
};
