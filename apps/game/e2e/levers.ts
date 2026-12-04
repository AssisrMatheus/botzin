// T-137 oracle, browser part (ADR 0019 Decision 7, row L1). Levers are driven by `eval` console commands only, never
// by clicks (INV-LEVERS-002). Three parts:
//
//   `leverChecks` (a debug build or the dev server, `?debug`): list/toJSON read every lever; `set` writes and the
//   Inspector control shows the value (dev with `?match&debug&inspector` only); `setMany` applies and `diff` lists it;
//   an out-of-range `set` and a `setMany` with one bad entry are refused with nothing written; `reset` empties
//   `diff`; a `?levers=` URL applies a diff at load and ignores a bad entry; the page logs no errors.
//   `leverProductionChecks` (the production preview): `?debug&levers=...` leaves `window.botzin` undefined.
//   `leverBundleChecks` (Decision 4.3): the production `dist/` holds none of the marker strings, and the same grep on
//   the `--mode debug` output finds the registry marker (the positive control).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Browser } from './browser.ts';

/** One check's verdict. */
export type LeverCheck = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};

const BOOT_TIMEOUT_MS = 90_000;
const POLL_MS = 200;
const PANEL_SETTLE_MS = 3000;
/** Strings only the lever code and the debug handle hold; none may be in a production build (Decision 4.3). */
export const LEVER_STRINGS = [
  'botzin-levers-registry',
  'botzin-dev-inspector',
  'botzin-sandbox-controls',
  'threejs-inspector',
  'window.botzin',
  'botzin.levers',
  // T-219: the decal command (`debug/decal-commands.ts`).
  'botzin-decal-commands',
  // T-220: the live timer and listener registry and the planted leak (`debug/live-registry.ts`, `debug/planted-leak.ts`).
  'botzin-live-registry',
  'botzin-planted-leak',
  // T-552: the stutter capture (`debug/stutter-capture.ts`).
  'botzin-stutter-capture'
] as const;
/** The string only the registry module holds: the positive control. */
const REGISTRY_MARKER = 'botzin-levers-registry';
/** The string only the decal command holds (T-219): a second positive control. */
const DECAL_MARKER = 'botzin-decal-commands';
/**
 * The string only the live timer and listener registry holds (T-220): a third positive control. The planted leak
 * (`botzin-planted-leak`) is reached only through `scenes/match/world.ts`, which exists in dev only (spec: docs/specs/release/versions.md#static-release-staging), so a debug
 * build has none of it and only the production grep above covers it.
 */
const LIVE_MARKER = 'botzin-live-registry';
const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const DIST_DEBUG = fileURLToPath(new URL('../dist-debug/', import.meta.url));
const FRAMEWORK_BANNER =
  /\[vite\] (connecting|connected)|Download the React DevTools/;
const LEVERS = 'window.botzin.levers';
/** The Inspector, in page code (the dev panel's marker). */
const ROOT = "document.querySelector('[data-testid=botzin-dev-inspector]')";

/** Polls a page expression until it is truthy, or throws. */
const waitFor = async (browser: Browser, expression: string, what: string) => {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression)) {
      return;
    }

    await Bun.sleep(POLL_MS);
  }

  throw new Error(`timed out waiting for ${what}`);
};

/** The page expression for one Parameters row, found by its label. */
const rowOf = (label: string) =>
  `[...${ROOT}.querySelectorAll('.mini-panel-content .list-item-row')].find((row) => row.querySelector('span.value')?.textContent === ${JSON.stringify(label)})`;

/** What the panel control for one lever shows: the slider's, the checkbox's, the select's or the colour's value. */
const panelValue = (label: string, input: string) =>
  `(() => { const row = ${rowOf(label)}; const control = row?.querySelector(${JSON.stringify(input)}); return control === undefined || control === null ? null : (control.type === 'checkbox' ? control.checked : control.value); })()`;

/** Every file under `directory`, recursively. */
const filesUnder = (directory: string) =>
  existsSync(directory)
    ? readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => `${entry.parentPath}/${entry.name}`)
        .filter((file) => /\.(?:js|html|css)$/u.test(file))
    : [];

/** The built files under `directory` and which marker strings each holds. */
export const leverStringsIn = (directory: string) => {
  const files = filesUnder(directory);

  return {
    built: files.length,
    hits: files.flatMap((file) => {
      const text = readFileSync(file, 'utf8');

      return LEVER_STRINGS.filter((marker) => text.includes(marker)).map(
        (marker) => `${file.slice(directory.length)}: ${marker}`
      );
    })
  };
};

/** Decision 4.3: zero hits in the production build, and the registry marker found in the debug build. */
export const leverBundleChecks = (): LeverCheck[] => {
  const production = leverStringsIn(DIST);
  const debug = leverStringsIn(DIST_DEBUG);
  const control = debug.hits.filter((hit) => hit.endsWith(REGISTRY_MARKER));
  const decalControl = debug.hits.filter((hit) => hit.endsWith(DECAL_MARKER));
  const liveControl = debug.hits.filter((hit) => hit.endsWith(LIVE_MARKER));

  return [
    {
      detail: `${String(production.built)} production files, ${String(production.hits.length)} hits${production.hits.length > 0 ? `: ${production.hits.slice(0, 4).join(', ')}` : ''}`,
      name: 'production bundle holds no lever, registry, Inspector or window.botzin string',
      ok: production.built > 0 && production.hits.length === 0
    },
    {
      detail: `${String(debug.built)} debug files, registry marker in ${String(control.length)}`,
      name: 'positive control: the debug build holds the registry marker',
      ok: debug.built > 0 && control.length > 0
    },
    {
      detail: 'Sandbox operator panel in the debug bundle',
      name: 'positive control: the debug build contains the sandbox controls',
      ok: debug.hits.some((hit) => hit.endsWith('botzin-sandbox-controls'))
    },
    {
      detail: `${String(debug.built)} debug files, decal command marker in ${String(decalControl.length)}`,
      name: 'positive control: the debug build holds the decal command marker (T-219)',
      ok: debug.built > 0 && decalControl.length > 0
    },
    {
      detail: `${String(debug.built)} debug files, live registry marker in ${String(liveControl.length)}`,
      name: 'positive control: the debug build holds the live registry marker (T-220)',
      ok: debug.built > 0 && liveControl.length > 0
    }
  ];
};

/** The production preview: `?debug&levers=...` exposes nothing, and no registry loads. */
export const leverProductionChecks = async (
  browser: Browser,
  url: string
): Promise<LeverCheck[]> => {
  const levers = encodeURIComponent(JSON.stringify({ 'test.gain': 2 }));

  await browser.run(['open', `${url}?debug&levers=${levers}`]);
  await waitFor(
    browser,
    "document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'",
    'the production page'
  );

  const handle = await browser.evaluate<string>('typeof window.botzin');

  return [
    {
      detail: `typeof window.botzin = ${String(handle)}`,
      name: 'production preview at ?debug&levers= has no window.botzin',
      ok: handle === 'undefined'
    }
  ];
};

/**
 * The console-command checks against a page that serves levers. `panel` also checks the Inspector controls, which
 * needs the dev server at `?match&debug&inspector`.
 */
export const leverChecks = async (
  browser: Browser,
  url: string,
  { panel }: { panel: boolean }
): Promise<LeverCheck[]> => {
  const checks: LeverCheck[] = [];
  /** Records one check. */
  const record = (name: string, ok: boolean, detail: unknown) => {
    checks.push({ detail: JSON.stringify(detail), name, ok });
  };
  /** Evaluates a page expression; the page returns what the lever console documents, and a missing value fails the check that reads it. */
  const evaluate = async <T>(expression: string) =>
    (await browser.evaluate<T>(expression)) as T;
  const query = `${panel ? '?match&inspector&' : '?'}debug&clock=manual`;
  const seeded = encodeURIComponent(
    JSON.stringify({ 'test.bogus': 1, 'test.gain': 9, 'test.mode': 'square' })
  );
  const prefix = panel ? 'dev' : 'debug build';

  // The URL form first: a bad value and an unknown path are ignored, the valid entry is applied.
  await browser.run(['open', `${url}${query}&levers=${seeded}`]);
  await waitFor(
    browser,
    `window.botzin?.levers !== undefined`,
    'window.botzin.levers'
  );

  const loaded = await evaluate<Record<string, unknown>>(`${LEVERS}.diff()`);

  record(
    `${prefix}: ?levers= applies the valid entry, ignores the bad value and unknown path`,
    JSON.stringify(loaded) === JSON.stringify({ 'test.mode': 'square' }),
    loaded
  );

  await browser.run(['open', `${url}${query}`]);
  await waitFor(
    browser,
    `window.botzin?.levers !== undefined`,
    'window.botzin.levers'
  );

  if (panel) {
    await waitFor(
      browser,
      `${ROOT} !== null && ${rowOf('gain')} !== undefined`,
      'the lever panel'
    );
  }

  const listed = await evaluate<{ path: string; source: string }[]>(
    `${LEVERS}.list()`
  );
  const json = await evaluate<Record<string, Record<string, unknown>>>(
    `${LEVERS}.toJSON()`
  );

  // The registry also holds every real group (camera, effects, ...), so the test fixture is the `test.` subset, and
  // list() and toJSON() must agree on every path of the whole registry.
  const own = listed.filter((row) => row.path.startsWith('test.'));
  const listedPaths = new Set(listed.map((row) => row.path));
  const jsonPaths = new Set(
    Object.entries(json).flatMap(([group, keys]) =>
      Object.keys(keys).map((key) => `${group}.${key}`)
    )
  );

  record(
    `${prefix}: list() and toJSON() read every lever, with source`,
    own.length === 4 &&
      own.every((row) => row.source.endsWith('test-levers.ts')) &&
      json.test?.gain === 1 &&
      listedPaths.size === listed.length &&
      listedPaths.size === jsonPaths.size &&
      [...listedPaths].every((path) => jsonPaths.has(path)),
    {
      listed: listed.length,
      own: own.map((row) => row.path),
      toJSON: jsonPaths.size
    }
  );

  const set = await evaluate<unknown>(`${LEVERS}.set('test.gain', 2.5)`);
  const gain = await evaluate<number>(`${LEVERS}.get('test.gain')`);

  record(`${prefix}: set('test.gain', 2.5) through eval`, gain === 2.5, {
    gain,
    set
  });

  if (panel) {
    await Bun.sleep(PANEL_SETTLE_MS / 10);
    const shown = await evaluate<string>(
      panelValue('gain', 'input[type=range]')
    );

    record(
      `${prefix}: the Inspector slider shows the console-set value`,
      Number(shown) === 2.5,
      { shown }
    );
  }

  const many = await evaluate<unknown>(
    `${LEVERS}.setMany({ 'test.muted': true, 'test.tint': '#AA2200' })`
  );
  const diff = await evaluate<Record<string, unknown>>(`${LEVERS}.diff()`);

  record(
    `${prefix}: setMany applies every value; diff() lists them (copy-to-source payload)`,
    diff['test.muted'] === true &&
      diff['test.tint'] === '#aa2200' &&
      diff['test.gain'] === 2.5,
    { diff, many }
  );

  if (panel) {
    const checked = await evaluate<boolean>(
      panelValue('muted', 'input[type=checkbox]')
    );
    const colour = await evaluate<string>(
      panelValue('tint', 'input[type=color]')
    );

    record(
      `${prefix}: the Inspector checkbox and colour show the setMany values`,
      checked && colour === '#aa2200',
      { checked, colour }
    );
  }

  const refused = await evaluate<{ error?: string }>(
    `${LEVERS}.set('test.gain', 500)`
  );
  const unchanged = await evaluate<number>(`${LEVERS}.get('test.gain')`);

  record(
    `${prefix}: an out-of-range set is refused and nothing is written`,
    typeof refused.error === 'string' && unchanged === 2.5,
    { refused, unchanged }
  );

  const atomic = await evaluate<{ error?: string }>(
    `${LEVERS}.setMany({ 'test.gain': 3, 'test.mode': 'cubic' })`
  );
  const afterAtomic = await evaluate<number>(`${LEVERS}.get('test.gain')`);

  record(
    `${prefix}: setMany with one bad entry is refused whole`,
    typeof atomic.error === 'string' && afterAtomic === 2.5,
    { afterAtomic, atomic }
  );

  await evaluate(`${LEVERS}.reset()`);
  const reset = await evaluate<Record<string, unknown>>(`${LEVERS}.diff()`);

  record(
    `${prefix}: reset() empties diff()`,
    Object.keys(reset).length === 0,
    reset
  );

  if (panel) {
    await Bun.sleep(PANEL_SETTLE_MS / 10);
    const shown = await evaluate<string>(
      panelValue('gain', 'input[type=range]')
    );

    record(
      `${prefix}: the Inspector slider shows the default again after reset`,
      Number(shown) === 1,
      { shown }
    );
  }

  const errors = (await browser.run(['errors']))
    .split('\n')
    .filter((line) => line.trim() !== '' && !FRAMEWORK_BANNER.test(line));

  record(`${prefix}: the page logged no errors`, errors.length === 0, errors);

  return checks;
};
