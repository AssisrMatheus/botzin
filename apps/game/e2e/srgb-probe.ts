// T-311 oracle: a probe page draws the constant colour (0.2, 0.6, 0.6) on a WebGPU canvas configured like the
// renderer's (`rgba16float`, premultiplied, extended tone mapping: three.js `outputBufferType` HalfFloat) and as a DOM
// swatch; the screenshot the harnesses score must read exactly sRGB (51, 153, 153) in both. Run once per adapter:
// `bun run e2e/srgb-probe.ts` (the real GPU) and `bun run e2e/srgb-probe.ts --swiftshader`.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createBrowser } from './browser.ts';
import { enterHarness } from './harness-lifecycle.ts';
import { decodePng } from './map-capture.ts';
import { hasIccProfile } from './srgb-capture.ts';

const EXPECTED = [51, 153, 153];
const PAGE = `<!doctype html><body style="margin:0;background:#000">
<canvas id="c" width="200" height="100" style="position:absolute;left:0;top:0"></canvas>
<div style="position:absolute;left:200px;top:0;width:200px;height:100px;background:rgb(51,153,153)"></div>
<script>(async () => {
  const adapter = await navigator.gpu.requestAdapter();
  const device = await adapter.requestDevice();
  const context = document.getElementById('c').getContext('webgpu');
  context.configure({ device, format: 'rgba16float', alphaMode: 'premultiplied', toneMapping: { mode: 'extended' },
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const encoder = device.createCommandEncoder();
  encoder.beginRenderPass({ colorAttachments: [{ view: context.getCurrentTexture().createView(),
    clearValue: { r: 0.2, g: 0.6, b: 0.6, a: 1 }, loadOp: 'clear', storeOp: 'store' }] }).end();
  device.queue.submit([encoder.finish()]);
  document.title = 'probe-done';
})()</script>`;

/** Reads the pixel at (x, y) of an RGB image. */
const pixel = (
  image: { data: Uint8Array; width: number },
  x: number,
  y: number
) => {
  const at = (y * image.width + x) * 3;

  return [...image.data.subarray(at, at + 3)];
};

if (import.meta.main) {
  await enterHarness('srgb-probe', 300);

  const server = Bun.serve({
    /** Serves the probe page for every request. */
    fetch: () =>
      new Response(PAGE, { headers: { 'content-type': 'text/html' } }),
    hostname: '127.0.0.1',
    port: 0
  });
  const dir = mkdtempSync(join(tmpdir(), 'srgb-probe-'));
  const browser = createBrowser({});
  let failed = false;

  try {
    await browser.run(['set', 'viewport', '800', '600', '1']);
    await browser.run(['open', `http://127.0.0.1:${String(server.port)}/`]);
    await browser.evaluate(
      'new Promise((resolve) => { const t = () => document.title === "probe-done" ? resolve(1) : setTimeout(t, 50); t(); })'
    );
    await Bun.sleep(500);

    const file = join(dir, 'probe.png');

    await browser.run(['screenshot', file]);

    const bytes = readFileSync(file);
    const image = decodePng(bytes);
    const profile = hasIccProfile(bytes);

    for (const [name, x] of [
      ['webgpu', 100],
      ['dom', 300]
    ] as const) {
      const got = pixel(image, x, 50);
      const ok = got.join() === EXPECTED.join();

      failed ||= !ok;
      console.log(
        `${ok ? 'ok' : 'FAIL'} ${name}: read ${got.join(',')} expected ${EXPECTED.join(',')}`
      );
    }

    console.log(
      `profile ${profile ? 'embedded' : 'none'}, adapter ${browser.mode}`
    );
  } finally {
    await browser.run(['close']).catch(() => undefined);
    await server.stop(true);
    rmSync(dir, { force: true, recursive: true });
  }

  console.log(
    `${failed ? 'FAIL' : 'PASS'} srgb probe (${browser.mode}): screenshot reads sRGB (${EXPECTED.join(', ')})`
  );
  process.exitCode = failed ? 1 : 0;
}
