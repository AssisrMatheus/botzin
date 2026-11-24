// `window.botzin.perf` (T-452): one serializable record of how a scene draws, for the Modern phases' measurements. It
// holds the GPU milliseconds of every named pass (the three.js Inspector's resolved timestamps, `RendererInspector.js`
// `resolveTimestamp`: one timestamp pair per render pass and compute call, frame.md "Measuring"), the CPU frame time
// and the fps over a window of frames (the engine loop's frame metrics), the last frame's draw calls and primitives and
// the renderer's memory (`renderer.info`), the render size, the adapter, and the resolved graphics settings. Debug
// builds only: the match definition imports this module dynamically behind the build gate, so a production build holds
// none of it (INV-LEVERS-002).
// spec: docs/specs/game/scenes/validation.md#measurement
import type { WebGPURenderer } from 'three/webgpu';

import type { Loop } from '../engine/loop.ts';
import type { GraphicsSettings } from '../render-kit/stack/graphics-settings.ts';

import {
  createSampleRing,
  fpsOf,
  passesOf,
  type PassSample,
  summarise
} from './perf-stats.ts';

/** How many frames the CPU and interval windows hold by default (10 s at 60 fps). */
export const PERF_WINDOW_FRAMES = 600;

/** The record version: a reader checks it before it trusts the shape. */
export const PERF_SNAPSHOT_VERSION = 1;

/** What the probe is built over. */
export type PerfProbeInputs = Readonly<{
  /** The engine's loop: its frame metrics give the CPU time and the interval of each frame. */
  loop: Pick<Loop, 'onMetrics'>;
  /** The scene's pipeline description (`pipeline.describe()`), for the stages that ran; optional. */
  pipeline?: () => unknown;
  renderer: PerfRenderer;
  /** The scene's graphics settings (ADR 0050); a scene without them reports `null`. */
  settings?: GraphicsSettings;
  /** Frames the windows hold; {@link PERF_WINDOW_FRAMES} by default. */
  windowFrames?: number;
}>;

/** The parts of the renderer the probe reads. */
export type PerfRenderer = Pick<
  WebGPURenderer,
  'backend' | 'domElement' | 'getPixelRatio' | 'info' | 'inspector'
>;

/** One call of an Inspector frame, as far as the probe reads it (`RendererInspector.js` `RenderStats`, `ComputeStats`). */
type InspectorCall = {
  readonly cpu?: number;
  readonly gpu?: number;
  readonly gpuNotAvailable?: boolean;
  readonly name?: string;
};

/** One Inspector frame (`RendererInspector.js` `_createFrame`). */
type InspectorFrame = {
  readonly computes?: readonly InspectorCall[];
  readonly frameId?: number;
  readonly renders?: readonly InspectorCall[];
  readonly resolvedCompute?: boolean;
  readonly resolvedRender?: boolean;
};

/** Reads the Inspector's frames, the resolved ones only, the newest `limit`. */
const resolvedFrames = (inspector: unknown, limit: number) => {
  const frames = Reflect.get(inspector as object, 'frames') as
    readonly InspectorFrame[] | undefined;

  if (!Array.isArray(frames)) return undefined;

  const resolved: InspectorFrame[] = [];

  for (
    let index = frames.length - 1;
    index >= 0 && resolved.length < limit;
    index -= 1
  ) {
    const frame = frames[index] as InspectorFrame | undefined;

    if (
      frame?.resolvedRender === true &&
      frame.resolvedCompute === true &&
      (frame.renders?.length ?? 0) + (frame.computes?.length ?? 0) > 0
    ) {
      resolved.push(frame);
    }
  }

  return resolved.reverse();
};

/** One frame's calls as samples; `undefined` when a call has no GPU time (no timestamp query for it). */
const callsOf = (frame: InspectorFrame) => {
  const calls: PassSample[] = [];
  let missing = 0;

  for (const call of [...(frame.renders ?? []), ...(frame.computes ?? [])]) {
    if (call.gpuNotAvailable === true) missing += 1;
    calls.push({
      cpu: call.cpu ?? 0,
      gpu: call.gpu ?? 0,
      name: call.name ?? '(unnamed)'
    });
  }

  return { calls, missing };
};

/** The adapter the device came from, as the browser describes it. */
const adapterOf = (renderer: PerfRenderer) => {
  const device = Reflect.get(renderer.backend, 'device') as
    | undefined
    | {
        readonly adapterInfo?: Partial<
          Record<'architecture' | 'description' | 'device' | 'vendor', string>
        >;
      };
  const info = device?.adapterInfo;

  return {
    architecture: info?.architecture ?? '',
    backend: renderer.backend.constructor.name,
    description: info?.description ?? '',
    device: info?.device ?? '',
    vendor: info?.vendor ?? ''
  };
};

/**
 * Starts the probe: it subscribes to the loop's frame metrics now (debug sessions only) and stops on `dispose`. Nothing
 * runs per frame but two writes into fixed rings.
 */
// spec: docs/specs/game/scenes/validation.md#measurement
export const createPerfProbe = ({
  loop,
  pipeline,
  renderer,
  settings,
  windowFrames = PERF_WINDOW_FRAMES
}: PerfProbeInputs) => {
  const cpu = createSampleRing(windowFrames);
  const intervals = createSampleRing(windowFrames);
  const stop = loop.onMetrics((cpuMs, intervalMs) => {
    cpu.push(cpuMs);
    // The loop's first frame after a start has no interval.
    if (intervalMs > 0) intervals.push(intervalMs);
  });

  /** The record; every field is plain data, so `JSON.stringify` keeps all of it. */
  const snapshot = (frames = windowFrames) => {
    const intervalSummary = summarise(intervals.values().slice(-frames));
    const inspector = renderer.inspector as unknown;
    const resolved =
      inspector === null || inspector === undefined
        ? undefined
        : resolvedFrames(inspector, frames);
    const perFrame = resolved?.map(callsOf) ?? [];
    const missing = perFrame.reduce((sum, frame) => sum + frame.missing, 0);
    const frameGpu = perFrame.map(({ calls }) =>
      calls.reduce((sum, call) => sum + call.gpu, 0)
    );
    const { memory, render } = renderer.info;
    const canvas = renderer.domElement;

    return {
      adapter: adapterOf(renderer),
      cpuFrameMs: summarise(cpu.values().slice(-frames)),
      fps: fpsOf(intervalSummary),
      frameIntervalMs: intervalSummary,
      gpu:
        resolved === undefined || resolved.length === 0
          ? {
              frameMs: summarise([]),
              frames: 0,
              passes: [],
              source: 'none' as const,
              why:
                resolved === undefined
                  ? 'no three.js Inspector on the renderer: open the page with ?debug&inspector'
                  : 'no resolved Inspector frame yet'
            }
          : {
              frameMs: summarise(frameGpu),
              frames: resolved.length,
              /** Calls whose pass had no timestamp query (counted 0 ms). */
              missingTimestamps: missing,
              passes: passesOf(perFrame.map(({ calls }) => calls)),
              source: 'inspector' as const
            },
      graphics:
        settings === undefined
          ? null
          : { report: settings.report(), ...settings.toJSON() },
      memory: { ...memory },
      pipeline: pipeline?.() ?? null,
      render: {
        drawCalls: render.drawCalls,
        frameCalls: render.frameCalls,
        lines: render.lines,
        points: render.points,
        triangles: render.triangles
      },
      renderSize: {
        cssHeight: canvas.clientHeight,
        cssWidth: canvas.clientWidth,
        height: canvas.height,
        pixelRatio: renderer.getPixelRatio(),
        width: canvas.width
      },
      takenAtMs: performance.now(),
      version: PERF_SNAPSHOT_VERSION,
      windowFrames: frames
    };
  };

  return {
    /** The console seam: `window.botzin.perf`. */
    commands: {
      /** Forgets the CPU and interval windows (for example after a settings change), so the next snapshot is fresh. */
      reset: () => {
        cpu.clear();
        intervals.clear();
      },
      /** How many frames each window holds now: `{ cpu, intervals }`. */
      samples: () => ({ cpu: cpu.count(), intervals: intervals.count() }),
      /** The record over the newest `frames` frames (the whole window by default), as plain data. */
      snapshot
    },
    /** Stops listening to the loop. */
    dispose: stop
  };
};

/** The probe: the success value of {@link createPerfProbe}. */
export type PerfProbe = ReturnType<typeof createPerfProbe>;
