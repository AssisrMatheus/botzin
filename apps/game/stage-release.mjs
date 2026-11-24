import { Buffer } from 'node:buffer';
// Stages a self-contained static release of the game: one dated version for the client, its assets and its sim, laid
// out as the CDN serves them (versions.md "Serving", asset-bundles.md "CDN layout"), ready for any static host.
//
//   pnpm --filter @botzin/game run stage:release <dated-version> [--out <dir>] [--base-assets <dir>]
//
// Inputs (the CI contract, versions.md "Static release staging"): `work/assets`, `work/converted`, `work/sim/dev`, the
// released assets under `apps/game/public/assets/`, `originals/` and the built WASM of `packages/{sim,terrain,movie}`.
// Output (default `work/cloudflare-site/`):
//
//   index.html                      the stable client's `/` page (the locale redirect)
//   _headers                        cache policy: dated folders immutable for a year, channels and `/` no-cache
//   client/<v>/…, client/releases.json, client/channels/stable.json
//   assets/<v>/index.json           the base version's bundles copied in, `lobby/world`, and `game/files`
//   sim/<v>/…, sim/channels/stable.json
//
// The `game/files` bundle holds, lower-cased, every route the dev server answers below `/__dev/` (`dev-routes.mjs`,
// the same allow-list) with the dev server's bytes, so a release page reads through `engine/assets/game-files.ts` what
// the dev page reads. The tree is written beside the output and swapped in at the end, so a failed run leaves the old
// tree. Every check fails the run with `FAIL stage-release: <reason>` and exit 1; success prints `PASS stage-release`.
// spec: docs/specs/release/versions.md#static-release-staging
// spec: docs/specs/game/engine/asset-bundles.md#game-files-bundle
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { devFeatureManifest, listReleaseRoutes } from './dev-routes.mjs';
import {
  FRAME_LAYOUT,
  INPUT_LAYOUT,
  WRITABLE_INPUT_LAYOUTS
} from './src/engine/versions/abi.ts';

const APP = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(APP, '../..');
/** A dated version: `year-month-day-hour.min.sec`, no zero padding (versions.md, "The three versions"). */
const DATED =
  /^[1-9]\d{3}-(?:[1-9]|1[0-2])-(?:[1-9]|[12]\d|3[01])-(?:\d|1\d|2[0-3])\.(?:\d|[1-5]\d)\.(?:\d|[1-5]\d)$/u;
/** The logical name and folder of the bundle that mirrors the dev routes (`engine/assets/game-files.ts`). */
const GAME_FILES = 'game/files';
const GAME_FILES_MANIFEST = 'game/manifest.json';
const LOBBY_BUNDLE = 'lobby/world';
/** The file that marks a folder as this script's output, the only kind of existing folder it replaces. */
const MARKER = '.botzin-stage-release';
/** Where outputs may go: below the git-ignored scratch folder, never the folder itself. */
const WORK = join(ROOT, 'work');
/** The built modules a playable release needs; `dev-routes.mjs` serves the last two, the sim release carries the first. */
const WASM = {
  movie: join(ROOT, 'packages/movie/dist/botzin_movie.wasm'),
  sim: join(ROOT, 'packages/sim/dist/botzin_sim.wasm'),
  terrain: join(ROOT, 'packages/terrain/dist/botzin_terrain.wasm')
};
/** The file kind of a bundle entry by extension (`engine/assets/manifest.ts` `FileKind`). */
const KINDS = {
  glb: 'gltf',
  json: 'json',
  ktx2: 'ktx2',
  ogg: 'audio',
  png: 'image',
  wav: 'audio',
  webp: 'image'
};

/**
 * Stops the run.
 * @param {string} why what failed
 * @returns {never} never
 */
const fail = (why) => {
  console.log(`FAIL stage-release: ${why}`);
  process.exit(1);
};

/**
 * The command line: the version, then `--out` and `--base-assets`.
 * @param {readonly string[]} argv the arguments after the script
 * @returns {{ version: string, out: string, baseAssets: string }} the options
 */
const parseArguments = (argv) => {
  const options = {
    baseAssets: join(APP, 'public/assets'),
    out: join(ROOT, 'work/cloudflare-site'),
    version: ''
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? '';
    const value = argv[index + 1];
    if (argument === '--out' && value !== undefined) {
      options.out = resolve(value);
      index += 1;
    } else if (argument === '--base-assets' && value !== undefined) {
      options.baseAssets = resolve(value);
      index += 1;
    } else if (options.version === '' && !argument.startsWith('--')) {
      options.version = argument;
    } else {
      fail(`unknown argument ${argument}`);
    }
  }
  if (!DATED.test(options.version))
    fail(
      `give a dated version (year-month-day-hour.min.sec, no zero padding), got "${options.version}"`
    );
  const inWork = relative(WORK, options.out);
  if (
    inWork === '' ||
    inWork.startsWith('..') ||
    inWork.startsWith(sep) ||
    resolve(WORK, inWork) !== options.out
  )
    fail(`--out must be a folder below ${WORK}, got ${options.out}`);
  if (existsSync(options.out)) {
    const marked = join(options.out, MARKER);
    if (
      lstatSync(options.out).isSymbolicLink() ||
      !lstatSync(options.out).isDirectory() ||
      !existsSync(marked) ||
      !lstatSync(marked).isFile()
    )
      fail(
        `${options.out} exists and is not an earlier stage-release output (no ${MARKER}); remove it or pick another --out`
      );
  }
  return options;
};

/**
 * Runs a program to completion, inheriting this process's output; fails the run on a non-zero exit.
 * @param {string} what the step's name
 * @param {string} command the program
 * @param {string[]} args its arguments
 * @param {string} cwd where it runs
 * @param {Record<string, string | undefined>} env variables to set; `undefined` removes one
 */
const run = (what, command, args, cwd, env = {}) => {
  /** @type {Record<string, string>} */
  const merged = {};
  for (const [name, value] of Object.entries({ ...process.env, ...env })) {
    if (value !== undefined) merged[name] = value;
  }
  console.log(`STEP ${what}`);
  const result = spawnSync(command, args, {
    cwd,
    env: merged,
    shell: process.platform === 'win32',
    stdio: 'inherit'
  });
  if (result.status !== 0)
    fail(`${what} exited ${String(result.status ?? result.signal)}`);
};

/**
 * The release tool on `root` (`tooling/release`).
 * @param {string} root the release root
 * @param {string[]} args the command and its options
 */
const release = (root, args) => {
  run(
    `release ${args[0] ?? ''}`,
    'cargo',
    ['run', '-q', '-p', 'botzin-release', '--', ...args, '--root', root],
    ROOT
  );
};

/**
 * The SHA-256 of bytes, as hex.
 * @param {Uint8Array} bytes the bytes
 * @returns {string} the hash
 */
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * Writes a JSON document with a trailing newline.
 * @param {string} path the file
 * @param {unknown} value the document
 */
const writeJson = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, undefined, 2)}\n`);
};

/**
 * Reads a JSON document.
 * @param {string} path the file
 * @returns {{ bundle?: string, bundles: Record<string, string>, files: Record<string, { bytes: number, sha256: string }> }} an
 *   assets index or a bundle manifest (the fields this script reads)
 */
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/**
 * Whether a manifest-relative path stays below its folder.
 * @param {string} path the path
 * @returns {boolean} whether it is safe
 */
const safePath = (path) =>
  /^[\w./-]+$/u.test(path) &&
  path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

/**
 * The newest dated assets version under `base` that has an index, by its numbers.
 * @param {string} base the released assets root
 * @returns {string | undefined} the version
 */
const newestVersion = (base) => {
  /**
   * A version's numbers, in order.
   * @param {string} name a version
   * @returns {number[]} its numbers
   */
  const numbers = (name) => name.split(/[-.]/u).map(Number);
  return readdirSync(base)
    .filter(
      (name) => DATED.test(name) && existsSync(join(base, name, 'index.json'))
    )
    .toSorted((a, b) => {
      const x = numbers(a);
      const y = numbers(b);
      const at = x.findIndex((value, index) => value !== y[index]);
      return at === -1 ? 0 : (x[at] ?? 0) - (y[at] ?? 0);
    })
    .at(-1);
};

/**
 * Copies every bundle an assets index names into `target/<bundle>/`, resolving reused bundles in older folders, checking
 * each file's size and hash. The copy is self-contained: its index points only inside the new version.
 * @param {string} indexPath the source index
 * @param {string} target the new version's folder
 * @param {Record<string, string>} bundles the new index's bundles, filled in
 * @returns {number} the files copied
 */
const copyBundles = (indexPath, target, bundles) => {
  let count = 0;
  for (const [name, entry] of Object.entries(readJson(indexPath).bundles)) {
    const manifestPath = resolve(dirname(indexPath), entry);
    const manifest = readJson(manifestPath);
    if (manifest.bundle !== name)
      fail(`${manifestPath} names ${String(manifest.bundle)}, not ${name}`);
    for (const [path, file] of Object.entries(manifest.files)) {
      if (!safePath(path)) fail(`unsafe path ${path} in ${name}`);
      const bytes = readFileSync(join(dirname(manifestPath), path));
      if (bytes.length !== file.bytes || sha256(bytes) !== file.sha256)
        fail(`${name}/${path} does not match its manifest`);
      const out = join(target, name, path);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, bytes);
      count += 1;
    }
    writeJson(join(target, name, 'manifest.json'), manifest);
    bundles[name] = `${name}/manifest.json`;
  }
  return count;
};

/**
 * Writes the `game/files` bundle: every release route of `dev-routes.mjs`, lower-cased, with the dev server's bytes,
 * and the dev server's feature document at the `manifest.json` route.
 * @param {string} target the new version's folder
 * @returns {{ files: number, bytes: number }} what was written
 */
const writeGameFiles = (target) => {
  const features = devFeatureManifest();
  if (features.match !== true || features.terrain !== true)
    fail(
      `the working tree lacks match inputs (${JSON.stringify(features)}): restore work/assets, work/converted and build the WASM packages`
    );
  /** @type {Map<string, string>} */
  const routes = new Map();
  for (const [route, file] of listReleaseRoutes()) {
    const path = route.slice(1).toLowerCase();
    const previous = routes.get(path);
    if (previous !== undefined && previous !== file)
      fail(
        `routes differing only in case name two files: ${path} (${previous}, ${file})`
      );
    routes.set(path, file);
  }
  const featureBytes = Buffer.from(`${JSON.stringify(features)}\n`);
  /** @type {Record<string, { bytes: number, kind: string, sha256: string }>} */
  const files = {};
  let total = 0;
  const folder = join(target, 'game');
  for (const [path, file] of [...routes].toSorted(([a], [b]) =>
    a.localeCompare(b)
  )) {
    const out = join(folder, 'files', path);
    mkdirSync(dirname(out), { recursive: true });
    copyFileSync(file, out);
    const bytes = readFileSync(out);
    const extension = path.split('.').pop() ?? '';
    files[`files/${path}`] = {
      bytes: bytes.length,
      kind: KINDS[extension] ?? 'binary',
      sha256: sha256(bytes)
    };
    total += bytes.length;
  }
  if (Object.hasOwn(files, 'files/manifest.json'))
    fail('a dev route already names manifest.json');
  writeFileSync(join(folder, 'files', 'manifest.json'), featureBytes);
  files['files/manifest.json'] = {
    bytes: featureBytes.length,
    kind: 'json',
    sha256: sha256(featureBytes)
  };
  writeJson(join(target, GAME_FILES_MANIFEST), {
    bundle: GAME_FILES,
    dependencies: [],
    files,
    // The feature document the match reads at boot (`engine/assets/dev-assets.ts` `devManifest`).
    roles: { features: ['files/manifest.json'] }
  });
  return { bytes: total + featureBytes.length, files: routes.size + 1 };
};

/**
 * The cache policy for Cloudflare-style `_headers`, as `tooling/release serve` sends it: dated version folders are
 * immutable for a year, everything else (channels, `releases.json`, `/`) is revalidated. Rules never overlap, because
 * a header two rules set would be joined.
 * @returns {string} the file
 */
const headers = () =>
  [
    ...['assets', 'client', 'sim'].map(
      (base) =>
        `/${base}/2*\n  Cache-Control: public, max-age=31536000, immutable`
    ),
    ...[
      '/client/channels/*',
      '/sim/channels/*',
      '/client/releases.json',
      '/',
      '/index.html',
      '/offline.json',
      '/sw.js'
    ].map((path) => `${path}\n  Cache-Control: no-cache`),
    ''
  ].join('\n');

const { baseAssets, out, version } = parseArguments(process.argv.slice(2));
console.log(`# stage-release ${version}`);
for (const [name, path] of Object.entries(WASM))
  if (!existsSync(path))
    fail(`missing ${name} WASM ${path}: build its package first`);
const simMaps = existsSync(join(ROOT, 'work/sim/dev'))
  ? readdirSync(join(ROOT, 'work/sim/dev')).filter((name) =>
      existsSync(join(ROOT, 'work/sim/dev', name, 'manifest.json'))
    )
  : [];
if (simMaps.length === 0)
  fail('work/sim/dev holds no derived map (sim-derive)');
const base = existsSync(baseAssets) ? newestVersion(baseAssets) : undefined;
if (base === undefined)
  fail(`no released assets version under ${baseAssets} (asset-pack push)`);

// A fresh, unique staging folder beside the output (one file system, so the swap is a rename), removed on every exit
// path until it becomes the output.
mkdirSync(dirname(out), { recursive: true });
let stage = mkdtempSync(join(dirname(out), `.${basename(out)}.staging-`));
process.on('exit', () => {
  if (stage !== '') rmSync(stage, { force: true, recursive: true });
});
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => process.exit(130));

// The assets version: the base version's bundles, the lobby's world pack and the game files, all in one folder.
const assetsFolder = join(stage, 'assets', version);
/** @type {Record<string, string>} */
const bundles = {};
const copied = copyBundles(
  join(baseAssets, base, 'index.json'),
  assetsFolder,
  bundles
);
console.log(
  `ASSETS base ${base}: ${String(Object.keys(bundles).length)} bundles, ${String(copied)} files`
);
const lobbyRoot = join(stage, 'lobby-pack');
run(
  'asset-pack bundle-lobby',
  'cargo',
  [
    'run',
    '-q',
    '-p',
    'botzin-asset-pack',
    '--',
    'bundle-lobby',
    '--version',
    version,
    '--out',
    lobbyRoot
  ],
  ROOT
);
const lobbyIndex = join(lobbyRoot, version, 'index.json');
if (readJson(lobbyIndex).bundles[LOBBY_BUNDLE] === undefined)
  fail(`bundle-lobby wrote no ${LOBBY_BUNDLE}`);
copyBundles(lobbyIndex, assetsFolder, bundles);
rmSync(lobbyRoot, { force: true, recursive: true });
const game = writeGameFiles(assetsFolder);
bundles[GAME_FILES] = GAME_FILES_MANIFEST;
console.log(
  `GAME FILES ${String(game.files)} files, ${(game.bytes / 1e6).toFixed(1)} MB`
);
writeJson(join(assetsFolder, 'index.json'), {
  assets: version,
  bundles: Object.fromEntries(
    Object.entries(bundles).toSorted(([a], [b]) => a.localeCompare(b))
  )
});

// The sim: every derived map, listing this client as the one it was tested with.
release(stage, [
  'sim',
  '--version',
  version,
  '--clients',
  version,
  '--frame',
  String(FRAME_LAYOUT),
  '--input',
  String(INPUT_LAYOUT),
  '--maps',
  simMaps.join(','),
  '--derived',
  join(ROOT, 'work/sim/dev'),
  '--wasm',
  WASM.sim
]);
release(stage, [
  'channel',
  '--kind',
  'sim',
  '--name',
  'stable',
  '--version',
  version
]);

// The client, built at `/client/<v>/` and pinned to this assets version and sim; other build variables pass through.
const build = join(stage, 'client-build');
run('astro build', 'pnpm', ['exec', 'astro', 'build', '--outDir', build], APP, {
  PUBLIC_BOTZIN_ASSETS_BASE: undefined,
  PUBLIC_BOTZIN_ASSETS_VERSION: version,
  PUBLIC_BOTZIN_CLIENT_BASE: undefined,
  PUBLIC_BOTZIN_CLIENT_VERSION: version,
  PUBLIC_BOTZIN_LOBBY_ASSETS_BASE: undefined,
  PUBLIC_BOTZIN_MENU_ASSETS: undefined,
  PUBLIC_BOTZIN_SIM_BASE: undefined,
  PUBLIC_BOTZIN_SIM_VERSION: version
});
release(stage, [
  'client',
  '--version',
  version,
  '--assets',
  version,
  '--frame',
  String(FRAME_LAYOUT),
  '--input',
  WRITABLE_INPUT_LAYOUTS.join(','),
  '--build',
  build
]);
rmSync(build, { force: true, recursive: true });
release(stage, [
  'channel',
  '--kind',
  'client',
  '--name',
  'stable',
  '--version',
  version
]);
release(stage, ['check']);

// The site's root serves the stable client's `/` page, as `tooling/release serve` does; its links are absolute.
copyFileSync(
  join(stage, 'client', version, 'index.html'),
  join(stage, 'index.html')
);
writeFileSync(join(stage, '_headers'), headers());
writeFileSync(join(stage, MARKER), `${JSON.stringify({ version })}\n`);
// Static hosts that read `.assetsignore` (Wrangler) leave the marker unpublished.
writeFileSync(join(stage, '.assetsignore'), `${MARKER}\n`);

// The swap: the old output moves aside, the stage takes its place, then the old one is removed. A failed rename puts
// the old output back, so a failure never leaves the output missing or half written.
if (existsSync(out)) {
  const old = mkdtempSync(join(dirname(out), `.${basename(out)}.old-`));
  rmSync(old, { recursive: true });
  renameSync(out, old);
  try {
    renameSync(stage, out);
  } catch (error) {
    renameSync(old, out);
    fail(`could not move the staged tree into ${out}: ${String(error)}`);
  }
  rmSync(old, { force: true, recursive: true });
} else {
  renameSync(stage, out);
}
stage = '';
let files = 0;
let size = 0;
/**
 * Counts the files and bytes below a folder.
 * @param {string} dir a folder
 */
const count = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) count(path);
    else {
      files += 1;
      size += statSync(path).size;
    }
  }
};
count(out);
console.log(
  `SITE ${relative(ROOT, out)}: ${String(files)} files, ${(size / 1e6).toFixed(1)} MB`
);
console.log(`PASS stage-release ${version}`);
