// T-023 oracle, browser part: headless Chromium loads the TypeScript shell, which instantiates the Rust module
// built by `pnpm build` and calls its exports. Usage: bun run e2e/run.ts [--browser PATH]
import { fileURLToPath } from 'node:url';

import { createBrowser } from './browser.ts';

const WASM = fileURLToPath(
  new URL('../dist/botzin_hello_wasm.wasm', import.meta.url)
);
const PAGE = fileURLToPath(new URL('page.ts', import.meta.url));
const TIMEOUT_MS = 30_000;
const POLL_MS = 100;
const EXPECTED = { add: 42, greeting: 'Olá do Botzin, em Rust!' } as const;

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
      detail: 'run `pnpm --filter @botzin/hello-wasm build` first',
      line: 'FAIL hello-wasm e2e: dist/botzin_hello_wasm.wasm is missing'
    };
  }

  const built = await Bun.build({ entrypoints: [PAGE], target: 'browser' });

  if (!built.success || built.outputs[0] === undefined) {
    return {
      detail: built.logs.map((log) => log.message).join('\n'),
      line: 'FAIL hello-wasm e2e: page bundle failed'
    };
  }

  const js = await built.outputs[0].text();
  const routes = new Map([
    [
      '/botzin_hello_wasm.wasm',
      () =>
        new Response(wasm, { headers: { 'content-type': 'application/wasm' } })
    ],
    [
      '/page.js',
      () => new Response(js, { headers: { 'content-type': 'text/javascript' } })
    ]
  ]);
  const server = Bun.serve({
    /** Serves the page bundle, the module and an HTML shell. */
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

    const detail = `state: ${JSON.stringify(state)}\nbrowser: ${String(await browser.evaluate<string>('navigator.userAgent'))}`;
    const pass =
      state?.state === 'done' &&
      state.add === EXPECTED.add &&
      state.greeting === EXPECTED.greeting;

    return {
      detail,
      line: pass
        ? `PASS hello-wasm e2e: headless Chromium ran the TypeScript shell; Rust botzin_hello_add(40, 2) = 42, greeting read from linear memory = "${EXPECTED.greeting}"`
        : `FAIL hello-wasm e2e: expected add=42 and greeting="${EXPECTED.greeting}"`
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
