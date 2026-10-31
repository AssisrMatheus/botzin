// T-050 oracle, browser part: headless Chromium loads the TypeScript shell, which instantiates the Rust writer built
// by `pnpm build` and decodes its snapshot bytes with the TypeScript reader. The runner compares what the page read
// with `fixtures/snapshot.mvp.json`, numbers as f32. Usage: bun run e2e/run.ts [--browser PATH]
import { fileURLToPath } from 'node:url';

import { equalAsF32 } from '../src/compare.ts';
import { createBrowser } from './browser.ts';

const WASM = fileURLToPath(
  new URL('../dist/botzin_snapshot.wasm', import.meta.url)
);
const PAGE = fileURLToPath(new URL('page.ts', import.meta.url));
const FIXTURES = fileURLToPath(
  new URL('../../game-schema/fixtures/', import.meta.url)
);
const TIMEOUT_MS = 30_000;
const POLL_MS = 100;

/** Reads `--name value` from argv. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index > 0 ? process.argv[index + 1] : undefined;
};

/** Runs the check and returns its one-line verdict plus detail. */
const main = async () => {
  const wasm = Bun.file(WASM);

  if (!(await wasm.exists())) {
    return {
      detail: 'run `pnpm --filter @botzin/snapshot build` first',
      line: 'FAIL snapshot e2e: dist/botzin_snapshot.wasm is missing'
    };
  }

  const built = await Bun.build({ entrypoints: [PAGE], target: 'browser' });

  if (!built.success || built.outputs[0] === undefined) {
    return {
      detail: built.logs.map((log) => log.message).join('\n'),
      line: 'FAIL snapshot e2e: page bundle failed'
    };
  }

  const js = await built.outputs[0].text();
  const content = Bun.file(`${FIXTURES}content.mvp.json`);
  const snapshot = Bun.file(`${FIXTURES}snapshot.mvp.json`);
  const expected: unknown = await snapshot.json();
  const routes = new Map([
    [
      '/botzin_snapshot.wasm',
      () =>
        new Response(wasm, { headers: { 'content-type': 'application/wasm' } })
    ],
    [
      '/content.json',
      () =>
        new Response(content, {
          headers: { 'content-type': 'application/json' }
        })
    ],
    [
      '/page.js',
      () => new Response(js, { headers: { 'content-type': 'text/javascript' } })
    ],
    [
      '/snapshot.json',
      () =>
        new Response(snapshot, {
          headers: { 'content-type': 'application/json' }
        })
    ]
  ]);
  const server = Bun.serve({
    /** Serves the page bundle, the module, the fixtures and an HTML shell. */
    fetch: (request) =>
      routes.get(new URL(request.url).pathname)?.() ??
      new Response(
        '<!doctype html><script type="module" src="/page.js"></script>',
        { headers: { 'content-type': 'text/html' } }
      ),
    hostname: '127.0.0.1',
    port: 0
  });
  const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;
  const browser = createBrowser(
    executablePath === undefined ? [] : ['--executable-path', executablePath]
  );

  try {
    await browser.run(['open', `http://127.0.0.1:${String(server.port)}/`]);
    const deadline = Date.now() + TIMEOUT_MS;
    let state = await browser.evaluate<Window['botzin']>('window.botzin');

    while (Date.now() < deadline && state?.state === 'running') {
      await Bun.sleep(POLL_MS);
      state = await browser.evaluate<Window['botzin']>('window.botzin');
    }

    const detail = `state: ${state?.state ?? 'none'}${state?.error === undefined ? '' : ` (${state.error})`}, ${String(state?.length)} bytes\nbrowser: ${String(await browser.evaluate<string>('navigator.userAgent'))}`;
    const pass =
      state?.state === 'done' &&
      equalAsF32(state.snapshot, expected) &&
      equalAsF32(state.skipped, expected);

    return {
      detail,
      line: pass
        ? `PASS snapshot e2e: headless Chromium wrote fixtures/snapshot.mvp.json with the Rust writer (${String(state?.length)} bytes, schema v3) and the TypeScript reader decoded an equal document (numbers as f32), with and without the tail`
        : 'FAIL snapshot e2e: the decoded document differs from fixtures/snapshot.mvp.json or the page failed'
    };
  } finally {
    await browser.run(['close']);
    await server.stop();
  }
};

const { detail, line } = await main();

console.log(line);
console.log(detail);
process.exit(line.startsWith('PASS') ? 0 : 1);
