/** Run the T-026 browser observation with a deadline. */
import { fileURLToPath } from 'node:url';

import { createBrowser } from './browser.ts';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));

/** Serve the loader and the shell, then observe its result in Chromium. */
const main = async () => {
  const built = await Bun.build({
    entrypoints: [fileURLToPath(new URL('page.ts', import.meta.url))],
    target: 'browser'
  });
  const bundle = built.outputs[0];
  if (!built.success || bundle === undefined)
    throw new Error('browser shell did not compile');
  const server = Bun.serve({
    /** Serve only the shell and its two generated artifacts. */
    fetch: (request) => {
      const path = new URL(request.url).pathname;
      if (path === '/page.js')
        return new Response(bundle, {
          headers: { 'content-type': 'text/javascript' }
        });
      if (path === '/spike.mjs')
        return new Response(Bun.file(`${dist}/spike.mjs`), {
          headers: { 'content-type': 'text/javascript' }
        });
      if (path === '/spike.wasm')
        return new Response(Bun.file(`${dist}/spike.wasm`), {
          headers: { 'content-type': 'application/wasm' }
        });
      return new Response('<script type="module" src="/page.js"></script>', {
        headers: { 'content-type': 'text/html' }
      });
    },
    hostname: '127.0.0.1',
    port: 0
  });
  const executablePath = process.env.BOTZIN_CHROMIUM;
  const browser = createBrowser(
    executablePath === undefined ? [] : ['--executable-path', executablePath]
  );
  try {
    await browser.run(['open', `http://127.0.0.1:${String(server.port)}/`]);
    await browser.run([
      'wait',
      '--fn',
      "window.spike !== undefined && window.spike.state !== 'running'",
      '--timeout',
      '15000'
    ]);
    const state = await browser.evaluate<Window['spike']>('window.spike');
    const pass =
      state?.state === 'aborted' &&
      state.cppAbi === 0 &&
      state.rustAbi === 0 &&
      state.jsI64 === '369d0369d0369cd5' &&
      state.jsF64 === 15.25 &&
      state.cppToRust === 41 &&
      state.rustToCpp === 41 &&
      state.message?.includes('T-026 deliberate Rust panic') === true;
    return {
      detail: `Chromium ${String(await browser.evaluate<string>('navigator.userAgent'))}: ${JSON.stringify(state)}`,
      pass
    };
  } finally {
    await browser.run(['close']);
    await server.stop();
  }
};

try {
  const result = await main();
  console.log(
    `${result.pass ? 'PASS' : 'FAIL'} T-026: one-module C++/Rust calls and panic abort in headless Chromium`
  );
  console.log(result.detail);
  if (!result.pass) process.exitCode = 1;
} catch (error: unknown) {
  console.log('FAIL T-026: browser observation failed');
  console.log(String(error));
  process.exitCode = 1;
}
