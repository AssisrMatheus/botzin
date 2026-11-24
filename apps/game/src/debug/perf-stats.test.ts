// spec: docs/specs/game/scenes/validation.md#measurement
import { describe, expect, test } from 'bun:test';

import { createPerfProbe } from './perf-snapshot.ts';
import {
  createSampleRing,
  fpsOf,
  passesOf,
  percentile,
  summarise
} from './perf-stats.ts';

describe('the perf numbers', () => {
  test('the ring keeps the newest samples, oldest first', () => {
    const ring = createSampleRing(3);

    for (const value of [1, 2, 3, 4, 5]) ring.push(value);
    expect(ring.count()).toBe(3);
    expect(ring.values()).toEqual([3, 4, 5]);
    ring.clear();
    expect(ring.values()).toEqual([]);
  });

  test('nearest-rank percentiles and the summary', () => {
    const values = Array.from({ length: 100 }, (_unused, index) => index + 1);

    expect(percentile(values, 50)).toBe(50);
    expect(percentile(values, 95)).toBe(95);
    expect(percentile(values, 99)).toBe(99);
    expect(percentile([], 50)).toBe(0);

    const summary = summarise([4, 1, 3, 2]);

    expect(summary).toEqual({
      count: 4,
      max: 4,
      mean: 2.5,
      min: 1,
      p50: 2,
      p95: 4,
      p99: 4
    });
    expect(summarise([]).mean).toBe(0);
  });

  test('fps comes from the intervals: the slow percentiles are the lows', () => {
    const fps = fpsOf(summarise([10, 10, 10, 20]));

    expect(fps.mean).toBeCloseTo(1000 / 12.5, 12);
    expect(fps.p50).toBe(100);
    expect(fps.low1).toBe(50);
    expect(fps.low5).toBe(50);
  });

  test('passes sum their calls per frame and sort by GPU time', () => {
    const passes = passesOf([
      [
        { cpu: 0.1, gpu: 1, name: 'Scene' },
        { cpu: 0.1, gpu: 0.5, name: 'QuadMesh' },
        { cpu: 0.1, gpu: 0.25, name: 'QuadMesh' }
      ],
      [
        { cpu: 0.1, gpu: 3, name: 'Scene' },
        { cpu: 0.1, gpu: 0.25, name: 'QuadMesh' }
      ]
    ]);

    expect(passes.map((pass) => pass.name)).toEqual(['Scene', 'QuadMesh']);
    expect(passes[0]?.gpuMs.mean).toBe(2);
    expect(passes[1]?.gpuMs.mean).toBe(0.5);
    expect(passes[1]?.callsPerFrame).toBe(1.5);
  });

  test('the probe serialises a complete record from the loop, the Inspector frames and renderer.info', () => {
    let listener: ((cpuMs: number, intervalMs: number) => void) | undefined;
    let stopped = false;
    /** One resolved Inspector frame with a scene pass of `gpu` ms. */
    const frame = (gpu: number) => ({
      computes: [{ cpu: 0.01, gpu: 0.1, name: 'sky: compute' }],
      renders: [
        { cpu: 0.2, gpu, name: 'Scene' },
        { cpu: 0.1, gpu: 0.4, name: 'QuadMesh' }
      ],
      resolvedCompute: true,
      resolvedRender: true
    });
    const renderer = {
      backend: Object.assign(
        Object.create({ constructor: { name: 'WebGPUBackend' } }) as object,
        {
          device: { adapterInfo: { architecture: 'ampere', vendor: 'nvidia' } }
        }
      ),
      domElement: {
        clientHeight: 720,
        clientWidth: 1280,
        height: 1440,
        width: 2560
      },
      /** The pixel ratio the fake renderer reports. */
      getPixelRatio: () => 2,
      info: {
        memory: { geometries: 3, textures: 7, total: 99 },
        render: {
          drawCalls: 42,
          frameCalls: 5,
          lines: 0,
          points: 0,
          triangles: 1000
        }
      },
      inspector: {
        frames: [frame(2), frame(4), { ...frame(9), resolvedRender: false }]
      }
    };
    const probe = createPerfProbe({
      loop: {
        /** Keeps the listener, as the loop would. */
        onMetrics: (next) => {
          listener = next;

          return () => {
            stopped = true;
          };
        }
      },
      renderer: renderer as never
    });

    listener?.(3, 0);
    listener?.(5, 10);
    listener?.(7, 20);

    const record = JSON.parse(
      JSON.stringify(probe.commands.snapshot())
    ) as ReturnType<typeof probe.commands.snapshot>;

    expect(record.cpuFrameMs.mean).toBe(5);
    expect(record.frameIntervalMs.count).toBe(2);
    expect(record.fps.mean).toBeCloseTo(1000 / 15, 12);
    expect(record.gpu.source).toBe('inspector');
    expect(record.gpu.frames).toBe(2);
    expect(record.gpu.frameMs.mean).toBeCloseTo(3.5, 12);
    expect(record.gpu.passes.map((pass) => pass.name)).toEqual([
      'Scene',
      'QuadMesh',
      'sky: compute'
    ]);
    expect(record.render.drawCalls).toBe(42);
    expect(record.render.triangles).toBe(1000);
    expect(record.memory).toMatchObject({
      geometries: 3,
      textures: 7,
      total: 99
    });
    expect(record.renderSize).toEqual({
      cssHeight: 720,
      cssWidth: 1280,
      height: 1440,
      pixelRatio: 2,
      width: 2560
    });
    expect(record.adapter.architecture).toBe('ampere');
    expect(record.graphics).toBeNull();
    probe.dispose();
    expect(stopped).toBe(true);
  });

  test('without the Inspector the GPU section says why it is empty', () => {
    const probe = createPerfProbe({
      loop: {
        /** Never calls back. */
        onMetrics: () => () => undefined
      },
      renderer: {
        backend: {},
        domElement: { clientHeight: 0, clientWidth: 0, height: 0, width: 0 },
        /** The pixel ratio the fake renderer reports. */
        getPixelRatio: () => 1,
        info: { memory: {}, render: {} },
        inspector: null
      } as never
    });
    const { gpu } = probe.commands.snapshot();

    expect(gpu.source).toBe('none');
    expect('why' in gpu && gpu.why).toContain('?debug&inspector');
  });
});
