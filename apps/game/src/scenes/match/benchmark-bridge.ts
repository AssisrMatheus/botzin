// Same-origin parent postMessage bridge for the scripted benchmark match (`?match&map=<stem>&benchmarkScene=1`).
// Lifecycle: once loaded and activated, the child posts `{ type: 'benchmark-ready' }` to its same-origin parent. On each
// `{ type: 'benchmark-trial', id, settings }` message, it applies transient graphics settings (without touching player
// storage), awaits baking and actual shader warm-up, resets the simulation to tick 0 and steps deterministic combat over
// representative visible render frames, then posts `{ type: 'benchmark-sample', id, frames }` (or `{ type: 'benchmark-error',
// id, message }`). Hidden-tab frames are never sampled. Repeated trials are supported cleanly.
import { applyToAll } from '@botzin/graphics-presets/resolve-settings';
import { settingById } from '@botzin/graphics-presets/settings';

import { playerGraphicsSettings } from '../../engine/player-graphics.ts';

/** Fixed sim ticks fast-forwarded from tick 0 so sampling begins during active combat. */
export const BENCHMARK_LEAD_IN_TICKS = 220;

/** Real render frames drawn after shader warm-up before recording frame durations. */
export const BENCHMARK_WARMUP_FRAMES = 6;

/** Representative render frames recorded per trial. */
export const BENCHMARK_SAMPLE_FRAMES = 180;

/** Gives final 0.1% frame-time statistics at least one thousand observed intervals. */
const VERIFICATION_FRAMES = 1000;

/** Fixed simulation step in milliseconds fed per rendered frame during a benchmark trial (2 x 32 ms ticks). */
export const BENCHMARK_FRAME_STEP_MS = 64;

/** Visible frames awaited to re-establish steady rAF cadence after a hidden-tab interruption. */
const SETTLE_AFTER_HIDDEN_FRAMES = 2;

/** Scene hooks driven by the benchmark bridge. */
export type BenchmarkBridgeDeps = Readonly<{
  /** Applies a full transient graphics settings map; returns an Error when refused. */
  readonly applySettings: (
    settings: Readonly<Record<string, unknown>>
  ) => unknown;
  /** Awaits initial sky/lighting bakes and GPU idle for the newly applied settings. */
  readonly bakeInitial: (signal: AbortSignal) => Promise<void>;
  /** Injectable host; defaults to the browser's `window` and `document`. */
  readonly host?: BenchmarkHost;
  /** Fixed sim ticks fast-forwarded before warmup; defaults to {@link BENCHMARK_LEAD_IN_TICKS}. */
  readonly leadInTicks?: number;
  /** Resets the local match simulation back to tick 0 so every trial replays identical combat. */
  readonly resetMatch: () => Error | undefined;
  /** Number of measured frames per trial; defaults to {@link BENCHMARK_SAMPLE_FRAMES}. */
  readonly sampleFrames?: number;
  /** Advances the simulation deterministically by `ticks` ticks without rendering. */
  readonly stepLeadIn: (ticks: number) => void;
  /** Runs actual shader warm-up and awaits GPU idle before sampling. */
  readonly warmUp: (signal: AbortSignal) => Promise<void>;
  /** Real render frames drawn before sampling; defaults to {@link BENCHMARK_WARMUP_FRAMES}. */
  readonly warmupFrames?: number;
}>;

/** Outbound messages posted by the benchmark match iframe to its same-origin parent. */
export type BenchmarkChildMessage =
  | Readonly<{
      readonly frames: readonly number[];
      readonly id: number;
      readonly type: 'benchmark-sample';
    }>
  | Readonly<{ readonly id: number; readonly type: 'benchmark-unsupported' }>
  | Readonly<{
      readonly id?: number;
      readonly message: string;
      readonly type: 'benchmark-error';
    }>
  | Readonly<{ readonly type: 'benchmark-ready' }>;

/** Browser host capabilities injected into the bridge (the real window/document by default, a fake in tests). */
export type BenchmarkHost = Readonly<{
  /** Subscribes to window `message` events; returns the unsubscribe callback. */
  readonly addMessageListener: (
    listener: (event: BenchmarkMessageEvent) => void
  ) => () => void;
  /** Subscribes to document `visibilitychange` events; returns the unsubscribe callback. */
  readonly addVisibilityListener: (listener: () => void) => () => void;
  /** Whether the tab is currently visible (never sample while hidden). */
  readonly isVisible: () => boolean;
  /** Monotonic clock in milliseconds (`performance.now`). */
  readonly now: () => number;
  /** Expected same-origin string (`window.location.origin`). */
  readonly origin: string;
  /** Expected parent window (`window.parent`). */
  readonly parent: unknown;
  /** Posts a message to the same-origin parent window (no-op when not embedded). */
  readonly postToParent: (message: BenchmarkChildMessage) => void;
}>;

/** Minimal message event shape checked by the bridge. */
export type BenchmarkMessageEvent = Readonly<{
  readonly data: unknown;
  readonly origin: string;
  readonly source: unknown;
}>;

/** Inbound trial request from the same-origin parent window. */
export type BenchmarkTrialMessage = Readonly<{
  readonly id: number;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly type: 'benchmark-trial';
  readonly verification?: boolean;
}>;

/** Whether `value` is a non-null, non-array object. */
const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Creates the default browser host over `window` and `document`. */
const browserHost = (): BenchmarkHost => {
  const hasWindow = typeof window !== 'undefined';
  const origin = hasWindow ? window.location.origin : '';
  const parent = hasWindow ? window.parent : undefined;
  const embedded = hasWindow && window.parent !== window;

  return {
    /** Attaches a `message` listener on `window`. */
    addMessageListener: (listener) => {
      if (!embedded) return () => undefined;
      /** Forwards the browser event in the bridge's minimal shape. */
      const handle = (event: MessageEvent) => {
        listener({
          data: event.data,
          origin: event.origin,
          source: event.source
        });
      };

      window.addEventListener('message', handle);

      return () => {
        window.removeEventListener('message', handle);
      };
    },
    /** Attaches a `visibilitychange` listener on `document`. */
    addVisibilityListener: (listener) => {
      if (typeof document === 'undefined') return () => undefined;
      document.addEventListener('visibilitychange', listener);

      return () => {
        document.removeEventListener('visibilitychange', listener);
      };
    },
    /** True when the document is visible. */
    isVisible: () =>
      typeof document === 'undefined' || document.visibilityState === 'visible',
    /** Monotonic clock in milliseconds. */
    now: () => performance.now(),
    origin,
    parent,
    /** Posts to the same-origin parent when embedded in an iframe. */
    postToParent: (message) => {
      if (embedded) window.parent.postMessage(message, origin);
    }
  };
};

/** Posts a `benchmark-error` to the same-origin parent when embedded (used for boot failures). */
export const postBenchmarkError = (message: string, id?: number) => {
  if (typeof window === 'undefined' || window.parent === window) return;
  window.parent.postMessage(
    {
      ...(id === undefined ? {} : { id }),
      message,
      type: 'benchmark-error'
    } satisfies BenchmarkChildMessage,
    window.location.origin
  );
};

/** Parses and validates an incoming `benchmark-trial` message; returns `null` for unrelated messages. */
const parseTrialMessage = (
  data: unknown
):
  | BenchmarkTrialMessage
  | null
  | { readonly id?: number; readonly message: string } => {
  if (!isRecord(data) || data.type !== 'benchmark-trial') return null;

  const id = data.id;
  const validId = typeof id === 'number' && Number.isFinite(id);

  if (!validId || !isRecord(data.settings)) {
    return {
      ...(validId ? { id } : {}),
      message:
        'benchmark-trial requires a finite numeric id and a settings object'
    };
  }

  const settings: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data.settings)) {
    if (settingById(key)?.disabled) continue;
    if (!playerGraphicsSettings.some((setting) => setting.id === key))
      return { id, message: 'unknown setting ' + key };
    settings[key] = value;
  }
  return {
    id,
    settings,
    type: 'benchmark-trial',
    verification: data.verification === true
  };
};

/** Waits until `host.isVisible()` is true or `signal` aborts. */
const waitUntilVisible = (host: BenchmarkHost, signal: AbortSignal) => {
  if (host.isVisible() || signal.aborted) return Promise.resolve();

  return new Promise<void>((resolve) => {
    /** Finishes waiting and removes both listeners. */
    const finish = () => {
      detachVisibility();
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const detachVisibility = host.addVisibilityListener(() => {
      if (host.isVisible()) finish();
    });

    signal.addEventListener('abort', finish, { once: true });
    if (host.isVisible() || signal.aborted) finish();
  });
};

/**
 * Creates the benchmark protocol bridge for one match scene: announces readiness on activation, runs repeated
 * deterministic trials on demand, and never samples while the tab is hidden.
 */
export const createBenchmarkBridge = (deps: BenchmarkBridgeDeps) => {
  const host = deps.host ?? browserHost();
  const leadInTicks = deps.leadInTicks ?? BENCHMARK_LEAD_IN_TICKS;
  const warmupFrames = deps.warmupFrames ?? BENCHMARK_WARMUP_FRAMES;
  const sampleFrames = deps.sampleFrames ?? BENCHMARK_SAMPLE_FRAMES;

  type Phase = 'anchor' | 'idle' | 'preparing' | 'sampling' | 'warmup';

  let trialFrames = sampleFrames;
  let phase: Phase = 'idle';
  let activeTrialId: number | undefined;
  let activeAbort: AbortController | undefined;
  let warmupRemaining = 0;
  let lastFrameMs = 0;
  let frames: number[] = [];
  let disposed = false;
  let detachMessage: (() => void) | undefined;
  let detachVisibility: (() => void) | undefined;

  /** Resets in-progress frame collection when visibility drops so hidden-tab stalls never pollute samples. */
  const handleVisibilityChange = () => {
    if (disposed || host.isVisible()) return;
    if (phase === 'anchor' || phase === 'sampling') {
      frames = [];
      warmupRemaining = SETTLE_AFTER_HIDDEN_FRAMES;
      phase = 'warmup';
    }
  };

  /** Posts an error for a trial and returns the bridge to idle. */
  const failTrial = (id: number, message: string) => {
    phase = 'idle';
    activeTrialId = undefined;
    frames = [];
    host.postToParent({ id, message, type: 'benchmark-error' });
  };

  /** Executes one benchmark trial: apply transient settings, bake, reset, warm up, and start visible sampling. */
  const runTrial = async (trial: BenchmarkTrialMessage) => {
    activeAbort?.abort();

    const controller = new AbortController();
    /** Whether this trial was superseded or the bridge was disposed. */
    const cancelled = () => controller.signal.aborted || disposed;

    activeAbort = controller;
    activeTrialId = trial.id;
    trialFrames = trial.verification ? VERIFICATION_FRAMES : sampleFrames;
    phase = 'preparing';
    frames = [];

    try {
      // Merge onto all-classic so every trial is self-contained and never inherits stale settings from an earlier trial.
      const applied = deps.applySettings({
        ...applyToAll('classic'),
        ...trial.settings
      });

      if (
        applied instanceof Error ||
        (Array.isArray(applied) && applied.length > 0)
      ) {
        phase = 'idle';
        activeTrialId = undefined;
        if (!cancelled())
          host.postToParent({ id: trial.id, type: 'benchmark-unsupported' });

        return;
      }

      await deps.bakeInitial(controller.signal);
      if (cancelled()) return;

      const resetResult = deps.resetMatch();

      if (resetResult instanceof Error) {
        if (!cancelled()) failTrial(trial.id, resetResult.message);

        return;
      }

      if (leadInTicks > 0) deps.stepLeadIn(leadInTicks);

      await deps.warmUp(controller.signal);
      if (cancelled()) return;

      await waitUntilVisible(host, controller.signal);
      if (cancelled()) return;

      warmupRemaining = warmupFrames;
      frames = [];
      phase = warmupRemaining > 0 ? 'warmup' : 'anchor';
    } catch (error: unknown) {
      if (cancelled()) return;
      failTrial(
        trial.id,
        error instanceof Error ? error.message : String(error)
      );
    }
  };

  /** Handles an incoming `message` event, accepting only strict same-origin parent messages. */
  const onMessage = (event: BenchmarkMessageEvent) => {
    if (disposed) return;
    if (event.origin !== host.origin || event.source !== host.parent) return;

    const parsed = parseTrialMessage(event.data);

    if (parsed === null) return;
    if (!('type' in parsed)) {
      host.postToParent({
        ...(parsed.id === undefined ? {} : { id: parsed.id }),
        message: parsed.message,
        type: 'benchmark-error'
      });

      return;
    }

    void runTrial(parsed);
  };

  /**
   * Returns the deterministic simulation step (ms) for the current frame, or `undefined` when idle so standalone
   * benchmark viewing runs in real time. Returns `0` while preparing a trial so the sim does not drift during bakes.
   */
  const frameStepMs = (): number | undefined => {
    if (phase === 'idle') return undefined;
    if (phase === 'preparing') return 0;

    return host.isVisible() ? BENCHMARK_FRAME_STEP_MS : 0;
  };

  /** Called once per rendered frame after `pipeline.render()` to advance warmup and collect frame durations. */
  const onFrameRendered = () => {
    if (disposed || phase === 'idle' || phase === 'preparing') return;

    if (!host.isVisible()) {
      handleVisibilityChange();

      return;
    }

    if (phase === 'warmup') {
      warmupRemaining -= 1;
      if (warmupRemaining <= 0) phase = 'anchor';

      return;
    }

    const nowMs = host.now();

    if (phase === 'anchor') {
      lastFrameMs = nowMs;
      frames = [];
      phase = 'sampling';

      return;
    }

    const durationMs = nowMs - lastFrameMs;

    lastFrameMs = nowMs;
    if (durationMs > 0 && Number.isFinite(durationMs)) {
      frames.push(durationMs);
    }

    if (frames.length >= trialFrames && activeTrialId !== undefined) {
      const id = activeTrialId;
      const recorded = frames;

      phase = 'idle';
      activeTrialId = undefined;
      frames = [];
      host.postToParent({
        frames: recorded,
        id,
        type: 'benchmark-sample'
      });
    }
  };

  /** Attaches parent and visibility listeners and notifies the same-origin parent that the scene is ready. */
  const activate = () => {
    if (disposed) return;
    detachMessage = host.addMessageListener(onMessage);
    detachVisibility = host.addVisibilityListener(handleVisibilityChange);
    host.postToParent({ type: 'benchmark-ready' });
  };

  /** Aborts any active trial and removes all listeners. Idempotent. */
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    activeAbort?.abort();
    activeAbort = undefined;
    phase = 'idle';
    activeTrialId = undefined;
    frames = [];
    detachMessage?.();
    detachVisibility?.();
    detachMessage = undefined;
    detachVisibility = undefined;
  };

  return {
    activate,
    dispose,
    frameStepMs,
    onFrameRendered
  };
};
