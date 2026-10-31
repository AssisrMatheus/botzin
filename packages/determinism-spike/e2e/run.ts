/** Drive Chrome with agent-browser and pass its trace to the Rust wasmtime oracle. */
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../../..');
const dist = resolve(import.meta.dirname, '../dist');
const inputs = resolve(import.meta.dirname, 'inputs.txt');
const session = `t029-${randomUUID()}`;

/** Run the browser CLI asynchronously so the local server can handle requests. */
const browser = async (args: string[]) => {
  const process = Bun.spawn(['agent-browser', '--session', session, ...args], {
    stderr: 'pipe',
    stdout: 'pipe'
  });
  const [code, stdout, stderr] = await Promise.all([
    process.exited,
    new Response(process.stdout).text(),
    new Response(process.stderr).text()
  ]);
  if (code !== 0)
    throw new Error(`agent-browser ${args[0] ?? ''}: ${stderr} ${stdout}`);
  return stdout;
};

/** Serve the same module and log used by the native oracle. */
const main = async () => {
  const server = Bun.serve({
    /** Serve only the experiment's static files. */
    fetch: (request) => {
      const path = new URL(request.url).pathname;
      if (path === '/spike.mjs')
        return new Response(Bun.file(join(dist, 'spike.mjs')), {
          headers: { 'content-type': 'text/javascript' }
        });
      if (path === '/spike.wasm')
        return new Response(Bun.file(join(dist, 'spike.wasm')), {
          headers: { 'content-type': 'application/wasm' }
        });
      if (path === '/inputs.txt') return new Response(Bun.file(inputs));
      return new Response('<!doctype html>', {
        headers: { 'content-type': 'text/html' }
      });
    },
    hostname: '127.0.0.1',
    port: 0
  });
  try {
    await browser(['open', `http://127.0.0.1:${String(server.port)}/`]);
    const expression = `(async () => {
      const inputs = (await (await fetch('/inputs.txt')).text()).trim().split('\\n').map(Number);
      const loader = await import('/spike.mjs');
      const instance = await loader.default({});
      const state = instance._botzin_determinism_new();
      try { return { version: navigator.userAgent, hashes: inputs.map(input => instance._botzin_determinism_step(state, input) >>> 0) }; }
      finally { instance._botzin_determinism_free(state); }
    })()`;
    const response = JSON.parse(
      await browser(['eval', '--json', expression])
    ) as {
      data?: { result?: { hashes?: unknown; version?: unknown } };
      success: boolean;
    };
    const result = response.data?.result;
    if (
      !response.success ||
      typeof result?.version !== 'string' ||
      !Array.isArray(result.hashes) ||
      result.hashes.length !== 10_000 ||
      result.hashes.some(
        (value: unknown) =>
          typeof value !== 'number' ||
          !Number.isInteger(value) ||
          value < 0 ||
          value > 0xffff_ffff
      )
    )
      throw new Error('invalid Chrome trace');
    console.log(`Chrome: ${result.version}`);
    const trace = join(dist, 'trace-chrome.txt');
    await writeFile(trace, `${result.hashes.join('\n')}\n`);
    const cargo = join(
      process.env.CARGO_HOME ?? join(homedir(), '.cargo'),
      'bin',
      process.platform === 'win32' ? 'cargo.exe' : 'cargo'
    );
    const child = Bun.spawn(
      [
        cargo,
        'run',
        '--quiet',
        '-p',
        'botzin-determinism-spike',
        '--bin',
        'compare',
        '--',
        join(dist, 'spike.wasm'),
        inputs,
        trace
      ],
      { cwd: root, stderr: 'inherit', stdout: 'inherit' }
    );
    if ((await child.exited) !== 0) process.exitCode = 1;
  } finally {
    await browser(['close']);
    await server.stop();
  }
};

try {
  await main();
} catch (error: unknown) {
  console.log(`FAIL T-029: ${String(error)}`);
  process.exitCode = 1;
}
