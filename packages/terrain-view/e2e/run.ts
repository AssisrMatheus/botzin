// T-014 oracle, browser part: Chrome (agent-browser `--webgpu`) loads world_1's terrain through the Rust
// module and renders it in three.js WebGPURenderer. PASS needs the WebGPU backend, heights and materials equal
// to `@botzin/asset-headers`, a non-empty frame and an empty console.
// Needs the extracted original assets (work/assets, spec: docs/architecture/reverse-engineering.md#safety) and `pnpm --filter @botzin/terrain build`.
// Usage: bun run e2e/run.ts [--browser PATH] [--shot PATH]
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { PageState } from './page.ts';

import { createBrowser } from './browser.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const WASM = `${ROOT}packages/terrain/dist/botzin_terrain.wasm`;
const MISSION = `${ROOT}work/assets/data/missions/world_1.ter`;
const TEXTURES = `${ROOT}work/assets/data/terrains`;
const PAGE = fileURLToPath(new URL('page.ts', import.meta.url));
const TIMEOUT_MS = 60_000;
const POLL_MS = 200;
const ATTEMPTS = 3;
/** The frame must have at least this many non-sky pixels and distinct colours to count as non-empty. */
const MIN_TERRAIN_PIXELS = 50_000;
const MIN_COLOURS = 50;

/** Reads `--name value` from argv. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index > 0 ? process.argv[index + 1] : undefined;
};

/** Reads the `| field | value |` table printed by `asset-headers file`. */
const headers = async () => {
  const child = Bun.spawn(
    ['bun', 'tooling/asset-headers/src/main.ts', 'file', MISSION],
    { cwd: ROOT, stdout: 'pipe' }
  );
  const text = await new Response(child.stdout).text();

  await child.exited;

  return new Map(
    [...text.matchAll(/^\| (\w+) \| (.*?) \|$/gm)].map((match) => [
      match[1] ?? '',
      match[2] ?? ''
    ])
  );
};

/** Serves the page bundle, the module, the file and the original texture PNGs. */
const startServer = async () => {
  const built = await Bun.build({ entrypoints: [PAGE], target: 'browser' });

  if (!built.success || built.outputs[0] === undefined) {
    throw new Error(built.logs.map((log) => log.message).join('\n'));
  }

  const js = await built.outputs[0].text();

  return Bun.serve({
    /** Routes the few URLs the page uses; anything else is an HTML shell or an empty favicon. */
    fetch: (request) => {
      const { pathname } = new URL(request.url);
      const texture = /^\/textures\/(\w+)\.png$/.exec(pathname)?.[1];
      const files: Record<string, string> = {
        '/botzin_terrain.wasm': WASM,
        '/world_1.ter': MISSION
      };
      const file =
        files[pathname] ??
        (texture === undefined ? undefined : `${TEXTURES}/${texture}.png`);

      if (file !== undefined) {
        return new Response(Bun.file(file));
      }

      if (pathname === '/page.js') {
        return new Response(js, {
          headers: { 'content-type': 'text/javascript' }
        });
      }

      return pathname === '/favicon.ico'
        ? new Response(null, { status: 204 })
        : new Response(
            '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden}</style><script type="module" src="/page.js"></script>',
            { headers: { 'content-type': 'text/html' } }
          );
    },
    hostname: '127.0.0.1',
    port: 0
  });
};

/** One attempt with a fresh browser session; WebGPU adapters are flaky in a reused Chrome. */
const attempt = async (
  url: string,
  executablePath: string | undefined,
  screenshot: string
) => {
  const browser = createBrowser(
    executablePath === undefined ? [] : ['--executable-path', executablePath]
  );

  try {
    await browser.run(['set', 'viewport', '1280', '720']);
    await browser.run(['open', url]);

    const deadline = Date.now() + TIMEOUT_MS;
    let state = await browser.evaluate<PageState>('window.botzin');

    while (Date.now() < deadline && state?.state !== 'done') {
      if (state?.state === 'error') {
        break;
      }

      await Bun.sleep(POLL_MS);
      state = await browser.evaluate<PageState>('window.botzin');
    }

    const gpu = await browser.evaluate<boolean>("'gpu' in navigator");
    const consoleLog = (await browser.run(['console'])).trim();
    const pageErrors = (await browser.run(['errors'])).trim();

    await browser.run(['screenshot', screenshot]);

    return { consoleLog, gpu, pageErrors, state };
  } finally {
    await browser.run(['close']).catch(() => undefined);
  }
};

/** Runs the check and returns its one-line verdict plus detail. */
const main = async () => {
  if (!existsSync(WASM)) {
    return {
      detail: 'run `pnpm --filter @botzin/terrain build` first',
      line: 'FAIL terrain-view e2e: packages/terrain/dist/botzin_terrain.wasm is missing'
    };
  }

  if (!existsSync(MISSION)) {
    return {
      detail:
        'extract the original game files to work/assets (they are not redistributable)',
      line: 'FAIL terrain-view e2e: work/assets/data/missions/world_1.ter is missing'
    };
  }

  const expected = await headers();
  const server = await startServer();
  const screenshot = arg('shot') ?? `${ROOT}work/t-014/world_1-webgpu.png`;
  const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;
  const url = `http://127.0.0.1:${String(server.port)}/`;

  try {
    let last: Awaited<ReturnType<typeof attempt>> | undefined;
    let failure = '';

    for (let tries = 1; tries <= ATTEMPTS; tries += 1) {
      try {
        last = await attempt(url, executablePath, screenshot);

        if (last.state?.state === 'done') {
          break;
        }

        failure = last.state?.error ?? 'page did not finish';
      } catch (error) {
        failure = error instanceof Error ? error.message : String(error);
      }
    }

    const state = last?.state;
    const problems: string[] = [];

    if (state?.state !== 'done') {
      problems.push(
        `page failed after ${String(ATTEMPTS)} attempts: ${failure}`
      );
    } else {
      if (state.backend !== 'WebGPUBackend') {
        problems.push(`backend ${String(state.backend)}, not WebGPUBackend`);
      }

      if (
        `${String(state.heightMin)}..${String(state.heightMax)}` !==
        expected.get('heightRange')
      ) {
        problems.push(
          `heightRange ${String(state.heightMin)}..${String(state.heightMax)}, asset-headers ${String(expected.get('heightRange'))}`
        );
      }

      if (state.materials?.join(',') !== expected.get('materials')) {
        problems.push(
          `materials ${String(state.materials?.join(','))}, asset-headers ${String(expected.get('materials'))}`
        );
      }

      if (
        (state.frame?.terrainPixels ?? 0) < MIN_TERRAIN_PIXELS ||
        (state.frame?.distinctColours ?? 0) < MIN_COLOURS
      ) {
        problems.push(`frame is empty: ${JSON.stringify(state.frame)}`);
      }
    }

    if (last !== undefined && last.consoleLog !== '') {
      problems.push(`console not empty: ${last.consoleLog}`);
    }

    if (last !== undefined && last.pageErrors !== '') {
      problems.push(`page errors: ${last.pageErrors}`);
    }

    return {
      detail: [
        `state: ${JSON.stringify(state)}`,
        `console: ${JSON.stringify(last?.consoleLog)}`,
        `errors: ${JSON.stringify(last?.pageErrors)}`,
        `navigator.gpu: ${String(last?.gpu)}`,
        `screenshot: ${screenshot}`
      ].join('\n'),
      line:
        problems.length === 0
          ? `PASS terrain-view e2e: world_1 terrain rendered by WebGPUBackend from WebAssembly heights ${String(state?.heightMin)}..${String(state?.heightMax)}, ${String(state?.frame?.terrainPixels)} terrain pixels, console empty`
          : `FAIL terrain-view e2e: ${problems.join('; ')}`
    };
  } finally {
    await server.stop();
  }
};

const { detail, line } = await main();

console.log(line);
console.log(detail);
process.exit(line.startsWith('PASS') ? 0 : 1);
