// spec: docs/specs/game/scenes/validation.md#measurement
import { describe, expect, test } from 'bun:test';

import type { StutterHost } from './stutter-capture.ts';

import {
  attachStutterMatch,
  installStutterCapture
} from './stutter-capture.ts';
import { createStutterLog, STUTTER_LOG_VERSION } from './stutter-log.ts';

/** Parses every line of a dump. */
const parse = (lines: string) =>
  lines.split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);

describe('the stutter log (T-552)', () => {
  test('keeps nothing until it starts, then a header, the frames and the records', () => {
    let clock = 100;
    /** The test clock. */
    const now = () => clock;
    const log = createStutterLog({ frameCapacity: 4, now });

    log.frame(1, 2, 3, 4);
    log.record('event', { kind: 'shotFired' });
    expect(log.status().frames).toBe(0);
    log.start('run');
    log.frame(110, 5, 16.666, 0);
    clock = 120;
    log.record('event', { kind: 'shotFired', tick: 7 });
    log.stop();

    const page = log.dump();
    const lines = parse(page.lines);

    expect(page.next).toBeNull();
    expect(page.total).toBe(3);
    expect(lines[0]).toMatchObject({
      frames: 1,
      k: 'header',
      label: 'run',
      records: 1,
      version: STUTTER_LOG_VERSION
    });
    expect(lines[1]).toEqual({ cpu: 5, dt: 16.67, k: 'frame', t: 110 });
    expect(lines[2]).toEqual({
      k: 'event',
      kind: 'shotFired',
      t: 120,
      tick: 7
    });
  });

  test('the frame ring keeps the newest frames, oldest first, and pages split the dump', () => {
    /** A clock that never moves. */
    const now = () => 0;
    const log = createStutterLog({ frameCapacity: 3, now });

    log.start();
    for (let index = 0; index < 5; index += 1) log.frame(index, 1, 1, 0);
    log.stop();
    expect(log.status()).toMatchObject({ droppedFrames: 2, frames: 3 });

    const first = log.dump(0, 2);
    const second = log.dump(first.next ?? 0, 2);
    const times = [...parse(first.lines), ...parse(second.lines)]
      .filter((line) => line.k === 'frame')
      .map((line) => line.t);

    expect(first.next).toBe(2);
    expect(second.next).toBeNull();
    expect(times).toEqual([2, 3, 4]);
  });
});

describe('the stutter capture (T-552)', () => {
  test('wraps GPU calls, records only while recording, and taps the match', () => {
    let clock = 0;
    const calls: string[] = [];

    /** A stand-in for the WebGPU device. */
    class FakeDevice {
      /** Creates a texture. */
      createTexture(descriptor: unknown) {
        calls.push('createTexture');
        clock += 3;

        return descriptor;
      }
    }
    /** Does nothing (the host's listeners). */
    const ignore = () => undefined;
    /** The test clock. */
    const now = () => clock;
    const host = {
      addEventListener: ignore,
      GPUDevice: FakeDevice,
      performance: { now },
      removeEventListener: ignore
    } as unknown as StutterHost;
    const capture = installStutterCapture(host);
    const device = new FakeDevice();
    const metrics: ((cpu: number, interval: number) => void)[] = [];
    let ready: (() => void) | undefined;
    const backend = {
      /** Stands in for `WebGPUBackend.createRenderPipeline`. */
      createRenderPipeline: (renderObject: unknown, promises: unknown) => [
        renderObject,
        promises
      ]
    };
    const feed = attachStutterMatch({
      events: {
        /** Keeps the ready listener so the test can end the loading phase. */
        on: (_type, listener) => {
          ready = listener;

          return ignore;
        }
      },
      loop: {
        /** Keeps the listener so the test can deliver a frame. */
        onMetrics: (listener) => {
          metrics.push(listener);

          return ignore;
        }
      },
      renderer: { backend }
    });

    device.createTexture({ format: 'rgba8unorm', size: [4, 2] });
    // Before any start: the audit keeps it anyway, in the loading phase.
    backend.createRenderPipeline(
      {
        context: { renderTarget: null, sampleCount: 4, textures: [] },
        material: { id: 7, name: 'bot', type: 'MeshStandardNodeMaterial' },
        object: { name: 'body', parent: { name: 'Bot01' }, type: 'Mesh' }
      },
      null
    );
    ready?.();
    capture.commands.start('test');
    device.createTexture({ format: 'bc7-rgba-unorm', size: [8, 8, 1] });
    metrics[0]?.(4, 16);
    feed?.tap({
      events: [
        {
          confirmed: true,
          event: { botId: 3, kind: 'shotFired', weaponId: 'SingleCannon' },
          id: 1,
          tick: 9
        }
      ],
      snapshot: {
        entities: [{ defId: 'HealthPack', id: 40, kind: 'item' }],
        tick: 9
      }
    } as unknown as Parameters<NonNullable<typeof feed>['tap']>[0]);
    feed?.tap({
      events: [],
      snapshot: { entities: [], tick: 10 }
    } as unknown as Parameters<NonNullable<typeof feed>['tap']>[0]);
    backend.createRenderPipeline(
      {
        context: {
          renderTarget: { texture: { name: 'prePass' } },
          sampleCount: 1,
          textures: [{ format: 1016, name: 'prePass' }]
        },
        material: { id: 7, name: 'bot', type: 'MeshStandardNodeMaterial' },
        object: { name: 'body', parent: { name: 'Bot01' }, type: 'Mesh' }
      },
      null
    );
    capture.commands.mark('fire key');
    capture.commands.stop();

    const lines = parse(capture.commands.dump().lines);
    const kinds = lines.map((line) =>
      line.k === 'event' ? `event:${String(line.kind)}` : line.k
    );

    expect(calls).toEqual(['createTexture', 'createTexture']);
    expect(kinds).toEqual([
      'header',
      'frame',
      'createTexture',
      'event:shotFired',
      'event:itemAppeared',
      'event:itemLeft',
      'mark',
      'pipeline',
      'phase',
      'pipeline'
    ]);
    expect(lines.filter((line) => line.k === 'pipeline')).toMatchObject([
      {
        material: 'bot',
        object: 'body < Bot01',
        pass: 'canvas',
        phase: 'loading',
        samples: 4
      },
      { formats: '1016', pass: 'prePass', phase: 'play' }
    ]);
    expect(lines.find((line) => line.k === 'createTexture')).toMatchObject({
      format: 'bc7-rgba-unorm',
      height: 8,
      ms: 3,
      width: 8
    });
    expect(lines.find((line) => line.kind === 'shotFired')).toMatchObject({
      botId: 3,
      tick: 9,
      weaponId: 'SingleCannon'
    });
    capture.uninstall();
  });
});
