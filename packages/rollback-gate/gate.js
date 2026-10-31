/** T-030: run the same Rust WebAssembly module in Chrome and wasmtime. */
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const worldMode = process.argv.includes('--world');
const out = join(root, 'work', worldMode ? 't-075-gate' : 't-030-gate');
const bundle = join(out, 'world.json');
const cargo = join(
  process.env.CARGO_HOME ?? join(homedir(), '.cargo'),
  'bin',
  process.platform === 'win32' ? 'cargo.exe' : 'cargo'
);
const session = `t030-${randomUUID()}`;
const browserBin = join(
  root,
  'packages',
  'rollback-gate',
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'agent-browser.cmd' : 'agent-browser'
);

/**
 * Drive a dedicated Chrome session.
 * @param {string[]} args - Browser CLI arguments.
 * @returns {Promise<string>} Browser output.
 */
async function browser(args) {
  return run(browserBin, ['--session', session, ...args]);
}
/** Build, measure, and compare the exact module. */
async function main() {
  await mkdir(out, { recursive: true });
  if (worldMode) {
    const recording = await run(cargo, [
      'run',
      '--quiet',
      '--release',
      '-p',
      'botzin-rollback-gate',
      '--bin',
      'record',
      '--',
      '--world',
      join(root, 'work', 'assets'),
      bundle
    ]);
    process.stdout.write(recording);
  }
  await run(cargo, [
    'build',
    '--release',
    '--target',
    'wasm32-unknown-unknown',
    '-p',
    'botzin-rollback-gate',
    '--lib'
  ]);
  const wasm = join(
    root,
    'target',
    'wasm32-unknown-unknown',
    'release',
    'botzin_rollback_gate.wasm'
  );
  let trace;
  const server = Bun.serve({
    /**
     * Serve the module and receive the completed trace.
     * @param {object} request - Incoming local request.
     * @returns {Promise<Response>} Local response.
     */
    fetch: async (request) => {
      const path = new URL(request.url).pathname;
      if (path === '/trace' && request.method === 'POST') {
        trace = await request.text();
        return new Response('ok');
      }
      const headers = {
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'Cross-Origin-Opener-Policy': 'same-origin'
      };
      if (path === '/world.json' && worldMode)
        return new Response(Bun.file(bundle), { headers });
      if (path === '/gate.wasm')
        return new Response(Bun.file(wasm), {
          headers: { ...headers, 'Content-Type': 'application/wasm' }
        });
      return new Response('<!doctype html><title>T-030 gate</title>', {
        headers: { ...headers, 'Content-Type': 'text/html' }
      });
    },
    hostname: '127.0.0.1',
    port: 0
  });
  try {
    await browser(['open', `http://127.0.0.1:${server.port}/`]);
    const expression = `(async () => {
      const bytes = await (await fetch('/gate.wasm')).arrayBuffer();
      const module = await WebAssembly.compile(bytes);
      const imports = WebAssembly.Module.imports(module);
      if (imports.length) throw new Error('unexpected imports ' + JSON.stringify(imports));
      const e = (await WebAssembly.instantiate(module)).exports;
      const check = (name) => { if (e[name]() !== 0) throw new Error(name + ' failed'); };
      const hex = () => BigInt.asUintN(64, e.botzin_gate_hash()).toString(16).padStart(16, '0');
      if (${worldMode}) {
        const data = new Uint8Array(await (await fetch('/world.json')).arrayBuffer());
        const ptr = e.botzin_gate_alloc(data.length);
        new Uint8Array(e.memory.buffer, ptr, data.length).set(data);
        if (e.botzin_gate_init_world(ptr, data.length) !== 0) throw new Error('world init failed');
        e.botzin_gate_dealloc(ptr, data.length);
      } else check('botzin_gate_init');
      check('botzin_gate_sync');
      const saves = [], rolls = [], hashes = []; let peakBytes = 0;
      for (let tick = 1; tick <= 10000; tick++) {
        check('botzin_gate_advance');
        let start = performance.now();
        check('botzin_gate_save');
        saves.push(performance.now() - start);
        const expected = hex(); hashes.push(expected); peakBytes = Math.max(peakBytes, e.botzin_gate_snapshot_bytes());
        if (tick >= 8) {
          start = performance.now();
          check('botzin_gate_rollback');
          rolls.push(performance.now() - start);
          if (hex() !== expected) throw new Error('rollback divergence at tick ' + tick);
        }
      }
      await fetch('/trace', { method: 'POST', body: JSON.stringify(hashes) });
      saves.sort((a,b) => a-b); rolls.sort((a,b) => a-b);
      const p = (a, n) => a[Math.floor(a.length*n/100)];
      return { browser: navigator.userAgent, isolated: crossOriginIsolated, saves: saves.length, rolls: rolls.length,
        peakBytes, save50: p(saves,50), save95: p(saves,95), roll50: p(rolls,50), roll95: p(rolls,95) };
    })()`;
    const response = JSON.parse(await browser(['eval', '--json', expression]));
    if (
      !response.success ||
      !response.data?.result ||
      typeof trace !== 'string'
    )
      throw new Error(`invalid browser response: ${JSON.stringify(response)}`);
    const result = response.data.result;
    if (!result.isolated || result.rolls !== 9993)
      throw new Error('incomplete timing or non-isolated timer');
    const browserPass = result.save95 <= 1 && result.roll95 <= 16;
    console.log(
      `Chrome: ${result.browser}; cross-origin isolated: ${result.isolated}`
    );
    console.log('PASS sync Chrome: 10000 ticks, state fields and events equal');
    console.log(
      `snapshot peak cloned state=${result.peakBytes} requested bytes; x9=${result.peakBytes * 9} bytes; estimated 9-slot ring plus live state x10=${result.peakBytes * 10}, excludes allocator metadata and retained capacity`
    );
    console.log(
      `${browserPass ? 'PASS' : 'FAIL'} Chrome timing: save p50=${result.save50.toFixed(6)} p95=${result.save95.toFixed(6)} ms; rollback p50=${result.roll50.toFixed(6)} p95=${result.roll95.toFixed(6)} ms; samples=${result.rolls}`
    );
    const tracePath = join(out, 'chrome.json');
    await writeFile(tracePath, trace);
    const compare = await run(cargo, [
      'run',
      '--quiet',
      '--release',
      '-p',
      'botzin-rollback-gate',
      '--bin',
      'compare',
      '--',
      wasm,
      tracePath,
      ...(worldMode ? [bundle] : [])
    ]);
    process.stdout.write(compare);
    if (!browserPass || compare.includes('FAIL'))
      throw new Error('timing threshold exceeded');
    console.log(
      `PASS ${worldMode ? 'T-075 world_1' : 'T-030'}: recorded automated match, Chrome timings, replay and sync`
    );
  } finally {
    await browser(['close']);
    await server.stop();
  }
}

/**
 * Run one subprocess and collect its output.
 * @param {string} command - Executable path.
 * @param {string[]} args - Process arguments.
 * @returns {Promise<string>} Standard output.
 */
async function run(command, args) {
  const child = Bun.spawn([command, ...args], {
    cwd: root,
    stderr: 'pipe',
    stdout: 'pipe'
  });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text()
  ]);
  if (code !== 0) throw new Error(`${command}: ${stdout} ${stderr}`);
  return stdout;
}
try {
  await main();
} catch (error) {
  console.log(`FAIL T-030: ${String(error)}`);
  process.exitCode = 1;
}
