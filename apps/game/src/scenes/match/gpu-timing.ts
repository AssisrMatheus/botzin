// The match's GPU timing (T-117, T-393 moved it out of the old body): the profile marks around a frame's sim and render,
// and the GPU time of each drawn frame, for the performance oracle. Debug and dev only: the scene imports this module
// dynamically behind `import.meta.env.DEV`, so a production build holds none of it.
import type { WebGPURenderer } from 'three/webgpu';

/** The marks and the GPU sampling a frame calls, when `?debug&performance` is on. */
export type FrameProfile = Readonly<{
  /** Ends the render mark, then starts the GPU sample of the frame that began at `start`. */
  renderEnd: (start: number) => void;
  /** Starts the render mark and returns the submit time. */
  renderStart: () => number;
  /** Ends the sim mark and measures it. */
  simEnd: () => void;
  /** Starts the sim mark. */
  simStart: () => void;
}>;

/** One GPU result. */
export type GpuSample = { frame: number; value: number };

/** The timing's state and what the seam reads of it. */
export type GpuTiming = Readonly<{
  /** The frame number of the latest drawn frame. */
  frameNumber: () => number;
  /** Where the GPU time came from. */
  gpuSource: () => 'queue upper bound' | 'timestamp-query';
  /** How many query resolves overlapped. */
  overlaps: () => number;
  /** The marks, handed to the frame. */
  profile: FrameProfile;
  /** The number of samples at or after `from`, without copying them. */
  sampleCount: (from: number) => number;
  /** The samples, oldest first (a copy). */
  samples: () => GpuSample[];
}>;

/** The WebGPU backend's device, as far as the timing reads it. */
type TimingDevice = {
  features: { has: (name: string) => boolean };
  queue: { onSubmittedWorkDone: () => Promise<void> };
};

/**
 * Starts the GPU timing of a match.
 * @param renderer - The engine's renderer; its backend owns the device.
 * @param inspector - Whether the three.js Inspector is attached: it resolves the timestamps itself, so they are only counted.
 * @returns The profile marks for the frame and the readers for the seam.
 */
// spec: docs/specs/game/scenes/match.md#the-debug-seam
export const createGpuTiming = (
  renderer: WebGPURenderer,
  inspector: boolean
): GpuTiming => {
  const timestamps: GpuSample[] = [];
  let frameNumber = 0;
  let resolving = false;
  let overlaps = 0;
  let pendingFrames = false;
  // The WebGPU backend owns the device; its queue supplies a conservative fallback when timestamps are absent.
  const device = Reflect.get(renderer.backend, 'device') as
    TimingDevice | undefined;
  const timestampSupported = device?.features.has('timestamp-query') === true;

  /** Records one GPU result; overlapping query resolves cannot be assigned to individual frames. */
  const recordGpu = async (frameId: number, start: number) => {
    resolving = true;
    const combined = pendingFrames;
    pendingFrames = false;
    try {
      if (device === undefined) return;
      const value = timestampSupported
        ? await renderer.resolveTimestampsAsync('render')
        : (await device.queue.onSubmittedWorkDone(), performance.now() - start);
      if (value !== undefined && !combined && frameNumber === frameId) {
        timestamps.push({ frame: frameId, value });
        if (timestamps.length > 2000) timestamps.shift();
      }
    } finally {
      resolving = false;
    }
  };

  return {
    /** The frame number handler of this fake or option. */
    frameNumber: () => frameNumber,
    /** The gpu source handler of this fake or option. */
    gpuSource: () =>
      timestampSupported ? 'timestamp-query' : 'queue upper bound',
    /** The overlaps handler of this fake or option. */
    overlaps: () => overlaps,
    profile: {
      /** Ends the render mark and takes the GPU sample, or counts the overlap. */
      renderEnd: (start) => {
        performance.mark('botzin:render:end');
        performance.measure(
          'botzin:render',
          'botzin:render:start',
          'botzin:render:end'
        );
        performance.clearMarks('botzin:render:start');
        performance.clearMarks('botzin:render:end');
        frameNumber += 1;
        // The Inspector resolves the GPU timestamps itself; a second resolver would take its results.
        if (inspector) {
          // Counted, not resolved.
        } else if (resolving) {
          overlaps += 1;
          pendingFrames = true;
        } else void recordGpu(frameNumber, start);
      },
      /** Starts the render mark. */
      renderStart: () => {
        const start = performance.now();

        performance.mark('botzin:render:start');

        return start;
      },
      /** Ends and measures the sim mark. */
      simEnd: () => {
        performance.mark('botzin:sim:end');
        performance.measure('botzin:sim', 'botzin:sim:start', 'botzin:sim:end');
        performance.clearMarks('botzin:sim:start');
        performance.clearMarks('botzin:sim:end');
      },
      /** Starts the sim mark. */
      simStart: () => {
        performance.mark('botzin:sim:start');
      }
    },
    /** The sample count handler of this fake or option. */
    sampleCount: (from) => {
      let count = 0;
      for (const sample of timestamps) if (sample.frame >= from) count += 1;
      return count;
    },
    /** The samples handler of this fake or option. */
    samples: () => [...timestamps]
  };
};
