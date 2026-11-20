// spec: docs/specs/game/engine/asset-bundles.md#apps-public-assets-folder
// spec: docs/specs/ui/hud.md#icons
// spec: docs/specs/ui/hud.md#digit-glyphs
// ADR 0043
// T-427: a development page in a match reads the HUD's `ui/atlases` bundle through its assets base, from the app's
// git-ignored `public/assets/` (`asset-pack push`), never from a development route. Starts `astro dev` on a free port,
// opens a match on the real GPU (muted, `browser.ts`) and checks: `<assets base>/dev/index.json` (the development
// pointer), the `ui/atlases` manifest it names and `general.json`, `weapons.json` and `glyphs.json` were requested and
// answered 200; no request went to `/__dev/ui/atlas/`; and the Score and RoundTimer digits render as glyphs
// (`[data-glyphs]` in the match HUD: two Score totals and the clock).
//
// Usage: bun run e2e/dev-atlases.ts [--timeout <seconds>]   (package script `test:dev-atlases`)
// Output: `# dev-atlases`, one `ok`/`FAIL` line per check, then `PASS dev-atlases` or `FAIL dev-atlases`.
// Exit 0 on PASS, 1 on FAIL (an empty `public/assets/` included), 2 when the dev server does not start, 124 on timeout.

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { createBrowser } from './browser.ts';
import { devCache } from './dev-cache.ts';
import { enterHarness, track, trackProcess } from './harness-lifecycle.ts';
import { gamePageUrl } from './page-url.ts';

await enterHarness('dev-atlases', 600);

/** The app's folder and its development pointer (`asset-pack push`). */
const APP = resolve(import.meta.dir, '..');
const POINTER = join(APP, 'public', 'assets', 'dev', 'index.json');
const BOOT_MS = 120_000;
const LOAD_MS = 60_000;
/** The match HUD's glyph text: the Score's two totals and the round clock. */
const GLYPHS =
  "document.querySelectorAll('[data-testid=hud-match-layer] [data-glyphs]').length";

/** One check: its name and whether it held. */
type Check = { readonly name: string; readonly ok: boolean };

console.log('# dev-atlases');
// An empty folder is a FAIL of the checks below, not a usage error: the run goes on and says what to run.
if (!existsSync(POINTER)) {
  console.log(
    `note: no ${POINTER}; the checks will fail (run asset-pack atlas, bundle, then push)`
  );
}

const server = Bun.serve({
  /** Answers nothing; the server only holds a free port while it is read. */
  fetch: () => new Response(),
  port: 0
});
const port = server.port;
void server.stop(true);
const cache = devCache(port);
track(() => {
  cache.remove();
});
trackProcess(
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
      cwd: APP,
      env: { ...process.env, ...cache.env, ASTRO_TELEMETRY_DISABLED: '1' },
      stderr: 'ignore',
      stdout: 'ignore'
    }
  )
);
const page = gamePageUrl(port);
const booting = Date.now() + BOOT_MS;
while ((await fetch(page).catch(() => undefined))?.ok !== true) {
  if (Date.now() > booting) {
    console.log(`FAIL dev-atlases: astro dev did not answer on ${page}`);
    process.exit(2);
  }
  await Bun.sleep(250);
}

const browser = createBrowser();

/**
 * Every request the page made, as path and status, from the browser's network log (a dev page loads more modules than
 * the resource-timing buffer keeps).
 * @returns the requests
 */
const networkRequests = async (): Promise<[string, number][]> => {
  const out = JSON.parse(
    await browser.run(['network', 'requests', '--json'])
  ) as {
    readonly data?: {
      readonly requests?: readonly {
        readonly status?: number;
        readonly url: string;
      }[];
    };
  };
  return (out.data?.requests ?? []).map((request) => [
    new URL(request.url).pathname,
    request.status ?? 0
  ]);
};

await browser.run(['set', 'viewport', '800', '600', '1']);
await browser.run(['open', `${page}?match`]);
const loading = Date.now() + LOAD_MS;
let glyphs = 0;
let requests: [string, number][] = [];
const pointer = '/assets/dev/index.json';
do {
  await Bun.sleep(500);
  glyphs = (await browser.evaluate<number>(GLYPHS)) ?? 0;
} while (Date.now() < loading && glyphs < 3);
// A request that would come after the atlases (a dev-route fallback) still has a moment to show.
await Bun.sleep(1000);
requests = await networkRequests();
await browser.run(['close']);

/** Whether a path was requested and answered 200. */
const answered = (test: (name: string) => boolean) =>
  requests.some(([name, status]) => test(name) && status === 200);
const devAtlas = requests
  .filter(([name]) => name.startsWith('/__dev/ui/atlas/'))
  .map(([name]) => name);
const checks: Check[] = [
  { name: `${pointer} answered 200`, ok: answered((n) => n === pointer) },
  {
    name: '/assets/<version>/ui/atlases/manifest.json answered 200',
    ok: answered((n) =>
      /^\/assets\/[^/]+\/ui\/atlases\/manifest\.json$/u.test(n)
    )
  },
  ...['general', 'weapons', 'glyphs'].map((atlas) => ({
    name: `/assets/<version>/ui/atlases/client/ui/atlas/${atlas}.json answered 200`,
    ok: answered((n) =>
      new RegExp(
        `^/assets/[^/]+/ui/atlases/client/ui/atlas/${atlas}\\.json$`,
        'u'
      ).test(n)
    )
  })),
  {
    name: `no /__dev/ui/atlas/ request${devAtlas.length === 0 ? '' : ` (${devAtlas.join(' ')})`}`,
    ok: devAtlas.length === 0
  },
  {
    name: `the Score and RoundTimer digits are glyphs (${String(glyphs)} [data-glyphs], 3 wanted)`,
    ok: glyphs >= 3
  }
];
for (const check of checks)
  console.log(`${check.ok ? 'ok  ' : 'FAIL'} ${check.name}`);
const failed = checks.filter((check) => !check.ok).length;
console.log(
  failed === 0
    ? `PASS dev-atlases: ${String(checks.length)} checks, the HUD's atlases through ${pointer} and glyph digits, no /__dev/ui/atlas/ request`
    : `FAIL dev-atlases: ${String(failed)} of ${String(checks.length)} checks failed`
);
process.exit(failed === 0 ? 0 : 1);
