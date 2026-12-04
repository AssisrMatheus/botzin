// spec: docs/specs/game/scenes/validation.md#measurement
import { describe, expect, test } from 'bun:test';

import {
  analyseCapture,
  distributionOf,
  markdownOf,
  parseCapture,
  pipelineAudit,
  webgpuErrorsOf
} from './stutter-analysis.ts';

/** A capture of steady 16 ms frames with one 120 ms frame 100 ms after a shot, overlapping a pipeline creation. */
const capture = () => {
  const lines: string[] = [JSON.stringify({ k: 'header', t: 0 })];

  for (let t = 16; t <= 2000; t += 16) {
    const dt = t === 1216 ? 120 : 16;

    lines.push(
      JSON.stringify({
        cpu: 4,
        dt,
        heap: t === 1216 ? 9e6 : 1e7,
        k: 'frame',
        t
      })
    );
  }
  lines.push(
    JSON.stringify({ k: 'event', kind: 'shotFired', t: 1116, tick: 40 }),
    JSON.stringify({ k: 'event', kind: 'shotFired', t: 400, tick: 12 }),
    JSON.stringify({
      k: 'createRenderPipeline',
      label: 'explosion',
      ms: 90,
      t: 1110
    }),
    JSON.stringify({
      k: 'loaf',
      ms: 118,
      scripts: [
        {
          fn: 'getRenderPipeline',
          invoker: 'FrameRequestCallback',
          ms: 100,
          type: 'user-callback',
          url: '/three.webgpu.js'
        }
      ],
      t: 1100
    }),
    JSON.stringify({ k: 'input', t: 1000, type: 'keydown' })
  );

  return lines.join('\n');
};

describe('the stutter analysis (T-552)', () => {
  test('ties the long frame to the event before it and names what overlapped it', () => {
    const analysis = analyseCapture(parseCapture(capture()));
    const shot = analysis.kinds.find((kind) => kind.kind === 'shotFired');

    expect(analysis.baseline.p50).toBe(16);
    expect(analysis.threshold).toBe(32);
    expect(shot).toMatchObject({ hit: 1, occurrences: 2 });
    expect(shot?.worst?.dt).toBe(120);
    expect(shot?.worst?.tick).toBe(40);
    expect(shot?.worst?.cause.kinds.createRenderPipeline).toEqual({
      count: 1,
      ms: 90
    });
    expect(shot?.worst?.cause.scripts[0]).toContain('getRenderPipeline');
    expect(shot?.worst?.cause.heapDrop).toBe(1e6);
    expect(
      analysis.longFrames[0]?.before.some((line) => line.includes('keydown'))
    ).toBe(true);
    expect(markdownOf(analysis)).toContain('| shotFired | 2 | 1 (50.0%)');
  });

  test('nearest-rank percentiles', () => {
    expect(distributionOf([1, 2, 3, 4])).toEqual({
      count: 4,
      max: 4,
      p50: 2,
      p95: 4,
      p99: 4
    });
    expect(distributionOf([])).toMatchObject({ count: 0, p50: 0 });
  });

  test('the pipeline audit groups play pipelines by cause and finds warmed materials compiled again', () => {
    /** One audit line with these fields. */
    const line = (fields: Record<string, unknown>) =>
      JSON.stringify({ k: 'pipeline', kind: 'render', ...fields });
    const audit = pipelineAudit(
      parseCapture(
        [
          line({
            material: 'bot',
            materialId: 7,
            materialType: 'M',
            object: 'body',
            pass: 'canvas',
            phase: 'loading',
            t: 1
          }),
          JSON.stringify({ k: 'event', kind: 'shotFired', t: 100 }),
          line({
            material: 'bot',
            materialId: 7,
            materialType: 'M',
            object: 'body',
            pass: 'prePass',
            phase: 'play',
            t: 150
          }),
          line({
            material: 'ball',
            materialId: 9,
            materialType: 'M',
            object: 'shot',
            pass: 'canvas',
            phase: 'play',
            t: 160
          }),
          line({
            material: 'ball',
            materialId: 9,
            materialType: 'M',
            object: 'shot',
            pass: 'canvas',
            phase: 'play',
            t: 900
          })
        ].join('\n')
      )
    );

    expect(audit).toMatchObject({ loading: 1, play: 3 });
    expect(audit.playCauses[0]).toEqual(['ball (M) on shot in canvas', 2]);
    expect(audit.byEvent.shotFired).toEqual([
      ['bot (M) on body in prePass', 1],
      ['ball (M) on shot in canvas', 1]
    ]);
    expect(audit.again).toEqual([
      { cause: 'bot (M) on body in prePass', loadingPasses: ['canvas'], t: 150 }
    ]);
  });
});

describe('webgpuErrorsOf', () => {
  test('counts uncaptured validation errors and refused command buffers, and keeps the first', () => {
    const result = webgpuErrorsOf([
      { text: 'Match ready' },
      {
        text: 'THREE.WebGPURenderer: Uncaptured WebGPU GPUValidationError: [Texture "local-lights"] usage (TextureBinding|RenderAttachment) includes writable usage'
      },
      {
        text: 'THREE.WebGPURenderer: Uncaptured WebGPU GPUValidationError: [Invalid CommandBuffer from CommandEncoder "renderContext_14"] is invalid.\n - While calling [Queue].Submit'
      },
      { text: 42 }
    ]);

    expect(result.count).toBe(2);
    expect(result.first).toContain('local-lights');
  });

  test('a clean console has none', () => {
    expect(
      webgpuErrorsOf([{ text: 'THREE.WebGPURenderer: ready' }, {}])
    ).toEqual({ count: 0, first: undefined });
  });
});
