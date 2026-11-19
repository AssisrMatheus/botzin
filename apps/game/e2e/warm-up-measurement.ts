// spec: docs/specs/game/engine/shader-warm-up.md#rules
// spec: docs/specs/game/engine/audio.md#decoding
// T-371: isolated development measurements on one headed, muted agent-browser session.
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PROFILES } from '../src/scenes/match/data/audio-table.ts';
import { createBrowser } from './browser.ts';
import { devCache } from './dev-cache.ts';
import { enterHarness, trackProcess } from './harness-lifecycle.ts';
import { gamePageUrl } from './page-url.ts';

/**
 * Reads Chrome's own log (CDP `Log.entryAdded`), which carries browser interventions such as the autoplay warning and
 * which the page-console capture of `agent-browser console` does not.
 */
const readChromeLog = async (cdpUrl: string) => {
  const entries: string[] = [];
  const endpoint = new URL(cdpUrl);
  const targets = (await (
    await fetch('http://' + endpoint.host + '/json/list')
  ).json()) as {
    type: string;
    url: string;
    webSocketDebuggerUrl: string;
  }[];
  const page = targets.find(
    (target) => target.type === 'page' && target.url.startsWith('http://127.')
  );
  if (page === undefined) throw new Error('no page target');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    /** The socket opened. */
    socket.onopen = () => {
      resolve();
    };
    /** The socket failed. */
    socket.onerror = () => {
      reject(new Error('cdp connection failed'));
    };
  });
  let next = 0;
  const waiting = new Map<number, () => void>();
  /** Collects Chrome log entries and answers. */
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data)) as {
      id?: number;
      method?: string;
      params?: { entry?: { text?: string } };
    };
    if (message.id !== undefined) waiting.get(message.id)?.();
    if (message.method === 'Log.entryAdded')
      entries.push(String(message.params?.entry?.text));
  };
  /** Sends one CDP command. */
  const send = (method: string) =>
    new Promise<void>((resolve) => {
      next += 1;
      waiting.set(next, resolve);
      socket.send(JSON.stringify({ id: next, method, params: {} }));
    });
  await send('Log.enable');

  return {
    /** Closes the CDP socket. */
    close: () => {
      socket.close();
    },
    entries
  };
};

/** Chrome's autoplay intervention text. */
const AUTOPLAY = /AudioContext was not allowed to start|autoplay/i;
await enterHarness('t371-measurement', 300);
const mode = process.argv[2];
if (!['audio', 'bundle', 'off', 'on', 'pipelines'].includes(mode ?? ''))
  throw new Error('expected audio, bundle, on, off or pipelines');
if (mode === 'bundle') {
  // WHY: the scan must read the tree it is run on, never a stale `dist/`.
  const build = Bun.spawn(['bun', 'run', 'build'], {
    stderr: 'inherit',
    stdout: 'ignore'
  });
  if ((await build.exited) !== 0) throw new Error('production build failed');
  const files = new Bun.Glob('**/*.js').scan({
    cwd: 'dist',
    onlyFiles: true
  });
  let count = 0;
  for await (const file of files) {
    count += 1;
    const source = await Bun.file(`dist/${file}`).text();
    if (/warm-up ms|first 60 frame cpuMs|skipWarmUp|skipwarmup/.test(source))
      throw new Error(`development measurement shipped in ${file}`);
  }
  if (count === 0) throw new Error('no production bundle');
  console.log('PASS t371 production bundle excludes measurement');
  process.exit(0);
}
const reservation = Bun.serve({
  /** Reserve a port without serving content. */
  fetch: () => new Response(),
  port: 0
});
const port = reservation.port;
if (port === undefined) throw new Error('no port');
await reservation.stop(true);
const cache = devCache(port);
const server = trackProcess(
  Bun.spawn(
    [
      'bun',
      'run',
      'dev',
      '--host',
      '127.0.0.1',
      '--ignore-lock',
      '--port',
      String(port),
      '--config',
      'e2e/astro.e2e.config.mjs'
    ],
    {
      env: { ...process.env, ...cache.env, ASTRO_TELEMETRY_DISABLED: '1' },
      stderr: 'ignore',
      stdout: 'ignore'
    }
  )
);
const url = gamePageUrl(port);
// WHY: rule 1 asks whether a pipeline is still compiled after `activate`. An init script counts every WebGPU pipeline
// creation and stamps the count at the warm-up log line and around the first rAF callbacks after it.
const PIPELINE_COUNTER = `
Error.stackTraceLimit = 60;
window.__pipes = { total: 0, atWarmUpEnd: null, frames: [], late: [] };
for (const name of ['createRenderPipeline', 'createRenderPipelineAsync', 'createComputePipeline', 'createComputePipelineAsync']) {
  const original = GPUDevice.prototype[name];
  GPUDevice.prototype[name] = function (...args) { window.__pipes.total += 1; if (args[0] && String(args[0].label).startsWith('renderPipeline_RenderPipeline')) (window.__pipes.quads = window.__pipes.quads || []).push({ at: window.__pipes.atWarmUpEnd === null ? 'warm' : 'late', label: args[0].label, targets: JSON.stringify(args[0].fragment && args[0].fragment.targets), ms: JSON.stringify(args[0].multisample), ds: JSON.stringify(args[0].depthStencil), prim: JSON.stringify(args[0].primitive), frag: args[0].fragment && args[0].fragment.module && args[0].fragment.module.label }); if (window.__pipes.atWarmUpEnd !== null) window.__pipes.late.push({ name, label: args[0] && args[0].label, stack: new Error().stack.split('\\n').slice(8, 30).join(' | ') }); return original.apply(this, args); };
}
const info = console.info;
console.info = function (...args) {
  if (args[0] === 'warm-up ms') window.__pipes.atWarmUpEnd = window.__pipes.total;
  return info.apply(this, args);
};
const raf = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = (callback) => raf((time) => {
  const pipes = window.__pipes;
  if (pipes.atWarmUpEnd === null || pipes.frames.length >= 8) return callback(time);
  const before = pipes.total;
  const result = callback(time);
  pipes.frames.push([before, pipes.total]);
  return result;
});
`;
if (mode === 'pipelines') {
  const script = join(tmpdir(), 't371-pipelines-init.js');
  await Bun.write(script, PIPELINE_COUNTER);
  process.env.AGENT_BROWSER_INIT_SCRIPTS = script;
}
const browser = createBrowser();
try {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {
      /* server starting */
    }
    if (Date.now() > deadline) throw new Error('server timeout');
    await Bun.sleep(150);
  }
  await browser.run([
    'open',
    `${url}?match&debug&warmupmetrics${mode === 'off' ? '&skipwarmup' : ''}`
  ]);
  if (mode !== 'audio') {
    let output = '';
    while (Date.now() < deadline + 120000) {
      output = await browser.run(['console', '--json']);
      if (output.includes('first 60 frame cpuMs')) break;
      await Bun.sleep(500);
    }
    if (!output.includes('first 60 frame cpuMs'))
      throw new Error(`no frame metrics: ${output}`);
    const messages = (
      JSON.parse(output) as {
        data: { messages: { args: { value?: unknown }[]; text: string }[] };
      }
    ).data.messages;
    const warm = messages.find((entry) => entry.text.startsWith('warm-up ms'));
    const frames = messages.find((entry) =>
      entry.text.startsWith('first 60 frame cpuMs')
    );
    const samples = JSON.parse(String(frames?.args[1]?.value)) as number[];
    if (
      samples.length !== 60 ||
      samples.some((sample) => !Number.isFinite(sample)) ||
      warm?.args[3]?.value !== (mode === 'off')
    )
      throw new Error('invalid warm-up or frame report');
    console.log(
      `PASS t371 measurement ${String(mode)} warm_ms=${String(warm.args[1]?.value)} max_cpu_ms=${String(Math.max(...samples))}`
    );
    console.log('console', output);
    if (mode === 'pipelines')
      console.log(
        'pipelines',
        JSON.stringify(await browser.evaluate('window.__pipes'))
      );
  } else {
    const files = [
      ...new Set(Object.values(PROFILES).map((profile) => profile.file))
    ];
    const chrome = await readChromeLog(
      (await browser.run(['get', 'cdp-url'])).trim()
    );
    const decoded = await browser.evaluate(`(async () => {
      const files = ${JSON.stringify(files)};
      const offline = new OfflineAudioContext(2, 1, 44100);
      const buffers = [];
      for (const file of files) {
        const response = await fetch('/__dev/sound/' + file);
        if (!response.ok) throw new Error(file + ': HTTP ' + response.status);
        buffers.push(await offline.decodeAudioData(await response.arrayBuffer()));
      }
      window.__t371 = { buffers, files, state: 'decoded', beforeGesture: navigator.userActivation.hasBeenActive };
      window.addEventListener('keydown', () => {
        const ctx = new AudioContext();
        const analyser = ctx.createAnalyser();
        analyser.connect(ctx.destination);
        let ended = 0;
        for (const buffer of buffers) {
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          source.connect(analyser);
          source.onended = () => { ended++; source.disconnect(); };
          source.start(0, 0, Math.min(buffer.duration, 0.25));
        }
        let peak = 0;
        const data = new Float32Array(analyser.fftSize);
        const sample = () => {
          analyser.getFloatTimeDomainData(data);
          for (const value of data) peak = Math.max(peak, Math.abs(value));
          if (ended < buffers.length) requestAnimationFrame(sample);
          else { window.__t371.result = { ended, peak, state: ctx.state }; analyser.disconnect(); void ctx.close(); }
        };
        requestAnimationFrame(sample);
      }, { once: true });
      return { count: buffers.length, beforeGesture: navigator.userActivation.hasBeenActive };
    })()`);
    const before = await browser.run(['console', '--json']);
    // The decode finished before any gesture: Chrome's log must hold no autoplay warning for it.
    const warnedByDecode = chrome.entries.filter((text) => AUTOPLAY.test(text));
    // Positive control, same page and run: a realtime context before the gesture must put the warning in the same log.
    await browser.evaluate(`(() => {
      const control = new AudioContext();
      const source = control.createBufferSource();
      source.buffer = control.createBuffer(1, 1, 44100);
      source.connect(control.destination);
      source.start();
      window.__t371control = control;
      return control.state;
    })()`);
    for (
      let i = 0;
      i < 20 && !chrome.entries.some((t) => AUTOPLAY.test(t));
      i += 1
    )
      await Bun.sleep(100);
    const controlSeen = chrome.entries.some((text) => AUTOPLAY.test(text));
    await browser.run(['press', 'Space']);
    let result: unknown;
    while (Date.now() < deadline + 120000) {
      result = await browser.evaluate('window.__t371.result');
      if (result !== undefined && result !== null) break;
      await Bun.sleep(200);
    }
    const after = await browser.run(['console', '--json']);
    chrome.close();
    console.log('chrome log', JSON.stringify(chrome.entries));
    console.log(
      `autoplay warnings from offline decode: ${String(warnedByDecode.length)}; positive control seen: ${String(controlSeen)}`
    );
    console.log('audio decoded', JSON.stringify(decoded));
    console.log('audio result', JSON.stringify(result));
    console.log('console before', before);
    console.log('console after', after);
    const r = result as
      undefined | { ended?: number; peak?: number; state?: string };
    const d = decoded as
      undefined | { beforeGesture?: boolean; count?: number };
    const ok =
      d?.beforeGesture === false &&
      r?.ended === d.count &&
      (r?.peak ?? 0) > 0 &&
      r?.state === 'running' &&
      controlSeen &&
      warnedByDecode.length === 0;
    console.log(`${ok ? 'PASS' : 'FAIL'} t371 offline audio`);
    if (!ok) process.exitCode = 1;
  }
} finally {
  await browser.run(['close']).catch(() => undefined);
  server.kill();
  cache.remove();
}
