// T-552: the stutter capture's record buffer. Frames go into preallocated typed-array rings (nothing allocated per frame);
// the rarer records (game events, inputs, long frames, network requests, GPU creations and uploads, decodes) are plain
// objects in a bounded list. Nothing is ever written to the console while recording: the console itself costs main-thread
// time (owner, 2026-12-04). The harness reads the buffer once, after `stop`, through `dump` pages of JSON lines. Debug
// builds only: `stutter-capture.ts` is its one importer and is loaded behind the build gate (INV-LEVERS-002).
// spec: docs/specs/game/scenes/validation.md#measurement

/** Frames the rings hold by default: about 20 minutes at 165 Hz. */
export const STUTTER_FRAME_CAPACITY = 200_000;

/** Non-frame records the list holds by default. */
export const STUTTER_RECORD_CAPACITY = 200_000;

/** Audit records (pipelines by cause) the page keeps whether or not it records: a match's whole life. */
export const STUTTER_KEPT_CAPACITY = 20_000;

/** The JSON-lines format version, the first line of every dump. */
export const STUTTER_LOG_VERSION = 2;

/** One page of a dump. */
export type StutterDumpPage = {
  /** JSON lines, one record per line. */
  readonly lines: string;
  /** The index to ask for next, or `null` when this page was the last. */
  readonly next: null | number;
  /** How many lines the whole dump has. */
  readonly total: number;
};

/** What the buffer is built with. */
export type StutterLogOptions = Readonly<{
  frameCapacity?: number;
  /** The page clock, `performance.now` in a browser. */
  now: () => number;
  recordCapacity?: number;
}>;

/** One non-frame record: its kind (`k`), its wall time in page milliseconds (`t`) and its own fields. */
export type StutterRecord = Readonly<Record<string, unknown>> & {
  readonly k: string;
  readonly t: number;
};

/** Rounds to a hundredth of a millisecond, enough for frame times and shorter lines. */
const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Creates the buffer. `frame` writes four numbers into the rings and allocates nothing; `record` keeps one object.
 * Both do nothing unless the buffer is recording.
 */
// spec: docs/specs/game/scenes/validation.md#measurement
export const createStutterLog = ({
  frameCapacity = STUTTER_FRAME_CAPACITY,
  now,
  recordCapacity = STUTTER_RECORD_CAPACITY
}: StutterLogOptions) => {
  const frameStart = new Float64Array(frameCapacity);
  const frameCpu = new Float64Array(frameCapacity);
  const frameInterval = new Float64Array(frameCapacity);
  const frameHeap = new Float64Array(frameCapacity);
  const records: StutterRecord[] = [];
  /** Records kept from page load on, recording or not (the pipeline audit's loading phase comes before any `start`). */
  const kept: StutterRecord[] = [];
  let frames = 0;
  let droppedFrames = 0;
  let droppedRecords = 0;
  let recording = false;
  let startedAt = 0;
  let stoppedAt = 0;
  let label = '';

  /** Keeps one frame: its start, main-thread time, interval since the previous frame and JS heap bytes (0 unknown). */
  const frame = (
    startMs: number,
    cpuMs: number,
    intervalMs: number,
    heapBytes: number
  ) => {
    if (!recording) return;
    const slot = frames % frameCapacity;

    if (frames >= frameCapacity) droppedFrames += 1;
    frameStart[slot] = startMs;
    frameCpu[slot] = cpuMs;
    frameInterval[slot] = intervalMs;
    frameHeap[slot] = heapBytes;
    frames += 1;
  };

  /** Keeps one record of `kind` at `at` (now by default). */
  const record = (
    kind: string,
    fields: Readonly<Record<string, unknown>> = {},
    at = now()
  ) => {
    if (!recording) return;
    if (records.length >= recordCapacity) {
      droppedRecords += 1;

      return;
    }
    records.push({ ...fields, k: kind, t: round(at) });
  };

  /** Keeps one audit record of `kind` whether or not the buffer records; dumped after the recorded window. */
  const keep = (
    kind: string,
    fields: Readonly<Record<string, unknown>> = {},
    at = now()
  ) => {
    if (kept.length >= STUTTER_KEPT_CAPACITY) return;
    kept.push({ ...fields, k: kind, t: round(at) });
  };

  /** How many frames the rings hold now. */
  const heldFrames = () => Math.min(frames, frameCapacity);

  /** The header line: the window, the counts and what was dropped. */
  const header = () => ({
    droppedFrames,
    droppedRecords,
    frames: heldFrames(),
    k: 'header',
    kept: kept.length,
    label,
    records: records.length,
    startedAt: round(startedAt),
    stoppedAt: round(stoppedAt),
    t: round(startedAt),
    version: STUTTER_LOG_VERSION
  });

  /** Line `index` of the dump: the header, the frames oldest first, the records in arrival order, then the kept audit. */
  const lineAt = (index: number) => {
    if (index === 0) return JSON.stringify(header());
    const held = heldFrames();
    const frameIndex = index - 1;

    if (frameIndex < held) {
      const slot = (frames - held + frameIndex) % frameCapacity;
      const heap = frameHeap[slot] ?? 0;

      return JSON.stringify({
        cpu: round(frameCpu[slot] ?? 0),
        dt: round(frameInterval[slot] ?? 0),
        ...(heap > 0 ? { heap } : {}),
        k: 'frame',
        t: round(frameStart[slot] ?? 0)
      });
    }

    const recordIndex = frameIndex - held;

    return JSON.stringify(
      recordIndex < records.length
        ? records[recordIndex]
        : kept[recordIndex - records.length]
    );
  };

  return {
    /** A page of at most `max` lines from line `from`. */
    dump: (from = 0, max = 20_000): StutterDumpPage => {
      const total = 1 + heldFrames() + records.length + kept.length;
      const end = Math.min(total, from + max);
      const lines: string[] = [];

      for (let index = from; index < end; index += 1) lines.push(lineAt(index));

      return { lines: lines.join('\n'), next: end < total ? end : null, total };
    },
    frame,
    keep,
    record,
    /** Whether `frame` and `record` keep what they get. */
    recording: () => recording,
    /** Forgets everything and starts recording, under an optional label. */
    start: (name = '') => {
      frames = 0;
      droppedFrames = 0;
      droppedRecords = 0;
      records.length = 0;
      label = name;
      startedAt = now();
      stoppedAt = 0;
      recording = true;
    },
    /** The counts so far. */
    status: () => ({
      droppedFrames,
      droppedRecords,
      frames: heldFrames(),
      kept: kept.length,
      label,
      recording,
      records: records.length
    }),
    /** Stops recording; the buffer keeps what it holds until the next `start`. */
    stop: () => {
      if (!recording) return;
      recording = false;
      stoppedAt = now();
    }
  };
};

/** The buffer: the success value of {@link createStutterLog}. */
export type StutterLog = ReturnType<typeof createStutterLog>;
