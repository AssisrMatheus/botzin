import { describe, expect, test } from 'bun:test';

import {
  BENCHMARK_FRAME_STEP_MS,
  type BenchmarkChildMessage,
  type BenchmarkHost,
  type BenchmarkMessageEvent,
  createBenchmarkBridge
} from './benchmark-bridge.ts';

/** Builds a controllable fake host for testing the same-origin parent protocol and visibility handling. */
const createFakeHost = (origin = 'https://botzin.example') => {
  const parent = { role: 'parent' };
  const posted: BenchmarkChildMessage[] = [];
  const messageListeners = new Set<(event: BenchmarkMessageEvent) => void>();
  const visibilityListeners = new Set<() => void>();
  let visible = true;
  let clockMs = 100;

  const host: BenchmarkHost = {
    /** Registers a message listener. */
    addMessageListener: (listener) => {
      messageListeners.add(listener);

      return () => {
        messageListeners.delete(listener);
      };
    },
    /** Registers a visibility listener. */
    addVisibilityListener: (listener) => {
      visibilityListeners.add(listener);

      return () => {
        visibilityListeners.delete(listener);
      };
    },
    /** Current tab visibility. */
    isVisible: () => visible,
    /** Current monotonic clock in ms. */
    now: () => clockMs,
    origin,
    parent,
    /** Records outbound messages. */
    postToParent: (message) => {
      posted.push(message);
    }
  };

  /** Dispatches a message event into the bridge. */
  const send = (
    data: unknown,
    eventOrigin = origin,
    source: unknown = parent
  ) => {
    for (const listener of [...messageListeners]) {
      listener({ data, origin: eventOrigin, source });
    }
  };

  /** Updates tab visibility and notifies listeners. */
  const setVisible = (next: boolean) => {
    visible = next;
    for (const listener of [...visibilityListeners]) listener();
  };

  /** Advances the monotonic clock by `ms`. */
  const advanceClock = (ms: number) => {
    clockMs += ms;
  };

  return { advanceClock, host, parent, posted, send, setVisible };
};

/** Flushes microtasks so async trial preparation steps settle. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('createBenchmarkBridge', () => {
  test('posts benchmark-ready on activate and ignores cross-origin or non-parent messages', async () => {
    const fake = createFakeHost();
    const applied: Readonly<Record<string, unknown>>[] = [];
    const bridge = createBenchmarkBridge({
      /** Records applied settings. */
      applySettings: (settings) => {
        applied.push(settings);
      },
      /** Instant bake. */
      bakeInitial: () => Promise.resolve(),
      host: fake.host,
      leadInTicks: 2,
      /** No-op reset. */
      resetMatch: () => undefined,
      sampleFrames: 3,
      /** No-op lead-in. */
      stepLeadIn: () => undefined,
      /** Instant warm-up. */
      warmUp: () => Promise.resolve(),
      warmupFrames: 1
    });

    bridge.activate();
    expect(fake.posted).toEqual([{ type: 'benchmark-ready' }]);

    // Cross-origin and non-parent sources are ignored silently.
    fake.send(
      { id: 1, settings: { shadowQuality: 'high' }, type: 'benchmark-trial' },
      'https://evil.example',
      fake.parent
    );
    fake.send(
      { id: 2, settings: { shadowQuality: 'high' }, type: 'benchmark-trial' },
      fake.host.origin,
      { role: 'other-frame' }
    );
    await flush();
    expect(applied).toHaveLength(0);
    expect(fake.posted).toHaveLength(1);

    bridge.dispose();
  });

  test('runs transient settings, bake, reset, lead-in, shader warm-up, and repeated trials deterministically', async () => {
    const fake = createFakeHost();
    const events: string[] = [];
    const applied: Readonly<Record<string, unknown>>[] = [];
    const bridge = createBenchmarkBridge({
      /** Records settings applied. */
      applySettings: (settings) => {
        events.push('apply');
        applied.push(settings);
      },
      /** Records bake. */
      bakeInitial: () => {
        events.push('bake');

        return Promise.resolve();
      },
      host: fake.host,
      leadInTicks: 5,
      /** Records reset. */
      resetMatch: () => {
        events.push('reset');

        return undefined;
      },
      sampleFrames: 4,
      /** Records lead-in ticks. */
      stepLeadIn: (ticks) => {
        events.push(`leadIn:${String(ticks)}`);
      },
      /** Records shader warm-up. */
      warmUp: () => {
        events.push('warmUp');

        return Promise.resolve();
      },
      warmupFrames: 2
    });

    bridge.activate();
    expect(bridge.frameStepMs()).toBeUndefined();

    // Trial 1
    fake.send({
      id: 1,
      settings: {
        bloomIntensity: 0.6,
        depthEffects: 'ultra',
        shadowQuality: 'high'
      },
      type: 'benchmark-trial'
    });
    await flush();

    expect(events).toEqual(['apply', 'bake', 'reset', 'leadIn:5', 'warmUp']);
    expect(applied[0]?.depthEffects).toBe('classic');
    expect(applied[0]?.shadowQuality).toBe('high');
    expect(applied[0]?.bloomIntensity).toBe(0.6);
    expect(bridge.frameStepMs()).toBe(BENCHMARK_FRAME_STEP_MS);

    // 2 warmup frames + 1 anchor frame + 4 sampled frames
    const deltas = [12, 14, 16.5, 18, 15.5, 17, 16];

    for (const dt of deltas) {
      fake.advanceClock(dt);
      bridge.onFrameRendered();
    }

    expect(fake.posted).toEqual([
      { type: 'benchmark-ready' },
      { frames: [18, 15.5, 17, 16], id: 1, type: 'benchmark-sample' }
    ]);
    expect(bridge.frameStepMs()).toBeUndefined();

    // Trial 2: omitted bloomIntensity resets to classic (no bleed from Trial 1)
    fake.send({
      id: 2,
      settings: { shadowQuality: 'low' },
      type: 'benchmark-trial'
    });
    await flush();

    expect(applied[1]?.shadowQuality).toBe('low');
    expect(applied[1]?.bloomIntensity).toBe(0);

    for (const dt of [10, 10, 10, 8, 9, 8.5, 9.5]) {
      fake.advanceClock(dt);
      bridge.onFrameRendered();
    }

    expect(fake.posted[2]).toEqual({
      frames: [8, 9, 8.5, 9.5],
      id: 2,
      type: 'benchmark-sample'
    });

    bridge.dispose();
  });

  test('avoids hidden-tab sampling by waiting for visibility and discarding tainted frames', async () => {
    const fake = createFakeHost();
    const bridge = createBenchmarkBridge({
      /** Accepts settings. */
      applySettings: () => undefined,
      /** Instant bake. */
      bakeInitial: () => Promise.resolve(),
      host: fake.host,
      leadInTicks: 0,
      /** No-op reset. */
      resetMatch: () => undefined,
      sampleFrames: 3,
      /** No-op lead-in. */
      stepLeadIn: () => undefined,
      /** Instant warm-up. */
      warmUp: () => Promise.resolve(),
      warmupFrames: 1
    });

    bridge.activate();
    fake.setVisible(false);

    // Trial started while hidden waits for visibility before entering warmup/sampling.
    fake.send({ id: 7, settings: {}, type: 'benchmark-trial' });
    await flush();
    expect(bridge.frameStepMs()).toBe(0);

    // Tab becomes visible -> warmup starts.
    fake.setVisible(true);
    await flush();
    expect(bridge.frameStepMs()).toBe(BENCHMARK_FRAME_STEP_MS);

    // 1 warmup + 1 anchor + 1 sample, then tab hides mid-sample!
    fake.advanceClock(16);
    bridge.onFrameRendered(); // warmup
    fake.advanceClock(16);
    bridge.onFrameRendered(); // anchor
    fake.advanceClock(16);
    bridge.onFrameRendered(); // sample #1

    // Tab hides for 1500 ms -> sample #1 is discarded, bridge waits.
    fake.setVisible(false);
    fake.advanceClock(1500);
    bridge.onFrameRendered(); // ignored while hidden
    expect(fake.posted).toHaveLength(1);

    // Tab returns: 2 settle frames + 1 anchor + 3 clean samples
    fake.setVisible(true);
    for (const dt of [20, 16, 16, 11, 12, 13]) {
      fake.advanceClock(dt);
      bridge.onFrameRendered();
    }

    expect(fake.posted[1]).toEqual({
      frames: [11, 12, 13],
      id: 7,
      type: 'benchmark-sample'
    });

    bridge.dispose();
  });

  test('posts benchmark-error when settings are refused or payload is invalid', async () => {
    const fake = createFakeHost();
    const bridge = createBenchmarkBridge({
      /** Refuses settings with an Error. */
      applySettings: () => new Error('unknown setting bogus'),
      /** Instant bake. */
      bakeInitial: () => Promise.resolve(),
      host: fake.host,
      leadInTicks: 0,
      /** No-op reset. */
      resetMatch: () => undefined,
      sampleFrames: 2,
      /** No-op lead-in. */
      stepLeadIn: () => undefined,
      /** Instant warm-up. */
      warmUp: () => Promise.resolve(),
      warmupFrames: 0
    });

    bridge.activate();
    fake.send({ id: 'bad', settings: {}, type: 'benchmark-trial' });
    fake.send({ id: 3, settings: { bogus: 1 }, type: 'benchmark-trial' });
    fake.send({
      id: 4,
      settings: { shadowQuality: 'ultra' },
      type: 'benchmark-trial'
    });
    await flush();

    expect(fake.posted).toEqual([
      { type: 'benchmark-ready' },
      {
        message:
          'benchmark-trial requires a finite numeric id and a settings object',
        type: 'benchmark-error'
      },
      { id: 3, message: 'unknown setting bogus', type: 'benchmark-error' },
      { id: 4, type: 'benchmark-unsupported' }
    ]);

    bridge.dispose();
  });
});
