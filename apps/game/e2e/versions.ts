// T-366 oracle, browser part: the active-match record reloads a page into the client its match requires
// (INV-RELEASE-002; versions.md, "Opening the game during a match"), against a local CDN served exactly as a CDN would
// be (`tooling/release serve`). Two release builds of this app (client versions `OLDER` and `NEWER`, the same assets
// pin) are published into a CDN root of their own under work/ (published folders never change, so the shared
// work/cdn keeps no test versions), with the assets version the builds pin copied from work/cdn. Every version here
// is the dated form `year-month-day-hour.min.sec` (T-395; versions.md, "The three versions"): the builds' client
// versions are dated, the pinned assets version is the newest dated one in work/cdn, and the release tool refuses a
// padded or semantic client version (case 1d).
//

//   1. both builds publish (`release client`), each folder serving its own client.json; a build with an empty version
//      and one with none declare `dev` and are built for the site root (`astro.config.mjs` `releaseBase`)
//   2. no record: the newer client stays where it was opened, shows no notice and boots
//   3. a record for the older client: opening the newer one lands on the older one, query and fragment kept
//   4. a record for a client that is not published: the page stays, clears the record and says why
//   5. a record for the page's own client and no room in the fragment: the page asks for the invite link
//   6. the same clients served from a CDN root without the pinned assets: the boot check stops the page with an error
//      status naming the assets version (versions.md, "When versions do not fit", first row)
//  6b. the same clients and assets, the newer client's served client.json declaring another client: the page stops with
//      an error status and boots no further (with these assets a page that went on would reach `ready`)
//   7. the same clients and assets served from a CDN root without `client/releases.json`: a record for the older client
//      keeps the newer page where it was opened, keeps the record and says the list could not be read (versions.md,
//      "Opening the game during a match", step 4; T-366 escalation, mutant #151)
//   8. a third build of the newer client for the client base `/game` and the assets base `/game-assets/`, served from a
//      CDN root of that layout: a record for the older client reloads it to `/game/<older>/`, query and fragment kept
//      (the bases come from the build's configuration, never a hard-coded path: versions.md, "Serving")
//  12. a CDN that serves every file cacheable for an hour (this harness's own server): after a boot that read a list
//      without the older client, the older client is published; the next boot reads the new list and reloads into it
//      (the list is fetched with `no-cache`, versions.md, "Serving")
//
// The newer client (the one that reads the list and reloads) is built with the default bases, the older one with the
// client base `/client/` (a trailing slash `astro.config.mjs` must trim; the release server refuses an empty path
// segment), and cases 2 and 3 require a page that boots (status `ready`), so a wrong default or an untrimmed base is
// seen (T-366 escalation 2).
//
// On the dev server (the match exists only there), over this run's own relay (`matchRecordChecks`):
//
//   9. a networked match writes the record on both pages: the room id and the `dev` versions, never the secret
//  10. when the opponent leaves, the page that stays clears the record
//  11. a local match writes no record
//
//
// On the dev server again, with a released sim served by `tooling/release serve` (this run's own copy of the sim folder
// published into work/t392/, reached through the dev server's `/sim/` proxy; T-392, owner answer Q2 of T-370):
//
//  13. `?match&sim=<version>` plays the released sim to tick N (every file hashed against its release.json first)
//  14. the same version with one byte of content.json changed in the copy stops at boot with an error naming
//      IntegrityError and the file, before tick 0 (the seam has no match)
//  15. a dev server whose assets index is broken stops the dev page at boot like a released one
//
//   bun run e2e/versions.ts [--only cdn|match|sim] [--browser PATH] [--keep] [--timeout <seconds>]
import { startRelay } from '@botzin/relay-transport/test-server';
import {
  createRoomCredentials,
  formatRoomFragment
} from '@botzin/transport/room-url';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { DatedVersion } from '../src/engine/versions/dated-version.ts';

import {
  compareVersions,
  parseVersion,
  VersionError
} from '../src/engine/versions/dated-version.ts';
import { createBrowser } from './browser.ts';
import { devCache } from './dev-cache.ts';
import { enterHarness, trackProcess } from './harness-lifecycle.ts';
import { GAME_PAGE, gamePageUrl } from './page-url.ts';

const APP = fileURLToPath(new URL('../', import.meta.url));
const ROOT = resolve(APP, '../..');
const WORK = resolve(ROOT, 'work/t-366');
const CDN = resolve(WORK, 'cdn');
/**
 * The assets version both builds pin: the newest one published in the shared local CDN, by its parsed numbers (never
 * as text; versions.md, "The three versions"), or `none` when there is none (the check then fails with a reason).
 */
function latestAssets(): string {
  const base = resolve(ROOT, 'work/cdn/assets');
  const names = existsSync(base) ? readdirSync(base) : [];
  let best: undefined | { name: string; version: DatedVersion };

  for (const name of names) {
    const version = parseVersion(name);

    if (
      !(version instanceof VersionError) &&
      (best === undefined || compareVersions(version, best.version) > 0)
    ) {
      best = { name, version };
    }
  }

  return best?.name ?? 'none';
}

const ASSETS = latestAssets();
const OLDER = '2026-11-17-22.5.9';
const NEWER = '2026-11-17-22.5.10';
/** The client version an env file sets (case 1b), and the build mode whose `.env.<mode>.local` the build reads. */
const ENV_CLIENT = '2026-11-17-22.5.3';
const ENV_MODE = 't366env';
const ADDRESS = '127.0.0.1:8766';
/** A second CDN root holding the same client folders and no assets, served beside the first. */
const BARE = resolve(WORK, 'cdn-noassets');
const BARE_ADDRESS = '127.0.0.1:8767';
/** A third CDN root holding the client folders and the assets but no published-client list, served beside the others. */
const NO_LIST = resolve(WORK, 'cdn-nolist');
const NO_LIST_ADDRESS = '127.0.0.1:8768';
/** A fourth CDN root whose clients live under another client base (`/game/<version>/`), served beside the others. */
const GAME = resolve(WORK, 'cdn-game');
const GAME_ADDRESS = '127.0.0.1:8769';
const GAME_BASE = '/game';
/** A fifth CDN root: the clients and assets, the newer client's client.json declaring another client (case 6b). */
const MISMATCH = resolve(WORK, 'cdn-mismatch');
const MISMATCH_ADDRESS = '127.0.0.1:8770';
const MISDECLARED = '2026-11-17-22.5.9';
/**
 * A sixth root, served by this harness as a misconfigured CDN would serve it: every file, the published-client list
 * included, cacheable for an hour (case 12). The page must read the list past the HTTP cache all the same.
 */
const CACHED = resolve(WORK, 'cdn-cached');
const CACHED_PORT = 8771;
/** The assets base of the `/game` build, with a trailing slash the assets join must trim. */
const GAME_ASSETS_BASE = '/game-assets/';
/** The record's key (`engine/versions/active-match.ts`). */
const RECORD_KEY = 'botzin.activeMatch';
const ROOM = 'a'.repeat(32);
const SECRET = 'b'.repeat(32);
/** How long a page may take to boot or reload. */
const WAIT_MS = 60_000;
/** How long a stopped page is watched for booting on anyway (a page boots in a few seconds here). */
const STAY_MS = 15_000;
const POLL_MS = 250;

/** Reads `--name value` from argv. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index > 0 ? process.argv[index + 1] : undefined;
};

/** One check's verdict. */
type Check = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};

/** Runs a command to completion with `env` added and the `unset` variables removed; returns its exit code and output. */
const run = (
  command: string,
  args: string[],
  env: Record<string, string> = {},
  cwd = ROOT,
  unset: string[] = []
) => {
  const merged = Object.fromEntries(
    Object.entries({ ...process.env, ...env }).filter(
      ([name]) => !unset.includes(name)
    )
  );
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

/** The release tool, built once (`tooling/release`). */
const release = (args: string[]) =>
  run('cargo', [
    'run',
    '-q',
    '-p',
    'botzin-release',
    '--',
    ...args,
    '--root',
    CDN
  ]);

/** The build variables a build may set; each build sets its own and removes the others, so the shell's cannot leak in. */
const BUILD_VARIABLES = [
  'PUBLIC_BOTZIN_ASSETS_BASE',
  'PUBLIC_BOTZIN_ASSETS_VERSION',
  'PUBLIC_BOTZIN_CLIENT_BASE',
  'PUBLIC_BOTZIN_CLIENT_VERSION'
];

/**
 * Each build's variables, by its folder label. The newer client, the one that reads the published list and reloads,
 * takes the default bases (`/client` in `astro.config.mjs` and `build-versions.ts` alike, `/assets`); the older one the
 * client base with a trailing slash (`astro.config.mjs` must trim it, or the page cannot boot: the release server
 * refuses an empty path segment); the `/game` build other client and assets bases, both with a trailing slash every join
 * trims, served from a CDN root of that layout (case 8), so a build that ignored a variable would be seen. The two
 * development builds (an empty version and none) must be `dev` at the site root (case 1).
 */
const BUILDS: Record<string, Record<string, string>> = {
  [`${NEWER}-game`]: {
    PUBLIC_BOTZIN_ASSETS_BASE: GAME_ASSETS_BASE,
    PUBLIC_BOTZIN_ASSETS_VERSION: ASSETS,
    PUBLIC_BOTZIN_CLIENT_BASE: `${GAME_BASE}/`,
    PUBLIC_BOTZIN_CLIENT_VERSION: NEWER
  },
  'dev-empty': {
    PUBLIC_BOTZIN_ASSETS_VERSION: '',
    PUBLIC_BOTZIN_CLIENT_VERSION: ''
  },
  'dev-unset': {},
  [NEWER]: {
    PUBLIC_BOTZIN_ASSETS_VERSION: ASSETS,
    PUBLIC_BOTZIN_CLIENT_VERSION: NEWER
  },
  [OLDER]: {
    PUBLIC_BOTZIN_ASSETS_VERSION: ASSETS,
    PUBLIC_BOTZIN_CLIENT_BASE: '/client/',
    PUBLIC_BOTZIN_CLIENT_VERSION: OLDER
  },
  // Case 1c: the newer client's variables, built with Astro's `--base` forced elsewhere.
  'wrong-base': {
    PUBLIC_BOTZIN_ASSETS_VERSION: ASSETS,
    PUBLIC_BOTZIN_CLIENT_VERSION: NEWER
  }
};

/** Builds this app with the variables of `label` into its own folder, with `extra` astro arguments. */
const build = (label: string, extra: string[] = []) => {
  const outDir = resolve(WORK, `build-${label}`);
  const env = BUILDS[label] ?? {};

  rmSync(outDir, { force: true, recursive: true });

  const built = run(
    'pnpm',
    ['exec', 'astro', 'build', '--outDir', outDir, ...extra],
    env,
    APP,
    BUILD_VARIABLES.filter((name) => !(name in env))
  );

  return { ...built, outDir };
};

/** The record a match on client `client` leaves on the device. */
const record = (client: string) =>
  JSON.stringify({
    format: 1,
    room: ROOM,
    versions: { assets: ASSETS, client, sim: 'dev' }
  });

/** Serves `root` on `port` as a misconfigured CDN would: every file cacheable for an hour (case 12). */
const serveCacheable = (root: string, port: number) =>
  Bun.serve({
    /** Answers a file under `root` (`index.html` for a folder), cacheable for an hour; 404 otherwise. */
    fetch: async (request) => {
      const path = decodeURIComponent(new URL(request.url).pathname);
      const file = Bun.file(
        resolve(root, `.${path.endsWith('/') ? `${path}index.html` : path}`)
      );

      return (await file.exists()) && resolve(root, `.${path}`).startsWith(root)
        ? new Response(file, {
            headers: { 'Cache-Control': 'public, max-age=3600' }
          })
        : new Response('not found', { status: 404 });
    },
    hostname: '127.0.0.1',
    port
  });

/** Serves a CDN root with the release tool on `address` (`tooling/release serve`), tracked for cleanup. */
const serve = (root: string, address: string) =>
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
        root,
        '--address',
        address
      ],
      { cwd: ROOT, stderr: 'inherit', stdout: 'inherit' }
    )
  );

/** Waits until the server on `address` answers `path` (by default its published-client list). */
const up = async (address: string, path = '/client/releases.json') => {
  const deadline = Date.now() + WAIT_MS;

  while (Date.now() < deadline) {
    const answer = await fetch(`http://${address}${path}`).catch(
      () => undefined
    );

    if (answer?.ok === true) return;

    await Bun.sleep(POLL_MS);
  }
};

/** Runs the checks against the served CDN. */
const versionChecks = async (launchArgs: string[]): Promise<Check[]> => {
  const checks: Check[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };
  const base = `http://${ADDRESS}`;
  const browser = createBrowser({ launchArgs });

  /** Polls a page expression until it is truthy, or gives up. */
  const waitFor = async (expression: string, ms = WAIT_MS) => {
    const deadline = Date.now() + ms;

    while (Date.now() < deadline) {
      if (
        (await browser.evaluate<unknown>(expression).catch(() => undefined)) ===
        true
      ) {
        return true;
      }

      await Bun.sleep(POLL_MS);
    }

    return false;
  };

  /** What the page is now: its path, query and fragment, the client its folder serves, the record and the notice. */
  const observe = () =>
    browser.evaluate<{
      client: string;
      hash: string;
      notice: string;
      path: string;
      record: null | string;
      search: string;
      status: string;
    }>(`(async () => ({
      client: await fetch('client.json', { cache: 'no-cache' })
        .then((response) => response.ok ? response.json().then((body) => body.client) : 'HTTP ' + response.status)
        .catch((error) => 'unreadable client.json: ' + error.message),
      hash: location.hash,
      notice: document.querySelector('[data-testid=versions-notice]')?.textContent ?? '',
      path: location.pathname,
      record: localStorage.getItem(${JSON.stringify(RECORD_KEY)}),
      search: location.search,
      status: document.querySelector('[data-testid=hud-status]')?.textContent ?? ''
    }))()`);

  /**
   * Opens the newer client with `stored` as the record (null for none), at `suffix` (query and fragment), on `origin`
   * (the main CDN root by default).
   */
  const openWith = async (
    stored: null | string,
    suffix: string,
    origin = base
  ) => {
    await browser.run(['open', `${origin}/client/${NEWER}/${GAME_PAGE}`]);
    // The setup page runs its own boot check: let it settle before the record is written, or under load it reads the
    // new record itself, clears it and shows the notice on the setup page, and the page under test finds no record
    // (case 12 failed so once with five runs side by side, T-366 attempt 6).
    await waitFor(settled);
    await browser.evaluate(
      stored === null
        ? `localStorage.removeItem(${JSON.stringify(RECORD_KEY)})`
        : `localStorage.setItem(${JSON.stringify(RECORD_KEY)}, ${JSON.stringify(stored)})`
    );
    await browser.run([
      'open',
      `${origin}/client/${NEWER}/${GAME_PAGE}${suffix}`
    ]);
  };

  /** Waits for the boot check to have settled on the page: a notice, a ready or failed status, or a reload. */
  const settled =
    "document.querySelector('[data-testid=versions-notice]') !== null || ['ready', 'error', 'unsupported'].includes(document.querySelector('[data-testid=hud-status]')?.textContent ?? '')";

  try {
    await browser.run(['set', 'viewport', '1280', '720']);

    // 2. No record.
    await openWith(null, '');
    await waitFor(settled);

    const plain = await observe();

    add(
      'versions: with no record the newer client stays where it was opened, shows no notice and boots',
      plain?.path === `/client/${NEWER}/${GAME_PAGE}` &&
        plain.client === NEWER &&
        plain.notice === '' &&
        plain.status === 'ready',
      JSON.stringify(plain)
    );

    // 3. A record for the older client.
    const suffix = `?scene=match#r=${ROOM}&s=${SECRET}`;

    await openWith(record(OLDER), suffix);

    const landed = await waitFor(
      `location.pathname === ${JSON.stringify(`/client/${OLDER}/${GAME_PAGE}`)}`
    );

    await waitFor(settled);

    const reloaded = await observe();

    add(
      'versions: a record for the older client lands the newer page on the older client, query and fragment kept',
      landed &&
        reloaded?.client === OLDER &&
        reloaded.search === '?scene=match' &&
        reloaded.hash === `#r=${ROOM}&s=${SECRET}`,
      JSON.stringify(reloaded)
    );
    add(
      'versions: the older client keeps the record, rejoins without a notice (its fragment carries the room) and boots',
      reloaded?.record === record(OLDER) &&
        reloaded.notice === '' &&
        reloaded.status === 'ready',
      JSON.stringify(reloaded)
    );

    // 4. A record for a client that is not published.
    await openWith(record('0.3.0-t366'), '');
    await waitFor(settled);

    const cleared = await observe();

    add(
      'versions: a record for an unpublished client is cleared and the page says why, staying on its own client',
      cleared?.path === `/client/${NEWER}/${GAME_PAGE}` &&
        cleared.record === null &&
        cleared.notice.includes('0.3.0-t366'),
      JSON.stringify(cleared)
    );

    // 5. A record for the page's own client, no room in the fragment.
    await openWith(record(NEWER), '');
    await waitFor(settled);

    const invite = await observe();

    add(
      "versions: a record for the page's own client without the room in the fragment asks for the invite link",
      invite?.path === `/client/${NEWER}/${GAME_PAGE}` &&
        invite.record === record(NEWER) &&
        invite.notice.includes('invite link'),
      JSON.stringify(invite)
    );

    // 6. The newer client served without its pinned assets index (another origin: its own storage, no record).
    await browser.run([
      'open',
      `http://${BARE_ADDRESS}/client/${NEWER}/${GAME_PAGE}`
    ]);
    await waitFor(settled);

    const broken = await browser.evaluate<{ overlay: string; status: string }>(
      "({ overlay: document.querySelector('[data-testid=hud-overlay]')?.textContent ?? '', status: document.querySelector('[data-testid=hud-status]')?.textContent ?? '' })"
    );

    add(
      'versions: a released client whose pinned assets index is missing stops with an error status naming the assets',
      broken?.status === 'error' && broken.overlay.includes(ASSETS),
      JSON.stringify(broken)
    );

    // 6b. The newer client whose served client.json declares another client, with the assets present: the boot check
    // stops the page, which then stays stopped (a page that booted on would reach `ready` with these assets).
    await browser.run([
      'open',
      `http://${MISMATCH_ADDRESS}/client/${NEWER}/${GAME_PAGE}`
    ]);
    await waitFor(settled);

    const refused = await browser.evaluate<{ overlay: string; status: string }>(
      "({ overlay: document.querySelector('[data-testid=hud-overlay]')?.textContent ?? '', status: document.querySelector('[data-testid=hud-status]')?.textContent ?? '' })"
    );
    const bootedOn = await waitFor(
      "document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'",
      STAY_MS
    );

    add(
      'versions: a released client whose served client.json declares another client stops with an error status and boots no further',
      refused?.status === 'error' &&
        refused.overlay.includes(
          `client.json declares client ${MISDECLARED}`
        ) &&
        !bootedOn,
      JSON.stringify({ bootedOn, refused })
    );

    // 7. A record for the older client while the published-client list cannot be read (a third origin: its own storage).
    await openWith(record(OLDER), suffix, `http://${NO_LIST_ADDRESS}`);
    await waitFor(settled);

    const unlisted = await observe();

    add(
      'versions: a record for the older client while the published list cannot be read keeps the newer page and the record, and says the list could not be read',
      unlisted?.path === `/client/${NEWER}/${GAME_PAGE}` &&
        unlisted.client === NEWER &&
        unlisted.search === '?scene=match' &&
        unlisted.hash === `#r=${ROOM}&s=${SECRET}` &&
        unlisted.record === record(OLDER) &&
        unlisted.notice.includes('could not be read') &&
        unlisted.notice.includes(OLDER),
      JSON.stringify(unlisted)
    );

    // 8. Another client base: a build for `/game` (a fourth origin) reads the list and reloads under its own base.
    const gameOrigin = `http://${GAME_ADDRESS}`;

    await browser.run([
      'open',
      `${gameOrigin}${GAME_BASE}/${NEWER}/${GAME_PAGE}`
    ]);
    await browser.evaluate(
      `localStorage.setItem(${JSON.stringify(RECORD_KEY)}, ${JSON.stringify(record(OLDER))})`
    );
    await browser.run([
      'open',
      `${gameOrigin}${GAME_BASE}/${NEWER}/${GAME_PAGE}${suffix}`
    ]);

    const based = await waitFor(
      `location.pathname === ${JSON.stringify(`${GAME_BASE}/${OLDER}/${GAME_PAGE}`)}`
    );
    const moved = await observe();

    add(
      'versions: a build for another client base reads that base and reloads under it, query and fragment kept',
      based &&
        moved?.client === OLDER &&
        moved.search === '?scene=match' &&
        moved.hash === `#r=${ROOM}&s=${SECRET}`,
      JSON.stringify(moved)
    );

    // 12. A CDN that lets the list be cached: the list first lacks the older client (the record is cleared), then the
    // older client is published; the next boot must read the new list, not the cached one, and reload into it.
    const cachedOrigin = `http://127.0.0.1:${String(CACHED_PORT)}`;

    writeFileSync(
      resolve(CACHED, 'client/releases.json'),
      JSON.stringify({ clients: [NEWER], format: 1 })
    );
    await openWith(record(OLDER), suffix, cachedOrigin);
    await waitFor(settled);

    const before = await observe();

    writeFileSync(
      resolve(CACHED, 'client/releases.json'),
      JSON.stringify({ clients: [OLDER, NEWER], format: 1 })
    );
    await openWith(record(OLDER), suffix, cachedOrigin);

    const fresh = await waitFor(
      `location.pathname === ${JSON.stringify(`/client/${OLDER}/${GAME_PAGE}`)}`
    );
    const after = await observe();

    add(
      'versions: the published list is read past the HTTP cache: a client published since the last boot is found',
      before?.record === null &&
        before.notice.includes('no longer published') &&
        fresh &&
        after?.client === OLDER,
      JSON.stringify({ after, before })
    );
  } finally {
    await browser.run(['close']).catch(() => undefined);
  }

  return checks;
};

/** Holds a free port long enough to read its number. */
const freePort = () => {
  const server = Bun.serve({
    /** Answers nothing; the server only holds the port while it is read. */
    fetch: () => new Response(),
    port: 0
  });
  const { port } = server;

  void server.stop(true);

  return port;
};

/** How long two dev pages may take to boot and meet over the relay. */
const MATCH_WAIT_MS = 120_000;

/** What a match page holds: its net status, its HUD status and the active-match record. */
type MatchPage = {
  readonly hud: string;
  readonly net: string;
  readonly record: null | string;
};

/**
 * 9 to 11. The record a networked match leaves on the device (versions.md, "Carrying the versions"), on the dev server
 * (the match exists only there, spec: docs/specs/release/versions.md#static-release-staging) over this run's own relay: written when the opponent joins, holding
 * the room id and the `dev` versions and never the room secret (INV-NET-003); cleared when the opponent leaves; never
 * written by a local match. A stopped match (a sim error) and a game over are not reached here: a desync is only a stat
 * (`packages/sim/src/net/session.rs`, `compare`), and a played match takes minutes (the MVP oracle).
 */
// spec: docs/specs/release/versions.md#carrying-the-versions
const matchRecordChecks = async (launchArgs: string[]): Promise<Check[]> => {
  const checks: Check[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };
  const relay = await startRelay();
  const port = freePort();
  const cache = devCache(port);
  const server = trackProcess(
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
        env: {
          ...process.env,
          ASTRO_TELEMETRY_DISABLED: '1',
          ...cache.env,
          // The dev server is `dev` whatever versions the build is given (versions.md, "When versions do not fit"): an
          // assets pin and a client version here must not reach the record, and the dev server stays at the root
          // (`astro.config.mjs` `releaseBase`: always `/` under `astro dev`).
          PUBLIC_BOTZIN_ASSETS_VERSION: ASSETS,
          PUBLIC_BOTZIN_CLIENT_VERSION: NEWER,
          PUBLIC_BOTZIN_ICE_MODE: '',
          PUBLIC_BOTZIN_RELAY_ALLOWLIST: '',
          PUBLIC_BOTZIN_RELAY_URL: relay.url,
          PUBLIC_BOTZIN_TURN_SERVERS: ''
        },
        stderr: 'pipe',
        stdout: 'pipe'
      }
    )
  );
  const url = gamePageUrl(port);
  const opened: ReturnType<typeof createBrowser>[] = [];

  /** Opens a page in a browser of its own (its own storage). */
  const open = async (address: string) => {
    const browser = createBrowser({ launchArgs });

    opened.push(browser);
    await browser.run(['set', 'viewport', '960', '540']);
    await browser.run(['open', address]);

    return browser;
  };

  /** Polls a page expression until it is truthy, or gives up. */
  const until = async (
    browser: ReturnType<typeof createBrowser>,
    expression: string,
    ms = MATCH_WAIT_MS
  ) => {
    const deadline = Date.now() + ms;

    while (Date.now() < deadline) {
      if (
        (await browser.evaluate<unknown>(expression).catch(() => undefined)) ===
        true
      ) {
        return true;
      }

      await Bun.sleep(POLL_MS);
    }

    return false;
  };

  /** The page's net status, HUD status and record. */
  const read = async (browser: ReturnType<typeof createBrowser>) =>
    browser.evaluate<MatchPage>(
      `({ hud: document.querySelector('[data-testid=hud-status]')?.textContent ?? '', net: window.botzin?.net?.status?.() ?? '', record: localStorage.getItem(${JSON.stringify(RECORD_KEY)}) })`
    );

  /** A match link for a fresh room over this run's relay, with `extra` query parameters. */
  const matchLink = (extra = '') => {
    const credentials = createRoomCredentials();

    return {
      credentials,
      link: `${url}?match&debug&relay=${encodeURIComponent(relay.url)}${extra}${formatRoomFragment(credentials)}`
    };
  };

  try {
    const deadline = Date.now() + MATCH_WAIT_MS;

    while (Date.now() < deadline) {
      if ((await fetch(url).catch(() => undefined))?.ok === true) break;

      await Bun.sleep(POLL_MS);
    }

    // 9 and 10. Both pages meet: each writes the record; then one leaves and the other clears it.
    const meeting = matchLink();
    const pair = await Promise.all([open(meeting.link), open(meeting.link)]);
    const [host, guest] = pair;

    const met = (
      await Promise.all(
        pair.map((browser) =>
          until(browser, "window.botzin?.net?.status?.() === 'playing'")
        )
      )
    ).every(Boolean);
    const written = await Promise.all(pair.map(read));
    const want = {
      format: 1,
      room: meeting.credentials.roomId,
      versions: { assets: 'dev', client: 'dev', sim: 'dev' }
    };

    add(
      'versions: a networked match writes the record on both pages: the room id and the dev versions, never the secret',
      met &&
        written.every(
          (page) =>
            page?.record !== null &&
            page?.record !== undefined &&
            Bun.deepEquals(JSON.parse(page.record), want, true) &&
            !page.record.includes(meeting.credentials.secret)
        ),
      JSON.stringify({ met, written })
    );

    await guest.run(['close']).catch(() => undefined);

    const leftCleared = await until(
      host,
      `window.botzin?.net?.status?.() === 'left' && localStorage.getItem(${JSON.stringify(RECORD_KEY)}) === null`
    );

    add(
      'versions: when the opponent leaves, the page that stays clears the record',
      leftCleared,
      JSON.stringify(await read(host))
    );
    await host.run(['close']).catch(() => undefined);

    // 11. A local match (no room in the fragment) writes no record.
    const local = await open(`${url}?match&debug`);
    const ready = await until(
      local,
      "document.querySelector('[data-testid=hud-status]')?.textContent === 'ready' && window.botzin?.net?.status?.() === 'local'"
    );
    const alone = await read(local);

    add(
      'versions: a local match writes no record',
      ready && alone?.record === null,
      JSON.stringify(alone)
    );
  } finally {
    for (const browser of opened) {
      await browser.run(['close']).catch(() => undefined);
    }

    server.kill();
    cache.remove();
    relay.stop();
  }

  return checks;
};

/** The released sim this run copies: the newest sim folder of the shared local CDN, by its parsed numbers. */
function latestSim(): string {
  const base = resolve(ROOT, 'work/cdn/sim');
  let best: undefined | { name: string; version: DatedVersion };

  for (const name of existsSync(base) ? readdirSync(base) : []) {
    const version = parseVersion(name);

    if (
      !(version instanceof VersionError) &&
      (best === undefined || compareVersions(version, best.version) > 0)
    ) {
      best = { name, version };
    }
  }

  return best?.name ?? 'none';
}

/** This run's own sim CDN root, its server's address, and the copy whose content.json has one byte changed. */
const SIM_ROOT = resolve(ROOT, 'work/t392/cdn');
const SIM_ADDRESS = '127.0.0.1:8772';
const BAD_SIM = '2026-11-18-23.59.59';
/** Ticks the released sim must reach (the match runs on a manual clock, the harness advances it). */
const SIM_TICKS = 60;

/**
 * Cases 13 to 15. A copy of the newest released sim folder is published into `work/t392/cdn/sim/` beside a corrupted
 * copy (one byte of content.json changed; its release.json names the copy but keeps the original hashes), served by the
 * release tool; the dev server proxies `/sim/` to it. The real CDN folders are never written.
 */
// spec: docs/specs/release/versions.md#integrity
async function simChecks(launchArgs: string[]): Promise<Check[]> {
  const checks: Check[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };
  const good = latestSim();
  const from = resolve(ROOT, 'work/cdn/sim', good);

  rmSync(SIM_ROOT, { force: true, recursive: true });
  mkdirSync(resolve(SIM_ROOT, 'sim'), { recursive: true });
  cpSync(from, resolve(SIM_ROOT, 'sim', good), { recursive: true });
  cpSync(from, resolve(SIM_ROOT, 'sim', BAD_SIM), { recursive: true });

  const badContent = resolve(SIM_ROOT, 'sim', BAD_SIM, 'content.json');
  const bytes = readFileSync(badContent);

  bytes[bytes.length - 2] = (bytes[bytes.length - 2] ?? 0) ^ 1;
  writeFileSync(badContent, bytes);

  const badRelease = resolve(SIM_ROOT, 'sim', BAD_SIM, 'release.json');

  writeFileSync(
    badRelease,
    readFileSync(badRelease, 'utf8').replace(good, BAD_SIM)
  );

  const cdn = serve(SIM_ROOT, SIM_ADDRESS);

  await up(SIM_ADDRESS, `/sim/${good}/release.json`);

  /** Starts a dev server on a fresh port whose `/sim/` proxy reaches the copy; `broken` breaks its assets index. */
  const startDev = (broken: boolean) => {
    const port = freePort();
    const cache = devCache(port);
    const server = trackProcess(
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
          env: {
            ...process.env,
            ASTRO_TELEMETRY_DISABLED: '1',
            ...cache.env,
            BOTZIN_SIM_CDN: `http://${SIM_ADDRESS}`,
            ...(broken ? { BOTZIN_E2E_BREAK_DEV_INDEX: '1' } : {})
          },
          stderr: 'pipe',
          stdout: 'pipe'
        }
      )
    );

    return { cache, port, server };
  };
  const opened: ReturnType<typeof createBrowser>[] = [];
  const servers: ReturnType<typeof startDev>[] = [];

  /** Opens `address` in a browser of its own and polls `expression` until it is truthy or the time is up. */
  const visit = async (address: string, expression: string) => {
    const browser = createBrowser({ launchArgs });

    opened.push(browser);
    await browser.run(['set', 'viewport', '960', '540']);
    await browser.run(['open', address]);

    const deadline = Date.now() + MATCH_WAIT_MS;

    while (Date.now() < deadline) {
      if (
        (await browser.evaluate<unknown>(expression).catch(() => undefined)) ===
        true
      ) {
        return { browser, reached: true };
      }

      await Bun.sleep(POLL_MS);
    }

    return { browser, reached: false };
  };
  /** The page's HUD status, overlay text and match tick, for a verdict's detail. */
  const state = (browser: ReturnType<typeof createBrowser>) =>
    browser.evaluate<unknown>(
      `({ overlay: document.querySelector('[data-testid=hud-overlay]')?.textContent ?? '', status: document.querySelector('[data-testid=hud-status]')?.textContent ?? '', tick: window.botzin?.match?.snapshot?.().tick ?? null })`
    );

  try {
    const dev = startDev(false);

    servers.push(dev);

    const url = gamePageUrl(dev.port);
    const deadline = Date.now() + MATCH_WAIT_MS;

    while (Date.now() < deadline) {
      if ((await fetch(url).catch(() => undefined))?.ok === true) break;

      await Bun.sleep(POLL_MS);
    }

    // 13. The released sim plays to tick N.
    const played = await visit(
      `${url}?match&debug&clock=manual&sim=${good}`,
      "document.querySelector('[data-testid=hud-status]')?.textContent === 'ready' && window.botzin?.match !== undefined"
    );

    await played.browser
      .evaluate(
        `(() => { for (let i = 0; i < ${String(SIM_TICKS * 40)} && window.botzin.match.snapshot().tick < ${String(SIM_TICKS)}; i += 1) window.botzin.match.advance(50); })()`
      )
      .catch(() => undefined);

    const ticked = await state(played.browser);

    add(
      `versions: the match plays the released sim ${good} from the release server to tick ${String(SIM_TICKS)}`,
      played.reached &&
        ((ticked as undefined | { tick: null | number })?.tick ?? 0) >=
          SIM_TICKS,
      JSON.stringify(ticked)
    );

    // 14. One byte of content.json changed: IntegrityError before tick 0.
    const refused = await visit(
      `${url}?match&debug&clock=manual&sim=${BAD_SIM}`,
      "document.querySelector('[data-testid=hud-status]')?.textContent === 'error'"
    );
    const stopped = await state(refused.browser);
    const stoppedState = stopped as { overlay: string; tick: null | number };

    add(
      'versions: a released sim with one byte of content.json changed stops with IntegrityError naming the file, before tick 0',
      refused.reached &&
        stoppedState.overlay.includes('IntegrityError') &&
        stoppedState.overlay.includes('content.json') &&
        stoppedState.tick === null,
      JSON.stringify(stopped)
    );

    // 15. A broken dev assets index stops the dev page at boot.
    const broken = startDev(true);

    servers.push(broken);

    const brokenUrl = gamePageUrl(broken.port);
    const wait = Date.now() + MATCH_WAIT_MS;

    while (Date.now() < wait) {
      if ((await fetch(brokenUrl).catch(() => undefined))?.ok === true) break;

      await Bun.sleep(POLL_MS);
    }

    const bootStop = await visit(
      `${brokenUrl}?match&debug`,
      "document.querySelector('[data-testid=hud-status]')?.textContent === 'error'"
    );
    const bootState = await state(bootStop.browser);

    add(
      'versions: a dev page with a broken /__dev/assets/dev/index.json stops at boot and starts no match',
      bootStop.reached &&
        (
          bootState as { overlay: string; tick: null | number }
        ).overlay.includes('dev assets index') &&
        (bootState as { tick: null | number }).tick === null,
      JSON.stringify(bootState)
    );
  } finally {
    for (const browser of opened) {
      await browser.run(['close']).catch(() => undefined);
    }

    for (const running of servers) {
      running.server.kill();
      running.cache.remove();
    }

    cdn.kill();
    rmSync(SIM_ROOT, { force: true, recursive: true });
  }

  return checks;
}

if (import.meta.main) {
  await enterHarness('versions', 900);

  const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;
  const launchArgs =
    executablePath === undefined ? [] : ['--executable-path', executablePath];
  /** `--only cdn` runs cases 1 to 8, `--only match` cases 9 to 11; both by default. */
  const only = arg('only');
  const checks = [
    ...(only === 'match' || only === 'sim' ? [] : await cdnChecks(launchArgs)),
    ...(only === 'cdn' || only === 'sim'
      ? []
      : await matchRecordChecks(launchArgs)),
    ...(only === 'cdn' || only === 'match' ? [] : await simChecks(launchArgs))
  ];

  for (const check of checks) {
    console.log(`${check.ok ? 'PASS' : 'FAIL'} ${check.name}: ${check.detail}`);
  }

  const ok = checks.length > 2 && checks.every((check) => check.ok);

  console.log(
    `${ok ? 'PASS' : 'FAIL'} versions ${String(checks.length)} checks`
  );

  if (!process.argv.includes('--keep')) {
    rmSync(resolve(WORK, `build-${OLDER}`), { force: true, recursive: true });
    rmSync(resolve(WORK, `build-${NEWER}`), { force: true, recursive: true });
    rmSync(resolve(WORK, `build-${NEWER}-game`), {
      force: true,
      recursive: true
    });
  }

  process.exitCode = ok ? 0 : 1;
}

/** Cases 1 to 8: the release builds published into local CDN roots and opened from them. */
async function cdnChecks(launchArgs: string[]): Promise<Check[]> {
  const checks: Check[] = [];

  rmSync(CDN, { force: true, recursive: true });
  mkdirSync(resolve(CDN, 'assets'), { recursive: true });

  const assets = resolve(ROOT, 'work/cdn/assets', ASSETS);

  if (!existsSync(assets)) {
    return [
      {
        detail: 'run the T-363 bundle step',
        name: `versions: the pinned assets ${ASSETS} are in work/cdn`,
        ok: false
      }
    ];
  }

  cpSync(assets, resolve(CDN, 'assets', ASSETS), { recursive: true });

  // 1. Two builds, published.
  for (const version of [OLDER, NEWER]) {
    const built = build(version);
    const published =
      built.code === 0
        ? release([
            'client',
            '--version',
            version,
            '--assets',
            ASSETS,
            '--frame',
            '2',
            '--input',
            '1',
            '--build',
            built.outDir
          ])
        : built;

    checks.push({
      detail: published.output.trim().split('\n').slice(-2).join(' | '),
      name: `versions: client ${version} builds and publishes`,
      ok: published.code === 0
    });
  }

  // 1. A build with an empty version and one with none are the development build, `dev` at the site root.
  for (const label of ['dev-empty', 'dev-unset']) {
    const built = build(label);
    const declared =
      built.code === 0
        ? readFileSync(resolve(built.outDir, 'client.json'), 'utf8')
        : '';
    const page =
      built.code === 0
        ? readFileSync(resolve(built.outDir, 'index.html'), 'utf8')
        : '';

    checks.push({
      detail: `${declared} | root assets ${String(page.includes('"/_astro/'))}`,
      name: `versions: a build with ${label === 'dev-empty' ? 'an empty' : 'no'} version declares dev and is served at the root`,
      ok:
        built.code === 0 &&
        declared.includes('"assets":"dev","client":"dev"') &&
        page.includes('"/_astro/') &&
        !page.includes('/client/')
    });
    rmSync(built.outDir, { force: true, recursive: true });
  }

  // 1b. Versions set in an env file reach the base as well as the declaration (T-366 Validation 4, FAIL 1: the config
  // once read only `process.env`, so a version in `.env.local` was declared while the page was built at the root and
  // never booted). The build reads `.env.<mode>.local` for its mode; the file is written here and removed after, so a
  // developer's own `.env.local` is never touched.
  const envFile = resolve(APP, `.env.${ENV_MODE}.local`);

  writeFileSync(
    envFile,
    `PUBLIC_BOTZIN_CLIENT_VERSION=${ENV_CLIENT}\nPUBLIC_BOTZIN_ASSETS_VERSION=${ASSETS}\n`
  );

  try {
    // Both command-line forms name the mode: `--mode <m>` and `--mode=<m>` (T-366 Validation 5: only the first was read).
    for (const [label, extra] of [
      ['envfile', ['--mode', ENV_MODE]],
      ['envfile-eq', [`--mode=${ENV_MODE}`]]
    ] as const) {
      const built = build(label, [...extra]);
      const declared =
        built.code === 0
          ? readFileSync(resolve(built.outDir, 'client.json'), 'utf8')
          : '';
      const page =
        built.code === 0
          ? readFileSync(resolve(built.outDir, 'index.html'), 'utf8')
          : '';

      checks.push({
        detail: `${declared} | base assets ${String(page.includes(`"/client/${ENV_CLIENT}/_astro/`))}`,
        name: `versions: versions set in an env file reach both the declaration and the base (${extra.join(' ')})`,
        ok:
          built.code === 0 &&
          declared.includes(`"client":"${ENV_CLIENT}"`) &&
          page.includes(`"/client/${ENV_CLIENT}/_astro/`) &&
          !page.includes('"/_astro/')
      });
      rmSync(built.outDir, { force: true, recursive: true });
    }
  } finally {
    rmSync(envFile, { force: true });
  }

  // 1d. The release tool refuses a version with zero padding, and a semantic version, before it writes anything
  // (versions.md, "The three versions").
  for (const refused of ['2026-11-17-22.05.0', '0.4.2']) {
    const published = release([
      'client',
      '--version',
      refused,
      '--assets',
      ASSETS,
      '--frame',
      '2',
      '--input',
      '1',
      '--build',
      resolve(WORK, `build-${NEWER}`)
    ]);

    checks.push({
      detail: published.output.trim().split('\n').slice(-1).join(''),
      name: `versions: the release tool refuses the client version ${refused}`,
      ok:
        published.code !== 0 &&
        published.output.includes(`invalid client version: ${refused}`)
    });
  }

  // 1c. A release build whose base does not fit its declaration fails at build time, naming the mismatch, rather
  // than publish a page that loads its scripts from the wrong folder (`pages/client.json.ts`, `baseMismatch`).
  const misbased = build('wrong-base', ['--base', '/wrong/']);

  checks.push({
    detail: misbased.output
      .trim()
      .split('\n')
      .filter((line) => line.includes('client.json'))
      .slice(-1)
      .join(''),
    name: 'versions: a release build whose base does not fit its declaration fails at build time',
    ok:
      misbased.code !== 0 &&
      misbased.output.includes(
        `client ${NEWER} is built at /wrong/, but is served at /client/${NEWER}/`
      )
  });
  rmSync(misbased.outDir, { force: true, recursive: true });

  if (checks.every((check) => check.ok)) {
    rmSync(BARE, { force: true, recursive: true });
    mkdirSync(BARE, { recursive: true });
    cpSync(resolve(CDN, 'client'), resolve(BARE, 'client'), {
      recursive: true
    });
    rmSync(NO_LIST, { force: true, recursive: true });
    mkdirSync(NO_LIST, { recursive: true });
    cpSync(resolve(CDN, 'client'), resolve(NO_LIST, 'client'), {
      recursive: true
    });
    cpSync(resolve(CDN, 'assets'), resolve(NO_LIST, 'assets'), {
      recursive: true
    });
    rmSync(resolve(NO_LIST, 'client/releases.json'));

    // 8. The `/game` layout: the third build as the newer client, the published older folder and list, the assets.
    const game = build(`${NEWER}-game`);

    checks.push({
      detail: game.output.trim().split('\n').slice(-2).join(' | '),
      name: `versions: client ${NEWER} builds for the client base ${GAME_BASE}`,
      ok: game.code === 0
    });
    rmSync(GAME, { force: true, recursive: true });
    mkdirSync(resolve(GAME, 'game'), { recursive: true });
    cpSync(game.outDir, resolve(GAME, 'game', NEWER), { recursive: true });
    cpSync(resolve(CDN, 'client', OLDER), resolve(GAME, 'game', OLDER), {
      recursive: true
    });
    cpSync(
      resolve(CDN, 'client/releases.json'),
      resolve(GAME, 'game/releases.json')
    );
    // The assets only under the `/game` build's own assets base: a build that read `/assets` would find none.
    cpSync(resolve(CDN, 'assets'), resolve(GAME, 'game-assets'), {
      recursive: true
    });

    // 6b. The clients and assets, the newer client's served declaration naming another client (a test copy: the
    // published folders under the main root are never changed).
    for (const root of [MISMATCH, CACHED]) {
      rmSync(root, { force: true, recursive: true });
      mkdirSync(root, { recursive: true });
      cpSync(resolve(CDN, 'client'), resolve(root, 'client'), {
        recursive: true
      });
      cpSync(resolve(CDN, 'assets'), resolve(root, 'assets'), {
        recursive: true
      });
    }

    const declared = resolve(MISMATCH, 'client', NEWER, 'client.json');

    writeFileSync(
      declared,
      JSON.stringify({
        ...(JSON.parse(readFileSync(declared, 'utf8')) as object),
        client: MISDECLARED
      })
    );

    const servers = [
      serve(CDN, ADDRESS),
      serve(BARE, BARE_ADDRESS),
      serve(NO_LIST, NO_LIST_ADDRESS),
      serve(GAME, GAME_ADDRESS),
      serve(MISMATCH, MISMATCH_ADDRESS)
    ];
    // 12. The cacheable CDN, served by this harness.
    const cached = serveCacheable(CACHED, CACHED_PORT);

    try {
      await Promise.all([
        up(ADDRESS),
        up(BARE_ADDRESS),
        up(NO_LIST_ADDRESS, `/client/${NEWER}/client.json`),
        up(GAME_ADDRESS, `${GAME_BASE}/releases.json`),
        up(MISMATCH_ADDRESS)
      ]);
      checks.push(...(await versionChecks(launchArgs)));
    } finally {
      for (const server of servers) server.kill();

      void cached.stop(true);
    }
  }

  return checks;
}
