// Which clip the bot's body action thread plays and where (T-149). The simulation owns the action thread
// (`packages/sim/src/action.rs`, the original's `Player` action thread: `bin:0x4a4ff0`, `bin:0x4a57e0`, `bin:0x4a4de0`);
// the snapshot carries its sequence index, position, time scale and transition progress (schema v5). This module only
// names the clip of an index and computes where inside it to draw, so the renderer plays what the sim decided
// (INV-STRUCTURE-005).

/**
 * Bot01's sequences by index, the constructor's `sequence0` to `sequence26` in order
 * (`base/data/shapes/player/bot01/player.cs:2-28`). The index is the sim's `ActionPlayback.sequence`.
 */
export const BOT01_SEQUENCES = [
  'root',
  'look',
  'run',
  'back',
  'strafeL',
  'strafeR',
  'fall',
  'land',
  'jump',
  'standjump',
  'shotrifleroot',
  'shotriflelook',
  'shotbackpackroot',
  'shotbackpacklook',
  'shotpistolroot',
  'shotpistollook',
  'shotlauncherroot',
  'shotlauncherlook',
  'gr01',
  'gr02',
  'gr03',
  'gr04',
  'gr05',
  'gr06',
  'gr07',
  'gr08',
  'impact'
] as const;

/** Seconds of one simulation update (`TickSec`, `bin:0x72132c`; the sim's 32 ms tick). */
export const TICK_SECONDS = 0.032;

/** The clip name of a sequence index, or `undefined` for `null` (no action yet) or an index the shape does not have. */
export const bodySequenceName = (index: null | number): string | undefined =>
  index === null ? undefined : BOT01_SEQUENCES[index];

/**
 * Whether the thread plays a root pose, the action during which the arm thread follows the pitch (`Player+0x8a8 == 0`,
 * `bin:0x4a41d8`). A `null` sequence is the null action (`0x1ff`, a new action thread before its first action,
 * `docs/research/physics.md` T-101), which is not 0: the arm holds 0.5 and `look` follows the pitch.
 */
export const isRootSequence = (index: null | number) =>
  index === 0 ||
  (index !== null && index >= 10 && index <= 16 && index % 2 === 0);

/**
 * Where inside its clip to draw the thread, 0 to 1: the sim's position at its latest tick plus the fraction of the next
 * tick elapsed (`alpha`) at the thread's time scale, wrapped for a cyclic sequence and clamped for the others.
 * `cyclic` is the sequence's own flag (`extras.dts.cyclic` of the converted shape), not a constant of the port.
 */
export const bodyThreadPosition = (
  cyclic: boolean,
  position: number,
  timeScale: number,
  durationSeconds: number,
  alpha: number
) => {
  bodyThreadPositionInto(
    resultCell,
    0,
    cyclic,
    position,
    timeScale,
    durationSeconds,
    alpha
  );

  return resultCell[0] ?? 0;
};

/** The cell of the returning forms below. */
const resultCell = new Float64Array(1);

/**
 * {@link bodyThreadPosition} written to `out[at]`: a function that returns a freshly computed double boxes it when it is not
 * inlined, and a bot asks for this every frame (T-329). The same expression ({@link bodyThreadPositionFrom}).
 */
export const bodyThreadPositionInto = (
  out: Float64Array,
  at: number,
  cyclic: boolean,
  position: number,
  timeScale: number,
  durationSeconds: number,
  alpha: number
) => {
  threadInput[THREAD_POSITION] = position;
  threadInput[THREAD_TIME_SCALE] = timeScale;
  threadInput[THREAD_DURATION] = durationSeconds;
  threadInput[THREAD_ALPHA] = alpha;
  bodyThreadPositionFrom(out, at, cyclic, threadInput);
};

/** The transition's blend (`bodyBlend`) in the input cells of {@link bodyTransitionProgressFrom}. */
export const THREAD_BLEND = 4;

/** The slots of the input cells {@link bodyThreadPositionFrom} reads. */
export const THREAD_POSITION = 0;
export const THREAD_TIME_SCALE = 1;
export const THREAD_DURATION = 2;
export const THREAD_ALPHA = 3;

/** The input cells of {@link bodyThreadPositionInto} and {@link bodyTransitionProgressInto} (`THREAD_*` slots). */
const threadInput = new Float64Array(5);

/**
 * {@link bodyThreadPosition} with its numbers read from `input` (`THREAD_*` slots) and written to `out[at]`. A double read
 * from an object field and passed to a function that is not inlined is boxed at the call; one stored into a typed array is
 * not, so the frame path copies its inputs into cells and passes none (T-329). The same expression.
 */
export const bodyThreadPositionFrom = (
  out: Float64Array,
  at: number,
  cyclic: boolean,
  input: Float64Array
) => {
  const position = input[THREAD_POSITION] ?? 0;
  const timeScale = input[THREAD_TIME_SCALE] ?? 0;
  const durationSeconds = input[THREAD_DURATION] ?? 0;
  const alpha = input[THREAD_ALPHA] ?? 0;
  const ahead =
    durationSeconds > 0
      ? (alpha * TICK_SECONDS * timeScale) / durationSeconds
      : 0;
  const next = position + ahead;

  // The clamp without `Math.min`/`Math.max`, which box their arguments in a lower tier; `+ 0` keeps a clamped -0 a +0 as they do.
  out[at] = cyclic
    ? next - Math.floor(next)
    : (next < 0 ? 0 : next > 1 ? 1 : next) + 0;
};

/**
 * How long the transition into a sequence takes: 0.15 s into `jump` and `standjump` (sequence 8 and 9, the actions
 * `bin:0x49ec50` names), 0.25 s into any other (`Player::setActionThread`, `bin:0x4a4de0`: `fld [0x8fb9e4]` = `0x3e800000`,
 * `fld [0x7273ec]` = `0x3e19999a`). The sim's `action::set_action` writes the same two values.
 */
export const transitionSeconds = (sequence: number) =>
  sequence === 8 || sequence === 9 ? 0.15 : 0.25;

/**
 * The transition's progress 0 to 1 `alpha` of a tick after the snapshot's (`bodyBlend`), which steps by
 * `|tick * timeScale / duration|` each update (`TSThread::advancePos` with the transition's duration, `ts/tsThread.cc:331-345`;
 * the sim's `action::advance`). A transition that is not running stays at 1. Without this the progress moved in
 * 32 ms steps while the rest of the frame moved smoothly (T-155).
 */
export const bodyTransitionProgress = (
  sequence: number,
  blend: number,
  timeScale: number,
  alpha: number
) => {
  bodyTransitionProgressInto(resultCell, 0, sequence, blend, timeScale, alpha);

  return resultCell[0] ?? 0;
};

/** {@link bodyTransitionProgress} written to `out[at]` (T-329). The same expression ({@link bodyTransitionProgressFrom}). */
export const bodyTransitionProgressInto = (
  out: Float64Array,
  at: number,
  sequence: number,
  blend: number,
  timeScale: number,
  alpha: number
) => {
  threadInput[THREAD_BLEND] = blend;
  threadInput[THREAD_TIME_SCALE] = timeScale;
  threadInput[THREAD_ALPHA] = alpha;
  bodyTransitionProgressFrom(out, at, sequence, threadInput);
};

/**
 * {@link bodyTransitionProgress} with the blend, time scale and alpha read from `input` (`THREAD_BLEND`,
 * `THREAD_TIME_SCALE`, `THREAD_ALPHA`) and written to `out[at]`: no double crosses the call (T-329). The same expression.
 */
export const bodyTransitionProgressFrom = (
  out: Float64Array,
  at: number,
  sequence: number,
  input: Float64Array
) => {
  const blend = input[THREAD_BLEND] ?? 0;
  const timeScale = input[THREAD_TIME_SCALE] ?? 0;
  const alpha = input[THREAD_ALPHA] ?? 0;

  out[at] =
    blend >= 1
      ? 1
      : blend +
            Math.abs(
              (alpha * TICK_SECONDS * timeScale) / transitionSeconds(sequence)
            ) >
          1
        ? 1
        : blend +
          Math.abs(
            (alpha * TICK_SECONDS * timeScale) / transitionSeconds(sequence)
          );
};
