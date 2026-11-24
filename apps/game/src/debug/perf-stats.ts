// The numbers of `window.botzin.perf.snapshot()` (T-452): a fixed ring of per-frame samples and its summary (mean and
// nearest-rank percentiles), and the fps figures read from the frame intervals. Pure: no clock, no renderer, so Bun tests
// run it; the probe (`perf-snapshot.ts`) feeds it. Debug builds only.
// spec: docs/specs/game/scenes/validation.md#measurement

/** A fixed ring of the latest `capacity` samples; pushing allocates nothing. */
export type SampleRing = Readonly<{
  /** Forgets every sample. */
  clear: () => void;
  /** How many samples it holds now (at most its capacity). */
  count: () => number;
  /** Adds one sample, overwriting the oldest when full. */
  push: (value: number) => void;
  /** The held samples, oldest first, as a new array (for a snapshot, never on the frame path). */
  values: () => number[];
}>;

/** Creates a ring of `capacity` samples. */
// spec: docs/specs/game/scenes/validation.md#measurement
export const createSampleRing = (capacity: number): SampleRing => {
  const samples = new Float64Array(capacity);
  let written = 0;

  return {
    /** Forgets every sample. */
    clear: () => {
      written = 0;
    },
    /** How many samples it holds now. */
    count: () => Math.min(written, capacity),
    /** Adds one sample, overwriting the oldest when full. */
    push: (value) => {
      samples[written % capacity] = value;
      written += 1;
    },
    /** The held samples, oldest first. */
    values: () => {
      const kept = Math.min(written, capacity);

      return Array.from(
        { length: kept },
        (_unused, index) => samples[(written - kept + index) % capacity] ?? 0
      );
    }
  };
};

/** The summary of a set of samples, in their unit. */
export type Summary = Readonly<{
  count: number;
  max: number;
  mean: number;
  min: number;
  p50: number;
  p95: number;
  p99: number;
}>;

/** The nearest-rank percentile `p` (0 to 100) of sorted values; 0 for none. */
export const percentile = (sorted: readonly number[], p: number) => {
  if (sorted.length === 0) return 0;

  const rank = Math.ceil((p / 100) * sorted.length);

  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? 0;
};

/** Mean, extremes and the 50th, 95th and 99th percentiles; all 0 for no samples. */
// spec: docs/specs/game/scenes/validation.md#measurement
export const summarise = (values: readonly number[]): Summary => {
  const sorted = [...values].sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);

  return {
    count: sorted.length,
    max: sorted.at(-1) ?? 0,
    mean: sorted.length === 0 ? 0 : total / sorted.length,
    min: sorted[0] ?? 0,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99)
  };
};

/** Frames per second over a window of frame intervals (ms). */
export type FpsSummary = Readonly<{
  /** The "1 % low": the rate of the 99th-percentile interval. */
  low1: number;
  /** The "5 % low": the rate of the 95th-percentile interval. */
  low5: number;
  /** Frames over the window's time. */
  mean: number;
  /** The median frame's rate. */
  p50: number;
}>;

/** The rate of an interval in ms; 0 for none. */
const rate = (ms: number) => (ms > 0 ? 1000 / ms : 0);

/** The fps figures of a window of frame intervals. */
// spec: docs/specs/game/scenes/validation.md#measurement
export const fpsOf = (intervals: Summary): FpsSummary => ({
  low1: rate(intervals.p99),
  low5: rate(intervals.p95),
  mean: rate(intervals.mean),
  p50: rate(intervals.p50)
});

/** One render or compute call of a resolved Inspector frame. */
export type PassSample = Readonly<{
  cpu: number;
  gpu: number;
  name: string;
}>;

/** One pass's GPU time over the window: how often it ran per frame and its milliseconds per frame. */
export type PassSummary = Readonly<{
  /** Calls per frame, on average. */
  callsPerFrame: number;
  /** CPU ms of its calls per frame (the Inspector's encode time). */
  cpuMs: Summary;
  /** GPU ms of its calls per frame. */
  gpuMs: Summary;
  name: string;
}>;

/**
 * Per pass name: the GPU and CPU milliseconds per frame over `frames` (each the list of its calls), the calls of one name
 * in one frame summed. Ordered by mean GPU time, the most expensive first.
 */
// spec: docs/specs/game/scenes/validation.md#measurement
export const passesOf = (
  frames: readonly (readonly PassSample[])[]
): PassSummary[] => {
  const names = new Map<
    string,
    { calls: number; cpu: number[]; gpu: number[] }
  >();

  for (const frame of frames) {
    const perFrame = new Map<
      string,
      { calls: number; cpu: number; gpu: number }
    >();

    for (const call of frame) {
      const entry = perFrame.get(call.name) ?? { calls: 0, cpu: 0, gpu: 0 };

      entry.calls += 1;
      entry.cpu += call.cpu;
      entry.gpu += call.gpu;
      perFrame.set(call.name, entry);
    }

    for (const [name, entry] of perFrame) {
      const total = names.get(name) ?? { calls: 0, cpu: [], gpu: [] };

      total.calls += entry.calls;
      total.cpu.push(entry.cpu);
      total.gpu.push(entry.gpu);
      names.set(name, total);
    }
  }

  return [...names]
    .map(([name, total]) => ({
      callsPerFrame: frames.length === 0 ? 0 : total.calls / frames.length,
      cpuMs: summarise(total.cpu),
      gpuMs: summarise(total.gpu),
      name
    }))
    .sort((a, b) => b.gpuMs.mean - a.gpuMs.mean);
};
