// T-078: Chrome mid-tier CPU throttle and a landscape mobile viewport; see shell.md for limitations.
import { createBrowser } from './browser.ts';
import { collectClocks } from './perf-clocks.ts';
import {
  TEXTURE_UPLOAD_PROBE,
  type TextureUpload,
  textureUploadBytes
} from './texture-bytes.ts';

const native = process.argv.includes('--native');
const browser = createBrowser({
  launchArgs: native
    ? [
        '--args',
        '--use-vulkan=native,--use-webgpu-adapter=default,--enable-webgpu-developer-features'
      ]
    : []
});
const reservation = Bun.serve({
  /** Holds a free port briefly for the dev server. */
  fetch: () => new Response(),
  port: 0
});
const { port } = reservation;
void reservation.stop(true);
const base = `http://127.0.0.1:${String(port)}/`;
const page = `${base}?match&debug`;
const server = Bun.spawn(
  [
    'bun',
    'run',
    'dev',
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--ignore-lock'
  ],
  {
    stderr: 'ignore',
    stdout: 'ignore'
  }
);

let clocks: ReturnType<typeof collectClocks> | undefined;
try {
  for (let i = 0; i < 100; i += 1) {
    try {
      if ((await fetch(base)).ok) break;
    } catch {
      /* server starting */
    }
    await Bun.sleep(200);
  }
  await browser.run(['open', page]);
  const cdp = (await browser.run(['get', 'cdp-url'])).trim();
  const endpoint = new URL(cdp);
  const targets = (await (
    await fetch(`http://${endpoint.host}/json/list`)
  ).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const target = targets.find((item) => item.type === 'page');
  if (!target) throw new Error('no CDP page');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener(
      'open',
      () => {
        resolve();
      },
      { once: true }
    );
    socket.addEventListener(
      'error',
      () => {
        reject(new Error('CDP connection failed'));
      },
      { once: true }
    );
  });
  /** Sends a command and waits for its CDP acknowledgement. */
  const command = (id: number, method: string, params: object) =>
    new Promise<void>((resolve, reject) => {
      /** Matches a response to the outstanding command. */
      const receive = (event: MessageEvent) => {
        const message = JSON.parse(String(event.data)) as {
          error?: unknown;
          id?: number;
        };
        if (message.id !== id) return;
        socket.removeEventListener('message', receive);
        if (message.error) reject(new Error(JSON.stringify(message.error)));
        else resolve();
      };
      socket.addEventListener('message', receive);
      setTimeout(() => {
        socket.removeEventListener('message', receive);
        reject(new Error(`CDP ${method} timed out`));
      }, 15_000);
      socket.send(JSON.stringify({ id, method, params }));
    });
  await command(10, 'Page.enable', {});
  await command(11, 'Page.addScriptToEvaluateOnNewDocument', {
    source: TEXTURE_UPLOAD_PROBE
  });
  await command(1, 'Emulation.setDeviceMetricsOverride', {
    deviceScaleFactor: 2.75,
    height: 360,
    mobile: true,
    width: 800
  });
  await command(2, 'Emulation.setCPUThrottlingRate', { rate: 4 });
  await browser.run(['open', page]);
  await browser.run(['wait', '--fn', 'window.botzin?.match !== undefined']);
  // The real clock drives the simulation (the pump must do work under the throttle). The shot is fired by the
  // trigger on release (Space down then up) once the turn is active; the collection loop below times it so the
  // projectile is airborne inside the window (a projectile lives about one second, a turn about twenty).
  let setup:
    | undefined
    | {
        backend: string;
        dpr: number;
        entities: string[];
        height: number;
        phase: string;
        width: number;
      };
  for (let i = 0; i < 600; i += 1) {
    setup = await browser.evaluate<NonNullable<typeof setup>>(`(() => {
      const m = window.botzin.match;
      return { phase: m.snapshot().hud.phase, entities: m.snapshot().entities.map(e => e.kind), backend: window.botzin.backend, dpr: devicePixelRatio, width: innerWidth, height: innerHeight };
    })()`);
    if (setup?.phase === 'active') break;
    await Bun.sleep(100);
  }
  if (
    setup?.backend !== 'webgpu' ||
    setup.dpr !== 2.75 ||
    setup.width !== 800 ||
    setup.height !== 360 ||
    setup.phase !== 'active' ||
    setup.entities.filter((kind) => kind === 'bot').length !== 2
  )
    throw new Error(`unexpected scene: ${JSON.stringify(setup)}`);
  const adapter = await browser.evaluate<{
    architecture: string;
    fallback: boolean;
    vendor: string;
  }>(
    'navigator.gpu.requestAdapter().then(a => a && ({ vendor: a.info.vendor, architecture: a.info.architecture, fallback: a.info.isFallbackAdapter }))'
  );
  // Rule: frames run until 600 frames have an attributed GPU sample (no overlapped resolve); the window is the
  // frame range of those 600 samples. CPU work is gated over every frame in that window, attributed or not.
  clocks = collectClocks();
  await browser.evaluate(`(() => {
    window.perfResult = null;
    const m = window.botzin.match;
    let frames = 0; let last; let lastNow; let warm = 60; let firstFrame; let total = 0;
    const records = [];
    performance.clearMeasures();
    function frame(t) {
      const now = performance.now();
      const current = m.performanceFrame();
      frames += 1;
      // Hold the trigger for about ten ticks, ending as the warm-up does; the shot flies inside the window.
      if (frames === 40) globalThis.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' }));
      if (frames === 61) globalThis.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space' }));
      if (last !== undefined && warm-- <= 0) {
        firstFrame ??= current;
        const spans = performance.getEntriesByType('measure').filter(e => (e.name === 'botzin:sim' || e.name === 'botzin:render') && e.startTime >= lastNow && e.startTime < now);
        const snap = m.snapshot();
        records.push({ start: performance.timeOrigin + lastNow, end: performance.timeOrigin + now, id: current, raf: t - last, cpu: spans.reduce((sum, e) => sum + e.duration, 0), renders: spans.filter(e => e.name === 'botzin:render').length, projectile: snap.entities.some(e => e.kind === 'projectile'), tick: snap.tick });
        total += 1;
      }
      performance.clearMeasures('botzin:sim'); performance.clearMeasures('botzin:render');
      last = t; lastNow = now;
      if (firstFrame === undefined || (m.performanceGpuCount(firstFrame) < 600 && total < 660)) requestAnimationFrame(frame);
      else setTimeout(() => {
        const metrics = m.performance();
        const samples = metrics.timestamps.filter(x => x.frame >= firstFrame).sort((a, b) => a.frame - b.frame).slice(0, 600);
        const lastFrame = samples.length === 600 ? samples[samples.length - 1].frame : records[records.length - 1].id;
        const win = records.filter(r => r.id >= firstFrame && r.id <= lastFrame);
        const percentile = (a, fraction) => [...a].sort((x,y) => x-y)[Math.ceil(a.length * fraction) - 1] ?? null;
        const gpu = samples.map(x => x.value);
        const airborneIds = new Set(win.filter(r => r.projectile).map(r => r.id));
        const airborneGpu = samples.filter(x => airborneIds.has(x.frame)).map(x => x.value);
        const ticks = win.map(r => r.tick);
        const byId = new Map(win.map((r, i) => [r.id, { i, projectile: r.projectile, raf: r.raf, cpu: r.cpu }]));
        const gpuTop = [...samples].sort((a, b) => b.value - a.value).slice(0, 12).map(x => ({ v: x.value, ...(byId.get(x.frame) ?? byId.get(x.frame + 1) ?? {}) }));
        globalThis.perfResult = { windowStart: win[0].start, windowEnd: win[win.length - 1].end, airborneCpu95: percentile(win.filter(r => r.projectile).map(r => r.cpu), 0.95), airborneGpu95: percentile(airborneGpu, 0.95), airborneGpuCount: airborneGpu.length, gpuTop, ...metrics, timestamps: undefined, windowFrames: win.length, renderSpans: win.reduce((s, r) => s + r.renders, 0), airborneFrames: win.filter(r => r.projectile).length, tickSpan: ticks.length > 0 ? Math.max(...ticks) - Math.min(...ticks) : 0, simulationActive: win.some(r => r.projectile) && Math.max(...ticks) - Math.min(...ticks) >= 300, gpuCount: gpu.length, cpu50: percentile(win.map(r => r.cpu), 0.5), cpu95: percentile(win.map(r => r.cpu), 0.95), gpu50: percentile(gpu, 0.5), gpu95: percentile(gpu, 0.95), raf50: percentile(win.map(r => r.raf), 0.5), raf95: percentile(win.map(r => r.raf), 0.95) };
      }, 1000);
    }
    requestAnimationFrame(frame);
  })()`);
  let result:
    | undefined
    | {
        airborneCpu95: null | number;
        airborneFrames: number;
        airborneGpu95: null | number;
        airborneGpuCount: number;
        calls: number;
        cpu50: number;
        cpu95: number;
        gpu50: null | number;
        gpu95: null | number;
        gpuCount: number;
        gpuSource: string;
        gpuTop: object[];
        nonNode: string[];
        overlaps: number;
        raf50: number;
        raf95: number;
        renderSpans: number;
        simulationActive: boolean;
        statics: number;
        textureBytes: number;
        tickSpan: number;
        triangles: number;
        windowEnd: number;
        windowFrames: number;
        windowStart: number;
      };
  for (let i = 0; i < 600; i += 1) {
    await Bun.sleep(1000);
    if (!(await browser.evaluate<boolean>("'perfResult' in window")))
      throw new Error('page reloaded during collection');
    result = await browser.evaluate<typeof result>('window.perfResult');
    if (result) break;
  }
  socket.close();
  if (!result) throw new Error('600 frames did not complete');
  const uploads = await browser.evaluate<TextureUpload[]>(
    'window.__botzinTextureUploads()'
  );
  if (!uploads || uploads.length === 0)
    throw new Error('texture upload probe has no uploaded textures');
  const textureUploads = textureUploadBytes(uploads);
  result.textureBytes = textureUploads.bytes;
  const clockResult = await clocks.finish(result.windowStart, result.windowEnd);
  const checks: [string, boolean][] = [
    [
      'reference clocks: ' + clockResult.errors.join(', '),
      clockResult.errors.length === 0
    ],
    ['window <= 660 frames', result.windowFrames <= 660],
    ['tick advance >= 300', result.tickSpan >= 300],
    ['airborne frames >= 20', result.airborneFrames >= 20],
    [
      'airborne CPU p95 <= 8 ms',
      result.airborneCpu95 !== null && result.airborneCpu95 <= 8
    ],
    ['airborne attributed GPU samples >= 15', result.airborneGpuCount >= 15],
    [
      'airborne GPU p95 <= 0.45 ms',
      result.airborneGpu95 !== null && result.airborneGpu95 <= 0.45
    ],
    ['CPU p95 <= 8 ms', result.cpu95 <= 8],
    ['GPU p95 <= 0.45 ms', result.gpu95 !== null && result.gpu95 <= 0.45],
    ['600 attributed GPU samples', result.gpuCount === 600],
    ['every window frame rendered', result.renderSpans >= result.windowFrames],
    [
      'simulation active with a projectile airborne in the window',
      result.simulationActive
    ],
    ['hardware adapter', adapter?.fallback === false],
    ['draws <= 100', result.calls <= 100],
    ['triangles <= 350000', result.triangles <= 350_000],
    ['textures <= 64 MiB', result.textureBytes <= 64 * 1024 * 1024],
    ['0 non-node materials', result.nonNode.length === 0],
    ['34 statics', result.statics === 34],
    ['--native', native]
  ];
  const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
  const pass = failed.length === 0;
  console.log(pass ? 'PASS' : 'FAIL');
  console.log(
    'Budgets: CPU p95 <= 8 ms (all and airborne); GPU p95 <= 0.45 ms (all and airborne); draws <= 100; triangles <= 350000; textures <= 64 MiB; non-node = 0'
  );
  console.log(
    'Validity: window <= 660 frames; tick advance >= 300; airborne >= 20 frames and >= 15 attributed GPU samples; graphics 1500-1725 MHz; memory >= 90% max; clock gaps <= 300 ms; receipt difference <= 1000 ms'
  );
  if (!pass) console.log(`Failed: ${failed.join('; ')}`);
  console.log(
    JSON.stringify({
      adapter,
      clocks: clockResult,
      result,
      setup,
      textureUploads
    })
  );
  if (!pass) process.exitCode = 1;
} catch (error: unknown) {
  console.log('FAIL');
  console.error(error);
  process.exitCode = 1;
} finally {
  clocks?.stop();
  await browser.run(['close']);
  server.kill();
}
