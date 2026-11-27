// spec: docs/specs/ui/gamepad.md#the-pad-reader
// The shared shape of one connected gamepad as the shell sees it, and the tuning every pad consumer reads. This module
// is always loaded and holds no logic: the poller (`pad-poll.ts`, a lazy chunk) writes the state in place, the match
// (`pad-match.ts`) and the menu's focus navigation read it. Control ids 0 to 16 are the W3C standard mapping's buttons
// (https://w3c.github.io/gamepad/#remapping); 17 to 24 are the eight stick directions, held with hysteresis.

/** The control ids: standard buttons by position, then the stick directions. */
export const PAD = {
  /** Bottom face button (Xbox A, PlayStation cross, Nintendo B). */
  a: 0,
  /** Right face button. */
  b: 1,
  /** D-pad down. */
  down: 13,
  /** Home / guide. */
  home: 16,
  /** Left stick click. */
  l3: 10,
  /** Left bumper. */
  lb: 4,
  /** D-pad left. */
  left: 14,
  /** Left stick pushed down past `navEnter`. */
  leftStickDown: 18,
  /** Left stick pushed left. */
  leftStickLeft: 19,
  /** Left stick pushed right. */
  leftStickRight: 20,
  /** Left stick pushed up. */
  leftStickUp: 17,
  /** Left trigger, held with the trigger hysteresis. */
  lt: 6,
  /** Right stick click. */
  r3: 11,
  /** Right bumper. */
  rb: 5,
  /** D-pad right. */
  right: 15,
  /** Right stick pushed down. */
  rightStickDown: 22,
  /** Right stick pushed left. */
  rightStickLeft: 23,
  /** Right stick pushed right. */
  rightStickRight: 24,
  /** Right stick pushed up. */
  rightStickUp: 21,
  /** Right trigger, held with the trigger hysteresis. */
  rt: 7,
  /** View / Select / Back / Create / minus. */
  select: 8,
  /** Menu / Start / Options / plus. */
  start: 9,
  /** D-pad up. */
  up: 12,
  /** Left face button. */
  x: 2,
  /** Top face button. */
  y: 3
} as const;

/** A control id. */
export type PadControl = (typeof PAD)[keyof typeof PAD];

/** How many standard buttons the reader copies. */
export const PAD_BUTTONS = 17;

/** How many controls the reader tracks: the buttons and the eight stick directions. */
export const PAD_CONTROLS = 25;

/** How many axes the reader copies: left x, left y, right x, right y (negative is left and up). */
export const PAD_AXES = 4;

/** What happened to a control on one poll. */
export type PadEdge = 'press' | 'release' | 'repeat';

/**
 * The active pad's state, rewritten in place on every poll (never replaced). Read it inside a listener; keep no
 * reference to a value across polls.
 */
export type PadState = {
  /** Raw axes, standard order. */
  readonly axes: Float32Array;
  /** Whether a pad is connected and the reader is polling. */
  connected: boolean;
  /** 1 while a control is held: buttons by `pressed` (triggers by the trigger hysteresis), sticks by the nav one. */
  readonly held: Uint8Array;
  /** Whether this poll's input switched the input mode to `gamepad` (the first press after other input). */
  modeChanged: boolean;
  /** `[now, dt]` in ms: this poll's frame time and the time since the previous poll, clamped to 50 ms. */
  readonly time: Float64Array;
  /** Raw button values, 0 to 1 (analog for the triggers). */
  readonly values: Float32Array;
};

/**
 * Creates an empty state.
 * @returns the state
 */
export const createPadState = (): PadState => ({
  axes: new Float32Array(PAD_AXES),
  connected: false,
  held: new Uint8Array(PAD_CONTROLS),
  modeChanged: false,
  time: new Float64Array(2),
  values: new Float32Array(PAD_BUTTONS)
});

/** Called once per control edge, in control order, before the frame listeners. */
export type PadEdgeListener = (
  control: number,
  edge: PadEdge,
  state: PadState
) => void;

/** Called once per poll while a pad is connected, after the edges. */
export type PadFrameListener = (state: PadState) => void;

// spec: docs/specs/ui/gamepad.md#levers
/** The thresholds and speeds the `gamepad` levers write; every consumer reads them on its next poll. */
export type PadTuning = {
  /** Right stick: the boost's final factor. */
  aimBoost: number;
  /** Right stick: full deflection held this long starts the boost ramp, ms. */
  aimBoostDelayMs: number;
  /** Right stick: the boost ramp's length, ms. */
  aimBoostRampMs: number;
  /** Right stick: the response curve's exponent. */
  aimCurve: number;
  /** Right stick: the radial dead zone. */
  aimDeadZone: number;
  /** Right stick: pitch speed as a share of yaw speed. */
  aimPitchRatio: number;
  /** Right stick: full-deflection speed in mouse px per second. */
  aimSpeed: number;
  /** D-pad left/right in a match: the fine-aim step's first repeat, ms. */
  fineAimDelayMs: number;
  /** D-pad left/right in a match: the fine-aim step's later repeats, ms. */
  fineAimMs: number;
  /** Left stick in a match: the radial dead zone. */
  moveDeadZone: number;
  /** Stick as a direction: the deflection that starts it. */
  navEnter: number;
  /** Stick as a direction: the deflection below which it ends. */
  navExit: number;
  /** Held direction: the first repeat, ms. */
  repeatDelayMs: number;
  /** Held direction: the later repeats, ms. */
  repeatMs: number;
  /** Whether a fired shot rumbles the pad (where the browser can). */
  rumble: boolean;
  /** The shot's rumble length, ms. */
  rumbleMs: number;
  /** Right stick in a menu: scroll speed in px per second. */
  scrollSpeed: number;
  /** Trigger: the value that presses it. */
  triggerPress: number;
  /** Trigger: the value at or below which it releases. */
  triggerRelease: number;
};

/** The source defaults (design `work/mobile-touch/gamepad-design.md` sections 3, 4 and 6). */
export const DEFAULT_PAD_TUNING: Readonly<PadTuning> = {
  aimBoost: 2,
  aimBoostDelayMs: 300,
  aimBoostRampMs: 500,
  aimCurve: 2,
  aimDeadZone: 0.12,
  aimPitchRatio: 0.6,
  aimSpeed: 420,
  fineAimDelayMs: 400,
  fineAimMs: 60,
  moveDeadZone: 0.15,
  navEnter: 0.6,
  navExit: 0.4,
  repeatDelayMs: 400,
  repeatMs: 110,
  rumble: true,
  rumbleMs: 80,
  scrollSpeed: 600,
  triggerPress: 0.5,
  triggerRelease: 0.3
};

/**
 * Creates one page's tuning at the source defaults.
 * @returns the tuning
 */
export const createPadTuning = (): PadTuning => ({ ...DEFAULT_PAD_TUNING });

/** The stick deflection that counts as using the pad (switches the input mode); above every movement dead zone. */
export const PAD_USE_THRESHOLD = 0.5;
