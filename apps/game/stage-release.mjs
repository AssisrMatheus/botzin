// Stages a self-contained static release of the game: a dated client, its pinned assets and its default sim, laid
// out as the CDN serves them (versions.md "Serving", asset-bundles.md "CDN layout"), ready for any static host.
//
//   pnpm --filter @botzin/game run stage:release <dated-client> [--previous <root>] [--sim-version <dated>]
//       [--assets-version <dated>] [--out <dir>] [--base-assets <dir>] [--retain-clients <dated,dated,...>]
//
// Without `--retain-clients` every dated client, sim and assets folder of `--previous` is carried forward. With it (the
// empty string allowed) only the listed clients that exist there are carried, plus the assets each pins; every sim is
// always carried, and so is the previous stable client, on which rooms open while this build runs (versions.md, "Static release staging").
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
import { Buffer } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import console from 'node:console';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  cpSync,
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
import { fileURLToPath, URL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import {
  devFeatureManifest,
  listReleaseRoutes,
  textureVariantIndex,
  worldKtx2Gaps
} from './dev-routes.mjs';
import {
  FRAME_LAYOUT,
  INPUT_LAYOUT,
  WRITABLE_INPUT_LAYOUTS
} from './src/engine/versions/abi.ts';
import { staleContentMaps } from './src/engine/versions/release-content.ts';
import {
  foldersToCarry,
  parseRetainClients
} from './src/engine/versions/release-retention.ts';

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
 * Reads the release stamp, optional artifact versions, previous archive and staging directories.
 * @param {readonly string[]} argv the arguments after the script
 * @returns {{assetsVersion:string, baseAssets:string, out:string, previous:string, retainClients:string[]|undefined, simVersion:string, version:string}} validated options
 */
const parseArguments = (argv) => {
  const options = {
    assetsVersion: '',
    baseAssets: join(APP, 'public/assets'),
    out: join(
      WORK,
      argv.includes('--shell-only') ? 'cloudflare-shell' : 'cloudflare-site'
    ),
    previous: '',
    /** @type {string[]|undefined} */
    retainClients: undefined,
    simVersion: '',
    version: ''
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? '';
    const value = argv[index + 1];
    if (argument === '--shell-only') continue;
    if (argument === '--out' && value !== undefined) {
      options.out = resolve(value);
      index += 1;
    } else if (argument === '--base-assets' && value !== undefined) {
      options.baseAssets = resolve(value);
      index += 1;
    } else if (argument === '--previous' && value !== undefined) {
      options.previous = resolve(value);
      index += 1;
    } else if (argument === '--retain-clients' && value !== undefined) {
      try {
        options.retainClients = parseRetainClients(value);
      } catch (error) {
        fail(String(error instanceof Error ? error.message : error));
      }
      index += 1;
    } else if (argument === '--assets-version' && value !== undefined) {
      options.assetsVersion = value;
      index += 1;
    } else if (argument === '--sim-version' && value !== undefined) {
      options.simVersion = value;
      index += 1;
    } else if (options.version === '' && !argument.startsWith('--')) {
      options.version = argument;
    } else {
      fail(`unknown argument ${argument}`);
    }
  }
  options.simVersion ||= options.version;
  for (const stamp of [
    options.version,
    options.simVersion,
    ...(options.assetsVersion ? [options.assetsVersion] : [])
  ])
    if (!DATED.test(stamp))
      fail(
        'give a dated version (year-month-day-hour.min.sec, no zero padding), got ' +
          JSON.stringify(stamp)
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
 * @returns {{ assets: string, client: string, sim: string, abi: unknown, clients: string[], bundle?: string, bundles: Record<string, string>, files: Record<string, {bytes:number, sha256:string}> }} the fields read from the requested release document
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
  // The renderer loads world imagery only from KTX2 (`engine/textures/world-textures.ts`): a world route whose Classic
  // load would be WebP, PNG or a glTF embedding them would fail in the released match, so the release refuses it.
  const gaps = worldKtx2Gaps();
  if (gaps.length > 0)
    fail(
      `${String(gaps.length)} world texture or shape routes have no acceptable KTX2 at Classic (work/texture-contract.md):\n${gaps
        .map((gap) => `  ${gap.route}: ${gap.reason} (${gap.file})`)
        .join('\n')}`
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
  if (!Object.hasOwn(files, 'files/material-maps.json'))
    fail('missing generated material map index from the pinned material pack');
  if (Object.hasOwn(files, 'files/manifest.json'))
    fail('a dev route already names manifest.json');
  writeFileSync(join(folder, 'files', 'manifest.json'), featureBytes);
  files['files/manifest.json'] = {
    bytes: featureBytes.length,
    kind: 'json',
    sha256: sha256(featureBytes)
  };
  // The tier index the renderer reads (`engine/textures/world-textures.ts`), keyed by the lower-cased routes staged here.
  const variantIndex = textureVariantIndex();
  const variantBytes = Buffer.from(
    `${JSON.stringify({
      classic: variantIndex.classic.map((route) => route.toLowerCase()),
      ktx2: variantIndex.ktx2.map((route) => route.toLowerCase()),
      variants: Object.fromEntries(
        Object.entries(variantIndex.variants).map(([route, tiers]) => [
          route.toLowerCase(),
          tiers
        ])
      ),
      version: variantIndex.version
    })}\n`
  );
  if (Object.hasOwn(files, 'files/texture-variants.json'))
    fail('a dev route already names texture-variants.json');
  writeFileSync(join(folder, 'files', 'texture-variants.json'), variantBytes);
  files['files/texture-variants.json'] = {
    bytes: variantBytes.length,
    kind: 'json',
    sha256: sha256(variantBytes)
  };
  writeJson(join(target, GAME_FILES_MANIFEST), {
    bundle: GAME_FILES,
    dependencies: [],
    files,
    // The feature document the match reads at boot (`engine/assets/dev-assets.ts` `devManifest`).
    roles: { features: ['files/manifest.json'] }
  });
  return {
    bytes: total + featureBytes.length + variantBytes.length,
    files: routes.size + 2
  };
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
      '/offline.json',
      '/sw.js'
    ].map((path) => `${path}\n  Cache-Control: no-cache`),
    ...['/', '/index.html'].map((path) => `${path}\n  Cache-Control: no-store`),
    ''
  ].join('\n');

/**
 * Compares complete assets trees, ignoring only the release's own stamp in its root index.
 * @param {string} source the candidate assets tree
 * @param {string} prior the previously published tree
 * @param {string} [subdir] the relative folder being compared
 * @returns {boolean} whether both releases serve identical content
 */
const sameAssets = (source, prior, subdir = '') => {
  const entries = readdirSync(join(source, subdir)).toSorted();
  if (!isDeepStrictEqual(entries, readdirSync(join(prior, subdir)).toSorted()))
    return false;
  return entries.every((entry) => {
    const name = join(subdir, entry);
    const left = join(source, name);
    const right = join(prior, name);
    if (statSync(left).isDirectory())
      return statSync(right).isDirectory() && sameAssets(source, prior, name);
    if (!statSync(right).isFile()) return false;
    if (name === 'index.json') {
      const a = readJson(left);
      const b = readJson(right);
      return isDeepStrictEqual({ ...a, assets: null }, { ...b, assets: null });
    }
    return readFileSync(left).equals(readFileSync(right));
  });
};

/**
 * Builds the dated browser shell and publishes its declared ABI and assets pin.
 * @param {string} stage the staging root
 * @param {string} version client id
 * @param {string} assetsVersion immutable assets pin
 * @param {string} simVersion simulation release id
 * @param {string} [origin] external content base
 * @param {string} [index] checked external assets index
 */
const buildClient = (
  stage,
  version,
  assetsVersion,
  simVersion,
  origin,
  index
) => {
  // The client, built at `/client/<v>/` and pinned to this assets version and sim; other build variables pass through.
  const build = join(stage, 'client-build');
  run(
    'astro build',
    'pnpm',
    ['exec', 'astro', 'build', '--outDir', build],
    APP,
    {
      PUBLIC_ASSETS_BASE_URL: origin ?? '',
      PUBLIC_BOTZIN_ASSETS_BASE: origin ? `${origin}/assets` : undefined,
      PUBLIC_BOTZIN_ASSETS_VERSION: assetsVersion,
      PUBLIC_BOTZIN_CLIENT_BASE: undefined,
      PUBLIC_BOTZIN_CLIENT_VERSION: version,
      PUBLIC_BOTZIN_LOBBY_ASSETS_BASE: undefined,
      PUBLIC_BOTZIN_MENU_ASSETS: undefined,
      PUBLIC_BOTZIN_SIM_BASE: undefined,
      PUBLIC_BOTZIN_SIM_PAYLOAD_BASE: origin ? `${origin}/sim` : undefined,
      PUBLIC_BOTZIN_SIM_VERSION: simVersion
    }
  );
  release(stage, [
    'client',
    '--version',
    version,
    '--assets',
    assetsVersion,
    ...(index ? ['--assets-index', index] : []),
    '--frame',
    String(FRAME_LAYOUT),
    '--input',
    WRITABLE_INPUT_LAYOUTS.join(','),
    '--build',
    build
  ]);
  rmSync(build, { force: true, recursive: true });
};

const {
  assetsVersion: requestedAssets,
  baseAssets,
  out,
  previous,
  retainClients,
  simVersion,
  version
} = parseArguments(process.argv.slice(2));
console.log(`# stage-release ${version}`);
// A fresh, unique staging folder beside the output (one file system, so the swap is a rename), removed on every exit
// path until it becomes the output.
mkdirSync(dirname(out), { recursive: true });
let stage = mkdtempSync(join(dirname(out), `.${basename(out)}.staging-`));
process.on('exit', () => {
  if (stage !== '') rmSync(stage, { force: true, recursive: true });
});
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, () => process.exit(130));

const shellOnly = process.argv.includes('--shell-only');
let inventory = '';
let origin = '';
if (shellOnly) {
  const pin = JSON.parse(
    readFileSync(join(APP, 'content-origin.json'), 'utf8')
  );
  if (!process.env.PUBLIC_ASSETS_BASE_URL)
    fail(
      'set PUBLIC_ASSETS_BASE_URL to the HTTPS root of the exported content'
    );
  const source = new URL(process.env.PUBLIC_ASSETS_BASE_URL);
  if (
    source.protocol !== 'https:' ||
    source.username ||
    source.password ||
    source.search ||
    source.hash ||
    !DATED.test(pin.assets) ||
    !DATED.test(pin.sim)
  )
    fail('invalid external content pin');
  origin = source.href.replace(/\/+$/u, '');
  const metadata = mkdtempSync(join(WORK, 'content-metadata-'));
  process.on('exit', () => rmSync(metadata, { force: true, recursive: true }));
  /**
   * Downloads only an origin descriptor. Every game payload stays on its content host.
   * @param {string} path descriptor path below the static base
   * @returns {Promise<object>} the JSON metadata document
   */
  const document = async (path) => {
    const result = await globalThis.fetch(`${origin}/${path}`);
    if (!result.ok) fail(`content descriptor ${path}: HTTP ${result.status}`);
    return result.json();
  };
  const [index, manifest, entries] = await Promise.all([
    document(`assets/${pin.assets}/index.json`),
    document(`sim/${pin.sim}/release.json`),
    document(`offline/${pin.assets}/${pin.sim}.json`)
  ]);
  if (
    index.assets !== pin.assets ||
    manifest.sim !== pin.sim ||
    !Array.isArray(manifest.clients) ||
    manifest.abi?.frame !== FRAME_LAYOUT ||
    !WRITABLE_INPUT_LAYOUTS.includes(manifest.abi?.input)
  )
    fail('pinned origin descriptors or ABI do not match this client');
  inventory = join(metadata, 'content.json');
  writeJson(inventory, entries);
  const assetIndex = join(metadata, 'assets-index.json');
  writeJson(assetIndex, index);
  if (previous) {
    const stable = readJson(
      join(previous, 'client/channels/stable.json')
    ).client;
    const carried =
      retainClients === undefined
        ? undefined
        : [...new Set([...retainClients, stable])];
    for (const name of foldersToCarry(
      'client',
      readdirSync(join(previous, 'client')).filter((name) => DATED.test(name)),
      carried,
      []
    )) {
      if (name === version)
        fail(
          `client ${version} already published; restore its immutable shell archive`
        );
      cpSync(join(previous, 'client', name), join(stage, 'client', name), {
        recursive: true
      });
    }
    const sims = join(previous, 'sim');
    if (existsSync(sims))
      for (const name of readdirSync(sims).filter((name) => DATED.test(name))) {
        const file = join(sims, name, 'release.json');
        if (existsSync(file)) {
          mkdirSync(join(stage, 'sim', name), { recursive: true });
          copyFileSync(file, join(stage, 'sim', name, 'release.json'));
        }
      }
  }
  if (existsSync(join(stage, 'sim', version, 'release.json')))
    fail('sim version is already published');
  writeJson(join(stage, 'sim', version, 'release.json'), {
    ...manifest,
    clients: [version],
    payloadVersion: pin.sim,
    sim: version
  });
  release(stage, [
    'channel',
    '--kind',
    'sim',
    '--name',
    'stable',
    '--version',
    version
  ]);
  buildClient(stage, version, pin.assets, version, origin, assetIndex);
} else {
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
  // A pack derived from older content ships a release whose rules lag the build (2026-11-28: no drones); stop before it does.
  const staleMaps = staleContentMaps(
    sha256(
      readFileSync(join(ROOT, 'packages/game-schema/fixtures/content.mvp.json'))
    ),
    Object.fromEntries(
      simMaps.map((map) => [
        map,
        readJson(join(ROOT, 'work/sim/dev', map, 'manifest.json'))
      ])
    )
  );
  if (staleMaps.length > 0)
    fail(
      `work/sim/dev predates the committed content (${staleMaps.join('; ')}): re-derive it (sim-derive) and refresh ` +
        'originals/release/browser-inputs.tar.zst (docs/architecture/cloudflare.md)'
    );
  const base = existsSync(baseAssets) ? newestVersion(baseAssets) : undefined;
  if (base === undefined)
    fail(`no released assets version under ${baseAssets} (asset-pack push)`);

  // The assets version: the base version's bundles, the lobby's world pack and the game files, all in one folder.
  let assetsVersion = requestedAssets || version;
  const assetsFolder = join(stage, 'candidate-assets');
  let priorSim;
  let priorAssets;
  if (previous) {
    const stableClient = readJson(
      join(previous, 'client/channels/stable.json')
    ).client;
    priorSim = readJson(join(previous, 'sim/channels/stable.json')).sim;
    if (!DATED.test(stableClient) || !DATED.test(priorSim))
      fail('invalid previous stable channels');
    priorAssets = readJson(
      join(previous, 'client', stableClient, 'client.json')
    ).assets;
    if (
      !DATED.test(priorAssets) ||
      !existsSync(join(previous, 'assets', priorAssets, 'index.json'))
    )
      fail('invalid previous stable assets pin');
    /**
     * The dated folders of one kind in the previous release.
     * @param {string} kind - Subdirectory kind (`client` or `assets`).
     * @returns {string[]} Dated folder names present in the previous release.
     */
    const presentIn = (/** @type {string} */ kind) =>
      readdirSync(join(previous, kind), { withFileTypes: true })
        .filter((dir) => dir.isDirectory() && DATED.test(dir.name))
        .map((dir) => dir.name);
    // The previous stable client is always carried: the directory was asked before this build began, and rooms keep
    // opening on that client, in tabs that already run it, until the new one is live.
    const carried =
      retainClients === undefined
        ? undefined
        : [...new Set([...retainClients, stableClient])];
    // The assets each retained client pins, read from the previous release's own client.json.
    const pinnedAssets = foldersToCarry(
      'client',
      presentIn('client'),
      carried,
      []
    ).map((name) => {
      const pin = readJson(
        join(previous, 'client', name, 'client.json')
      ).assets;
      if (!DATED.test(pin))
        fail(`client ${name} pins an invalid assets version`);
      return pin;
    });
    for (const kind of ['client', 'sim', 'assets']) {
      for (const name of foldersToCarry(
        kind,
        presentIn(kind),
        carried,
        pinnedAssets
      ))
        cpSync(join(previous, kind, name), join(stage, kind, name), {
          recursive: true
        });
    }
    if (retainClients !== undefined)
      console.log(
        `RETAIN clients ${retainClients.join(', ') || '(none)'}; carried ${String(existsSync(join(stage, 'client')) ? readdirSync(join(stage, 'client')).length : 0)} older client(s)`
      );
    if (
      existsSync(join(stage, 'client', version)) ||
      existsSync(join(stage, 'sim', simVersion))
    )
      fail('client or sim version is already published');
  }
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
    assets: assetsVersion,
    bundles: Object.fromEntries(
      Object.entries(bundles).toSorted(([a], [b]) => a.localeCompare(b))
    )
  });

  // An explicit assets pin must match the candidate exactly. Otherwise reuse the stable client's pin when possible.
  const compareAssets = requestedAssets || priorAssets;
  // The prior stable's folder is read from `--previous` when pruning left it out of the stage, and copied in if reused.
  const compareSource = compareAssets
    ? [
        join(stage, 'assets', compareAssets),
        join(previous || stage, 'assets', compareAssets)
      ].find((path) => existsSync(path))
    : undefined;
  if (
    compareAssets &&
    compareSource !== undefined &&
    sameAssets(assetsFolder, compareSource)
  ) {
    assetsVersion = compareAssets;
    if (!existsSync(join(stage, 'assets', compareAssets)))
      cpSync(compareSource, join(stage, 'assets', compareAssets), {
        recursive: true
      });
    rmSync(assetsFolder, { recursive: true });
  } else {
    const target = join(stage, 'assets', assetsVersion);
    if (existsSync(target))
      fail(
        'assets ' +
          assetsVersion +
          ' is already published with different content'
      );
    mkdirSync(dirname(target), { recursive: true });
    renameSync(assetsFolder, target);
  }
  console.log(
    'VERSIONS client ' +
      version +
      ', assets ' +
      assetsVersion +
      ', sim ' +
      simVersion
  );

  // The sim: every derived map, listing this client as the one it was tested with.
  release(stage, [
    'sim',
    '--version',
    simVersion,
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
  if (priorSim) {
    // Read from `--previous`, the published original, whatever the stage kept (every sim is kept either way).
    const earlier = readJson(join(previous, 'sim', priorSim, 'release.json'));
    const manifest = join(stage, 'sim', simVersion, 'release.json');
    const current = readJson(manifest);
    if (
      isDeepStrictEqual(earlier.files, current.files) &&
      isDeepStrictEqual(earlier.abi, current.abi)
    )
      writeJson(manifest, {
        ...current,
        clients: [...new Set([...earlier.clients, version])]
      });
  }
  release(stage, [
    'channel',
    '--kind',
    'sim',
    '--name',
    'stable',
    '--version',
    simVersion
  ]);

  buildClient(stage, version, assetsVersion, simVersion);
}
release(stage, [
  'channel',
  '--kind',
  'client',
  '--name',
  'stable',
  '--version',
  version
]);
if (!shellOnly) release(stage, ['check']);

// The site's root serves the stable client's `/` page, as `tooling/release serve` does; its links are absolute.
copyFileSync(
  join(stage, 'client', version, 'index.html'),
  join(stage, 'index.html')
);
writeFileSync(join(stage, '_headers'), headers());
writeFileSync(join(stage, MARKER), `${JSON.stringify({ version })}\n`);
// Static hosts that read `.assetsignore` (Wrangler) leave the marker unpublished.
writeFileSync(join(stage, '.assetsignore'), `${MARKER}\n`);

if (shellOnly) {
  const args = [
    'run',
    '-q',
    '-p',
    'botzin-pwa-stage',
    '--',
    '--root',
    stage,
    '--content-index',
    inventory,
    '--content-base',
    origin
  ];
  run('seal external offline release', 'cargo', args, ROOT);
  run('verify external offline release', 'cargo', [...args, '--check'], ROOT);
}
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
