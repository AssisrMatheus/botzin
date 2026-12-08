// T-091 seams that a source scan can hold without a GPU (the live ones are `e2e/materials.ts`): the match frame
// never goes around the pipeline, the output settings are explicit, and the fog formula has one home.
import { expect, test } from 'bun:test';

/** Reads a renderer source file. */
const source = (name: string) =>
  Bun.file(new URL(name, import.meta.url)).text();

test('the match draws and reads back through the pipeline, never renderer.render', async () => {
  const files = [
    '../../scenes/match/scene.ts',
    '../../scenes/match/frame.ts',
    '../../scenes/match/warm-up.ts',
    '../../scenes/match/debug-seam.ts'
  ];
  const text = (await Promise.all(files.map(source))).join('\n');

  expect(text).not.toMatch(/renderer\.render\(/);
  expect(text.match(/pipeline\.render\(\)/g)?.length).toBeGreaterThanOrEqual(2);
});

test('the renderer sets tone mapping, exposure, output colour space and buffer type in code', async () => {
  const text = (
    await Promise.all(
      [
        '../../engine/backends/output-settings.ts',
        '../../engine/backends/webgpu-shell.ts'
      ].map(source)
    )
  ).join('\n');

  expect(text).toContain('renderer.toneMapping = OUTPUT_SETTINGS.toneMapping');
  expect(text).toContain(
    'renderer.toneMappingExposure = OUTPUT_SETTINGS.exposure'
  );
  expect(text).toContain(
    'renderer.outputColorSpace = OUTPUT_SETTINGS.colorSpace'
  );
  expect(text).toContain('outputBufferType: OUTPUT_SETTINGS.bufferType');
});

// spec: docs/adr/0015-renderer-pipeline-seams.md#amendment-2026-12-04-half-float-canvas
test('the canvas is half-float and stays on the standard canvas tone mapping', async () => {
  const text = (
    await Promise.all(
      [
        '../../engine/backends/output-settings.ts',
        '../../engine/backends/webgpu-shell.ts'
      ].map(source)
    )
  ).join('\n');

  expect(text).toContain('canvasType: HalfFloatType');
  expect(text).toContain('outputType: OUTPUT_SETTINGS.canvasType');
  // A browser that refuses the format (Firefox) gets the preferred 8-bit canvas, never a failed start.
  expect(text).toContain(
    '...(halfFloat ? { outputType: OUTPUT_SETTINGS.canvasType } : {})'
  );
  expect(text).toContain("format: 'rgba16float'");
  expect(text).toContain("toneMapping: { mode: 'standard' }");
  // The wrap is in place before three.js configures the canvas.
  expect(text.indexOf('keepStandardCanvas(canvas)')).toBeLessThan(
    text.indexOf('new WebGPURenderer(')
  );
});

test('the pipeline owns the output transform, so nothing else tone-maps or encodes the frame', async () => {
  const text = await source('./pipeline.ts');

  expect(text).toContain('pipeline.outputColorTransform = false');
  expect(text).toContain('renderOutput(');
});

test('the water takes its haze from the fog model instead of repeating the formula', async () => {
  const water = await source('../world/water.ts');
  const fog = await source('./world-fog.ts');

  // The whole haze (ramp plus fog volumes, `getHazeAndFog(dist, surfaceZ - eyeZ)`), not the ramp alone.
  expect(water).toContain('scene.fog.hazeAndFog(');
  expect(water).not.toContain('scene.fogDistance');
  expect(fog).toContain('factor: (distance');
});

test('the lights live in one object: no other file makes a light', async () => {
  const text = await source('../../scenes/match/scene.ts');

  expect(text).not.toMatch(/new (Directional|Hemisphere|Ambient|Point)Light/);
  expect(await source('./scene-lighting.ts')).toContain(
    'new DirectionalLight('
  );
});
