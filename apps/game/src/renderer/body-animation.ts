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

/** Sequences that loop: the `cyclic` flag of the converted clips (`extras.dts.cyclic`): the root poses and the moves. */
const CYCLIC = new Set([0, 2, 3, 4, 5, 10, 12, 14, 16]);

/** Seconds of one simulation update (`TickSec`, `bin:0x72132c`; the sim's 32 ms tick). */
export const TICK_SECONDS = 0.032;

/** The clip name of a sequence index, or `undefined` for `null` (no action yet) or an index the shape does not have. */
export const bodySequenceName = (index: null | number): string | undefined =>
  index === null ? undefined : BOT01_SEQUENCES[index];

/** Whether the thread plays a root pose, the action during which the arm thread follows the pitch (`Player+0x8a8 == 0`). */
export const isRootSequence = (index: null | number) =>
  index === null ||
  index === 0 ||
  (index >= 10 && index <= 16 && index % 2 === 0);

/**
 * Where inside its clip to draw the thread, 0 to 1: the sim's position at its latest tick plus the fraction of the next
 * tick elapsed (`alpha`) at the thread's time scale, wrapped for a cyclic sequence and clamped for the others.
 */
export const bodyThreadPosition = (
  sequence: number,
  position: number,
  timeScale: number,
  durationSeconds: number,
  alpha: number
) => {
  const ahead =
    durationSeconds > 0
      ? (alpha * TICK_SECONDS * timeScale) / durationSeconds
      : 0;
  const next = position + ahead;

  if (CYCLIC.has(sequence)) {
    return next - Math.floor(next);
  }

  return Math.min(1, Math.max(0, next));
};

/**
 * Whether the sequence changed under a transition still running (`bodyBlend` below 1): the old sequence then fades out,
 * frozen where it was left (`TSThread::transitionToSequence` keeps `oldPos`, `tsThread.cc:199`).
 */
export const startsFade = (
  previous: null | number,
  next: null | number,
  blend: number
) => previous !== null && next !== null && previous !== next && blend < 1;
