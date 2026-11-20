// spec: docs/specs/ui/hud.md#icons
// spec: docs/specs/ui/hud.md#digit-glyphs
// ADR 0042
// T-424: a production page reads the UI atlases from the released `ui/atlases` bundle of the assets version it pins,
// never from a development route. Builds this app as a release pinning the newest dated assets version under
// `work/cdn/assets` whose `ui/atlases` manifest lists the glyph atlas (`asset-pack atlas`, then `asset-pack bundle`),
// publishes it with `tooling/release client` into a fresh CDN root under `work/prod-atlases/` (the assets copied
// beside it), serves that root with `tooling/release serve`, opens the page on the real GPU (muted, `browser.ts`) and
// checks: the pinned version's `index.json`, the `ui/atlases` manifest and `general.json`, `weapons.json` and
// `glyphs.json` were each requested from `/assets/<version>/` and answered 200, and no request went to `/__dev/`.
//
// Usage: bun run e2e/prod-atlases.ts [--timeout <seconds>]   (package script `test:prod-atlases`)
// Output: `# prod-atlases`, one `ok`/`FAIL` line per check, then `PASS prod-atlases` or `FAIL prod-atlases`.
// Exit 0 on PASS, 1 on FAIL, 2 when its inputs are missing, 124 on timeout.

import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync
} from 'node:fs';
import { join, resolve } from 'node:path';

import { FRAME_LAYOUT, INPUT_LAYOUT } from '../src/engine/versions/abi.ts';
import {
  compareVersions,
  type DatedVersion,
  parseVersion,
  VersionError
} from '../src/engine/versions/dated-version.ts';
import { createBrowser } from './browser.ts';
import { enterHarness, trackProcess } from './harness-lifecycle.ts';

await enterHarness('prod-atlases', 600);

/** The app's folder and the repository root. */
const APP = resolve(import.meta.dir, '..');
const ROOT = resolve(APP, '../..');
/** The released assets this host has, and this check's scratch folder (both git-ignored). */
const ASSETS_ROOT = resolve(ROOT, 'work/cdn/assets');
const WORK = resolve(ROOT, 'work/prod-atlases');
const CDN = join(WORK, 'cdn');
const BUILD = join(WORK, 'build');
/** The client version this check publishes (dated; the CDN root is fresh each run, so it never collides). */
const CLIENT = '2026-11-20-9.0.0';
const ADDRESS = '127.0.0.1:8769';
/** The files the page must read, inside the bundle. */
const ATLAS_FILES = ['general', 'weapons', 'glyphs'].map(
  (name) => `client/ui/atlas/${name}.json`
);
/** How long the page has to request every atlas. */
const LOAD_MS = 30_000;

/** One check: its name and whether it held. */
type Check = { readonly name: string; readonly ok: boolean };

/**
 * Runs a command to completion.
 * @param command the program
 * @param args its arguments
 * @param cwd where it runs
 * @param env variables to set; `undefined` removes one
 * @returns its exit code and output
 */
const run = (
  command: string,
  args: string[],
  cwd: string,
  env: Record<string, string | undefined> = {}
) => {
  const merged: Record<string, string> = {};
  for (const [name, value] of Object.entries({ ...process.env, ...env })) {
    if (value !== undefined) merged[name] = value;
  }
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: merged,
    shell: process.platform === 'win32'
  });
  return {
    code: result.status ?? 1,
    output: `${result.stdout}${result.stderr}`
  };
};

/**
 * The newest dated assets version, by its numbers, whose `ui/atlases` manifest lists the glyph atlas.
 * @returns the version, or undefined
 */
const pinnedAssets = (): string | undefined => {
  let best:
    | undefined
    | {
        name: string;
        version: DatedVersion;
      };
  for (const name of existsSync(ASSETS_ROOT) ? readdirSync(ASSETS_ROOT) : []) {
    const version = parseVersion(name);
    const manifest = join(ASSETS_ROOT, name, 'ui', 'atlases', 'manifest.json');
    if (
      !(version instanceof VersionError) &&
      existsSync(manifest) &&
      readFileSync(manifest, 'utf8').includes(
        '"client/ui/atlas/glyphs.json"'
      ) &&
      (best === undefined || compareVersions(version, best.version) > 0)
    ) {
      best = { name, version };
    }
  }
  return best?.name;
};

/**
 * Fails the run before any check, for a missing input.
 * @param why what is missing and what to run
 */
const stop = (why: string): never => {
  console.log(`FAIL prod-atlases: ${why}`);
  process.exit(2);
};

console.log('# prod-atlases');
const assets =
  pinnedAssets() ??
  stop(
    `no assets version under ${ASSETS_ROOT} holds the glyph atlas (run asset-pack atlas, then asset-pack bundle)`
  );
console.log(`ASSETS ${assets}`);

rmSync(WORK, { force: true, recursive: true });
mkdirSync(CDN, { recursive: true });
const built = run('pnpm', ['exec', 'astro', 'build', '--outDir', BUILD], APP, {
  PUBLIC_BOTZIN_ASSETS_BASE: undefined,
  PUBLIC_BOTZIN_ASSETS_VERSION: assets,
  PUBLIC_BOTZIN_CLIENT_BASE: undefined,
  PUBLIC_BOTZIN_CLIENT_VERSION: CLIENT
});
if (built.code !== 0) stop(`the release build failed:\n${built.output}`);
cpSync(ASSETS_ROOT, join(CDN, 'assets'), { recursive: true });

/** The release tool on this check's CDN root. */
const release = (args: string[]) =>
  run(
    'cargo',
    ['run', '-q', '-p', 'botzin-release', '--', ...args, '--root', CDN],
    ROOT
  );
for (const args of [
  [
    'client',
    '--version',
    CLIENT,
    '--assets',
    assets,
    '--frame',
    String(FRAME_LAYOUT),
    '--input',
    String(INPUT_LAYOUT),
    '--build',
    BUILD
  ],
  ['channel', '--kind', 'client', '--name', 'stable', '--version', CLIENT]
]) {
  const published = release(args);
  if (published.code !== 0)
    stop(`release ${args[0] ?? ''} failed:\n${published.output}`);
}

trackProcess(
  Bun.spawn(
    [
      'cargo',
      'run',
      '-q',
      '-p',
      'botzin-release',
      '--',
      'serve',
      '--root',
      CDN,
      '--address',
      ADDRESS
    ],
    {
      cwd: ROOT,
      stderr: 'inherit',
      stdout: 'ignore'
    }
  )
);
const serving = Date.now() + 120_000;
while (
  (await fetch(`http://${ADDRESS}/client/releases.json`).catch(() => undefined))
    ?.ok !== true
) {
  if (Date.now() > serving) stop(`release serve did not answer on ${ADDRESS}`);
  await Bun.sleep(250);
}

const browser = createBrowser();
await browser.run(['open', `http://${ADDRESS}/`]);
const RESOURCES =
  "performance.getEntriesByType('resource').map((entry) => [new URL(entry.name).pathname, entry.responseStatus])";
const folder = `/assets/${assets}/`;
const wanted = [
  `${folder}index.json`,
  `${folder}ui/atlases/manifest.json`,
  ...ATLAS_FILES.map((file) => `${folder}ui/atlases/${file}`)
];
let requests: [string, number][] = [];
const loading = Date.now() + LOAD_MS;
do {
  await Bun.sleep(500);
  requests = (await browser.evaluate<[string, number][]>(RESOURCES)) ?? [];
} while (
  Date.now() < loading &&
  !wanted.every((path) => requests.some(([name]) => name === path))
);
// A request that would come after the atlases (a slow dev-route fallback) still has a moment to show.
await Bun.sleep(1000);
requests = (await browser.evaluate<[string, number][]>(RESOURCES)) ?? [];
await browser.run(['close']);

const dev = requests
  .filter(([name]) => name.startsWith('/__dev/'))
  .map(([name]) => name);
const checks: Check[] = [
  ...wanted.map((path) => ({
    name: `${path} answered 200`,
    ok: requests.some(([name, status]) => name === path && status === 200)
  })),
  {
    name: `no /__dev/ request${dev.length === 0 ? '' : ` (${dev.join(' ')})`}`,
    ok: dev.length === 0
  }
];
for (const check of checks)
  console.log(`${check.ok ? 'ok  ' : 'FAIL'} ${check.name}`);
const passed = checks.every((check) => check.ok);
console.log(
  passed
    ? `PASS prod-atlases: assets ${assets}, ${String(checks.length)} checks, the UI atlases from the released bundle and no /__dev/ request`
    : `FAIL prod-atlases: ${String(checks.filter((check) => !check.ok).length)} of ${String(checks.length)} checks failed`
);
process.exit(passed ? 0 : 1);
