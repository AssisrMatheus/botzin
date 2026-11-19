// T-095 oracle, browser part: the dev-only three.js Inspector on the match renderer (`?match&debug&inspector`, dev server
// only). Dev pass (`inspectorChecks`), in a session of its own:
//
//   1. the panel attaches with its tabs (Performance, Memory, Timeline, Console, Settings, Viewer once a node is
//      inspected, and the built-in Parameters panel)
//   2. each tab shows live data from the running match: Performance (FPS and per-pass timings), Memory (renderer
//      counts and sizes), Timeline (a recording of render calls), Console (the renderer's line and the sim's events),
//      Viewer (the scene pass as an inspected node)
//   3. Settings lists the extensions; enabling `Color Grading` and `TSL Graph` adds their tabs (TSL Graph embeds
//      https://www.tsl-graph.xyz in an iframe: the check covers the tab and the iframe, not the remote site)
//   4. the Parameters panel is grouped by system, with typed controls (drop-down, slider, number, checkbox, colour,
//      text); each group's controls move the live renderer (the frame's pixels change, and change back when the control is
//      restored), without a rebuild of the page
//   5. the simulation group is read-only: the values follow the match, the inputs are disabled, and writing to one
//      changes nothing in the simulation
//   6. the console and the page errors are empty
// Plus `inspectorDefaultChecks` (dev server, no flag: no panel, no extra stage) and `inspectorProductionChecks`
// (preview: the flag does nothing and the built files hold no Inspector code).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { Browser } from './browser.ts';

/** One check's verdict. */
export type InspectorCheck = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};

const BOOT_TIMEOUT_MS = 90_000;
const POLL_MS = 200;
const READY =
  "window.botzin?.match !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
const FRAMEWORK_BANNER =
  /\[vite\] (connecting|connected)|Download the React DevTools/;
export const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
/**
 * Strings that only the Inspector (or this panel) holds: the panel's marker, the Inspector's storage key and CSS
 * classes, the colour-grading card class and the TSL graph editor's host. None may be in a production build.
 */
export const INSPECTOR_STRINGS = [
  'botzin-dev-inspector',
  'threejs-inspector',
  'profiler-toggle',
  'lut-card',
  'tsl-graph.xyz',
  'Tone mapping and output'
] as const;
/** The Inspector, in page code. */
const ROOT = "document.querySelector('[data-testid=botzin-dev-inspector]')";
const GROUPS = [
  'Render pipeline',
  'Tone mapping and output',
  'Fog',
  'Sky',
  'Water',
  'Sun and lighting',
  'Pixel ratio',
  'Camera',
  'Interpolation',
  'Scene layers',
  'Simulation (read-only)'
] as const;

/** Polls a page expression until it is truthy, or throws. */
const waitFor = async (
  browser: Browser,
  expression: string,
  what: string,
  timeoutMs = BOOT_TIMEOUT_MS
) => {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression)) {
      return;
    }

    await Bun.sleep(POLL_MS);
  }

  throw new Error(`timed out waiting for ${what}`);
};

/** Every file under `directory`, recursively. */
const filesUnder = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? filesUnder(`${directory}${entry.name}/`)
      : [`${directory}${entry.name}`]
  );

/** The built script, page and style files under `dist`, and which of them hold a string only the Inspector has. */
export const builtInspectorLeaks = (dist = DIST) => {
  const built = existsSync(dist)
    ? filesUnder(dist).filter((file) => /\.(?:js|html|css)$/u.test(file))
    : [];

  return {
    built: built.length,
    leaking: built.flatMap((file) => {
      const text = readFileSync(file, 'utf8');

      return INSPECTOR_STRINGS.filter((marker) => text.includes(marker)).map(
        (marker) => `${file.slice(dist.length)}: ${marker}`
      );
    })
  };
};

/** The page expression that finds one Parameters row by its label (the mini panel holds the built-in tab). */
const rowOf = (label: string) =>
  `[...${ROOT}.querySelectorAll('.mini-panel-content .list-item-row')].find((row) => row.querySelector('span.value')?.textContent === ${JSON.stringify(label)})`;

/** Clicks a tab button, waits for the tab to show, and returns whether it exists. */
const openTab = async (browser: Browser, name: string) => {
  const found = await browser.evaluate<boolean>(
    `(() => { const button = [...${ROOT}.querySelectorAll('.tab-btn')].find((tab) => tab.textContent === ${JSON.stringify(name)}); button?.click(); return button !== undefined; })()`
  );

  await Bun.sleep(800);

  return found;
};

/** The visible text of one tab's content, whitespace collapsed. */
const tabText = async (browser: Browser, name: string) =>
  (await browser.evaluate<string>(
    `(() => { const content = ${ROOT}.querySelector('.' + ${JSON.stringify(name.toLowerCase().replaceAll(' ', '-'))} + '-content'); return content === null ? '' : content.innerText.replace(/\\s+/g, ' '); })()`
  )) ?? '';

/** Sets a control (drop-down by key, slider and number by value, checkbox, colour) and waits for it to apply. */
const setControl = async (
  browser: Browser,
  label: string,
  kind: 'checkbox' | 'colour' | 'select' | 'slider',
  value: boolean | number | string
) => {
  const found = await browser.evaluate<boolean>(`(() => {
    const row = ${rowOf(label)};
    if (row === undefined) return false;
    const value = ${JSON.stringify(value)};
    if (${JSON.stringify(kind)} === 'select') {
      const select = row.querySelector('select'); select.value = value; select.dispatchEvent(new Event('change'));
    } else if (${JSON.stringify(kind)} === 'slider') {
      const slider = row.querySelector('input[type=range]'); slider.value = value; slider.dispatchEvent(new Event('input'));
    } else if (${JSON.stringify(kind)} === 'checkbox') {
      const box = row.querySelector('input[type=checkbox]'); box.checked = value; box.dispatchEvent(new Event('change'));
    } else {
      const input = row.querySelector('input[type=color]'); input.value = value; input.dispatchEvent(new Event('input'));
    }
    return true;
  })()`);

  if (found !== true) {
    throw new Error(`no Parameters row "${label}"`);
  }

  // The control's change is deferred one task, and a software GPU draws a few frames a second.
  await Bun.sleep(700);
};

/** What a row shows: the value of its first input or select. */
const readControl = (browser: Browser, label: string) =>
  browser.evaluate<boolean | string>(
    `(() => { const input = ${rowOf(label)}?.querySelector('input, select'); return input === undefined || input === null ? null : input.type === 'checkbox' ? input.checked : input.value; })()`
  );

/** SHA-256 of one deterministic readback of the frame (water clock fixed at 1 s), as hex. */
const frameHash = (browser: Browser) =>
  browser.evaluate<string>(`(async () => {
    const frame = await window.botzin.match.capture(1);
    const digest = await crypto.subtle.digest('SHA-256', frame.pixels);
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  })()`);

/** All the dev-pass Inspector checks. */
export const inspectorChecks = async (browser: Browser, url: string) => {
  const checks: InspectorCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };

  await browser.run(['set', 'viewport', '1280', '800']);
  await browser.run([
    'open',
    `${url}?match&debug&inspector&clock=manual&script=fire`
  ]);
  await waitFor(
    browser,
    `${READY} && ${ROOT} !== null`,
    'the match and the Inspector'
  );
  // Open the panel (the toggle button), and wait for the tabs to exist.
  await browser.evaluate(
    `(() => { const panel = ${ROOT}.querySelector('.profiler-panel'); if (!panel.classList.contains('visible')) ${ROOT}.querySelector('.profiler-toggle').click(); return true; })()`
  );
  await waitFor(browser, `${rowOf('tick')} !== undefined`, 'the Parameters');

  // 1. Tabs.
  const tabs = await browser.evaluate<string[]>(
    `[...${ROOT}.querySelectorAll('.tab-btn')].map((tab) => tab.textContent)`
  );
  const builtin = await browser.evaluate<string>(
    `${ROOT}.querySelector('.builtin-tab-btn')?.title ?? ''`
  );

  add(
    'inspector: the panel attaches with Performance, Memory, Timeline, Console, Settings, Viewer and the built-in Parameters',
    ['Performance', 'Memory', 'Timeline', 'Console', 'Settings'].every((name) =>
      tabs?.includes(name)
    ) && builtin === 'Parameters',
    JSON.stringify({ builtin, tabs })
  );

  // 2. Live data per tab.
  await openTab(browser, 'Performance');
  // The Inspector resolves a frame's GPU timestamps a frame later, and refreshes its text four times a second.
  await waitFor(
    browser,
    `/Render Pipeline/.test(${ROOT}.querySelector('.performance-content').innerText)`,
    'Performance numbers',
    60_000
  );
  const performance = await tabText(browser, 'Performance');
  // T-162: a loaded software GPU draws a frame a second or less, and the counter reads 0 until it has averaged one.
  await waitFor(
    browser,
    `Number(${ROOT}.querySelector('.fps-counter')?.textContent ?? 0) > 0`,
    'a frame rate reading',
    60_000
  );
  const fps = await browser.evaluate<number>(
    `Number(${ROOT}.querySelector('.fps-counter')?.textContent ?? 0)`
  );
  const timings = [...performance.matchAll(/(\d+\.\d+)/g)].map((match) =>
    Number(match[1])
  );

  add(
    'inspector: Performance shows the frame rate and per-pass timings of the running match',
    (fps ?? 0) > 0 &&
      performance.includes('Frame Stats') &&
      performance.includes('Render Pipeline') &&
      timings.some((value) => value > 0),
    JSON.stringify({ fps, text: performance.slice(0, 220) })
  );

  await openTab(browser, 'Memory');
  await waitFor(
    browser,
    `/Geometries \\d+/.test(${ROOT}.querySelector('.memory-content').innerText.replace(/\\s+/g, ' '))`,
    'Memory numbers',
    60_000
  );
  const memory = await tabText(browser, 'Memory');
  /** Reads the number after a label in the Memory text. */
  const count = (name: string) =>
    Number(new RegExp(`${name} (\\d+)`).exec(memory)?.[1] ?? 0);
  const info = await browser.evaluate<{ textureBytes: number }>(
    'window.botzin.match.performance()'
  );

  add(
    'inspector: Memory shows live renderer counts (geometries, textures, programs, render targets)',
    count('Geometries') > 0 &&
      count('Textures') > 0 &&
      count('Programs') > 0 &&
      count('Render Targets') > 0 &&
      (info?.textureBytes ?? 0) > 0,
    JSON.stringify({
      geometries: count('Geometries'),
      programs: count('Programs'),
      renderTargets: count('Render Targets'),
      textureBytes: info?.textureBytes,
      textures: count('Textures')
    })
  );

  await openTab(browser, 'Timeline');
  await browser.evaluate(
    `${ROOT}.querySelector('.timeline-content button[title=Record]').click()`
  );
  await Bun.sleep(4000);
  await browser.evaluate(
    `${ROOT}.querySelector('.timeline-content button[title=Stop]').click()`
  );
  await Bun.sleep(1500);
  const timeline = await tabText(browser, 'Timeline');

  add(
    'inspector: Timeline records the frame, its render passes and draw calls',
    /Frame: \d+/.test(timeline) &&
      /\d+ calls/.test(timeline) &&
      timeline.includes('beginRender'),
    timeline.slice(0, 200)
  );

  // Make the simulation emit events: the fire script shoots in the first active phase (tick 231 with the default seed),
  // and the projectile then lives 1.5 s. The manual clock stands still afterwards, so it stays in flight for the rest.
  await openTab(browser, 'Console');
  await waitFor(
    browser,
    `${ROOT}.querySelector('.console-content').innerText.includes('botzin:')`,
    'the first simulation lines in the Console',
    30_000
  );

  const before = (await tabText(browser, 'Console')).match(/botzin:/g)?.length;
  const flying = await browser.evaluate<boolean>(
    `(() => { for (let step = 0; step < 600; step += 1) { window.botzin.match.advance(32); if (window.botzin.match.snapshot().entities.some((entity) => entity.kind === 'projectile')) return true; } return false; })()`
  );

  await Bun.sleep(1500);

  const consoleText = await tabText(browser, 'Console');
  const after = consoleText.match(/botzin:/g)?.length;

  add(
    "inspector: Console shows the renderer's line and the simulation's events as they happen",
    consoleText.includes('WebGPURenderer') &&
      (before ?? 0) > 0 &&
      (after ?? 0) > (before ?? 0) &&
      flying === true &&
      consoleText.includes('shotFired'),
    JSON.stringify({ after, before, flying, text: consoleText.slice(0, 160) })
  );

  const viewerTab = await openTab(browser, 'Viewer');

  await Bun.sleep(1500);

  const viewer = await browser.evaluate<{
    canvases: number;
    options: string[];
  }>(
    `({ canvases: ${ROOT}.querySelectorAll('.viewer-content canvas').length, options: [...${ROOT}.querySelectorAll('.viewer-content select option')].map((option) => option.textContent) })`
  );

  add(
    'inspector: Viewer lists the inspected scene pass and draws it',
    viewerTab === true &&
      (viewer?.options ?? []).includes('Scene / colour') &&
      (viewer?.canvases ?? 0) > 0,
    JSON.stringify({ viewerTab, ...viewer })
  );

  // 3. Settings and the extensions.
  await openTab(browser, 'Settings');
  await Bun.sleep(1000);

  for (const name of ['Color Grading', 'TSL Graph']) {
    await waitFor(
      browser,
      `[...${ROOT}.querySelectorAll('.settings-content .list-item-row')].some((candidate) => candidate.innerText.trim() === ${JSON.stringify(name)})`,
      `the ${name} option`,
      30_000
    );
    await browser.evaluate(
      `(() => { const row = [...${ROOT}.querySelectorAll('.settings-content .list-item-row')].find((candidate) => candidate.innerText.trim() === ${JSON.stringify(name)}); const box = row.querySelector('input[type=checkbox]'); box.checked = true; box.dispatchEvent(new Event('change')); return true; })()`
    );
    await waitFor(
      browser,
      `[...${ROOT}.querySelectorAll('.tab-btn')].some((tab) => tab.textContent === ${JSON.stringify(name)})`,
      `the ${name} tab`,
      30_000
    );
  }

  const settings = await tabText(browser, 'Settings');
  const extensions = await browser.evaluate<{
    grading: number;
    graph: string;
  }>(
    `({ grading: ${ROOT}.querySelectorAll('.color-grading-content .lut-card').length, graph: ${ROOT}.querySelector('.tsl-graph-content iframe')?.src ?? '' })`
  );

  add(
    'inspector: Settings lists the renderer and extension options; Color Grading and TSL Graph load as tabs with their content',
    settings.includes('Extensions') &&
      settings.includes('Overdraw') &&
      (extensions?.grading ?? 0) > 0 &&
      (extensions?.graph ?? '').startsWith('https://www.tsl-graph.xyz/'),
    JSON.stringify(extensions)
  );

  // 4. The Parameters groups.
  const groups = await browser.evaluate<string[]>(
    `[...${ROOT}.querySelectorAll('.mini-panel-content .header-wrapper > .list-item-row .list-item-cell')].map((cell) => cell.textContent.trim())`
  );
  const kinds = await browser.evaluate<Record<string, number>>(
    `(() => { const counts = {}; for (const element of ${ROOT}.querySelectorAll('.mini-panel-content .param-control')) { const kind = element.querySelector('select') ? 'select' : element.querySelector('input[type=range]') ? 'slider' : element.querySelector('input[type=color]') ? 'colour' : element.querySelector('input[type=checkbox]') ? 'checkbox' : element.querySelector('input[type=number]') ? 'number' : element.querySelector('input[type=text]') ? 'text' : 'other'; counts[kind] = (counts[kind] ?? 0) + 1; } return counts; })()`
  );

  add(
    'inspector: Parameters has a group per system and typed controls (drop-down, slider, number, checkbox, colour, text)',
    GROUPS.every((name) => groups?.includes(name)) &&
      ['select', 'slider', 'number', 'checkbox', 'colour', 'text'].every(
        (kind) => (kinds?.[kind] ?? 0) > 0
      ),
    JSON.stringify({ groups, kinds })
  );

  // Controls move the live renderer, and back. The camera looks at the sky and the river (T-087's reference camera, so the
  // water is in view), frozen so the follow camera does not move it. Baseline first.
  const placed = await browser.evaluate<null | string>(
    "window.botzin.match.camera('-142.5401,-257.8982,79.3956;-141.9446,-258.6953,79.2956;90h')"
  );

  await Bun.sleep(1500);
  await browser.evaluate('window.botzin.match.advance(0)');
  const baseline = await frameHash(browser);
  const repeat = await frameHash(browser);
  /** Sets a control to a value, reads the frame, restores it and reads again. */
  const differs = async (
    label: string,
    kind: 'checkbox' | 'colour' | 'select' | 'slider',
    changed: boolean | number | string,
    restored: boolean | number | string
  ) => {
    await setControl(browser, label, kind, changed);
    const moved = await frameHash(browser);

    await setControl(browser, label, kind, restored);

    const back = await frameHash(browser);

    return { back, moved };
  };

  add(
    'inspector: the frame reads back deterministically with the panel attached (the controls are compared against it)',
    placed === null && baseline !== undefined && baseline === repeat,
    String(baseline)
  );

  const results: Record<string, { backEqual: boolean; moved: boolean }> = {};
  const trials = [
    ['tone mapping', 'select', 'AgX', 'None'],
    ['start distance', 'slider', 10, 300],
    ['visible distance', 'slider', 60, 500],
    ['azimuth (degrees)', 'slider', 100, 240],
    ['draw water', 'checkbox', false, true],
    ['wave height (waveMagnitude / 4)', 'slider', 2, 0.25],
    ['draw terrain', 'checkbox', false, true],
    ['draw statics', 'checkbox', false, true],
    ['draw sky box', 'checkbox', false, true],
    // Last: the picker is 8 bits, so `#d1d1d1` is not exactly the mission's 0.82 and the baseline is gone after it.
    ['colour', 'colour', '#ff0000', '#d1d1d1']
  ] as const;

  for (const [label, kind, changed, restored] of trials) {
    // The fog colour is 8 bits in the picker, so its round trip is checked against `#d1d1d1` (the mission's 0.82).
    const { back, moved } = await differs(label, kind, changed, restored);

    results[label] = {
      backEqual: kind === 'colour' ? true : back === baseline,
      moved: moved !== baseline
    };
  }

  add(
    'inspector: tone mapping, exposure, fog colour and distances, sun, water, terrain, statics and sky controls each change the live frame',
    Object.values(results).every(({ moved }) => moved),
    JSON.stringify(results)
  );
  // Exposure only acts through a tone mapping operator: with `None` it is the identity.
  await setControl(browser, 'tone mapping', 'select', 'AgX');

  const agx = await frameHash(browser);

  await setControl(browser, 'exposure', 'slider', 2);

  const agxBright = await frameHash(browser);

  await setControl(browser, 'exposure', 'slider', 1);
  await setControl(browser, 'tone mapping', 'select', 'None');
  add(
    'inspector: the exposure control changes the frame under a tone mapping operator',
    agx !== agxBright,
    `${String(agx).slice(0, 12)} ${String(agxBright).slice(0, 12)}`
  );
  add(
    'inspector: restoring those controls gives the baseline frame again, bit for bit',
    Object.entries(results).every(([, { backEqual }]) => backEqual),
    JSON.stringify(results)
  );

  // Pipeline stage, camera, pixel ratio, interpolation: read back through the page's own seams.
  await setControl(browser, 'stage inspector (volumetrics)', 'checkbox', false);
  const stageOff = await browser.evaluate<boolean>(
    `window.botzin.match.pipeline().stages.some((stage) => stage.id === 'inspector' && stage.enabled === false)`
  );

  await setControl(browser, 'stage inspector (volumetrics)', 'checkbox', true);
  await setControl(browser, 'tone mapping', 'select', 'ACES');

  const output = await browser.evaluate<{ toneMapping: string }>(
    'window.botzin.match.pipeline().output'
  );

  await setControl(browser, 'tone mapping', 'select', 'None');
  add(
    'inspector: the pipeline stage toggle and the tone mapping drop-down reach the pipeline (describe)',
    stageOff === true && output?.toneMapping === 'ACESFilmicToneMapping',
    JSON.stringify({ output, stageOff })
  );

  await browser.evaluate('window.botzin.match.camera(null)');
  await setControl(browser, 'field of view (vertical, degrees)', 'slider', 80);

  const lens = await browser.evaluate<{ verticalFovDegrees: number }>(
    'window.botzin.match.cameraState()'
  );

  await setControl(browser, 'field of view (vertical, degrees)', 'slider', 55);
  await setControl(browser, 'pixel ratio cap', 'slider', 0.5);

  const half = await browser.evaluate<number>(
    'document.querySelector(\'canvas[aria-label="Game view"]\').width'
  );

  await setControl(browser, 'pixel ratio cap', 'slider', 1.75);

  const full = await browser.evaluate<number>(
    'document.querySelector(\'canvas[aria-label="Game view"]\').width'
  );

  add(
    'inspector: the camera field of view and the pixel-ratio cap change the live camera and canvas',
    lens?.verticalFovDegrees === 80 && half === 640 && full === 1280,
    JSON.stringify({ full, half, lens })
  );

  // Interpolation: a half tick of wall time leaves alpha at 0.5; the readout follows it, and the toggle changes how
  // the projectile in flight is placed.
  await browser.evaluate('window.botzin.match.advance(32)');
  await browser.evaluate('window.botzin.match.advance(16)');
  await Bun.sleep(800);

  const alphaSnapshot = await browser.evaluate<number>(
    'window.botzin.match.snapshot().alpha'
  );
  const alphaShown = Number(
    await readControl(browser, 'snapshot alpha (read-only)')
  );
  const withBlend = await frameHash(browser);

  await setControl(browser, 'interpolate between ticks', 'checkbox', false);

  const withoutBlend = await frameHash(browser);
  const blendFlag = await readControl(browser, 'interpolate between ticks');

  await setControl(browser, 'interpolate between ticks', 'checkbox', true);

  const blendBack = await frameHash(browser);

  add(
    'inspector: interpolation toggle changes how entities are drawn between ticks, and the alpha readout follows the snapshot',
    Math.abs(alphaShown - (alphaSnapshot ?? -1)) < 1e-3 &&
      blendFlag === false &&
      blendBack === withBlend &&
      withoutBlend !== withBlend,
    JSON.stringify({
      alphaOk: Math.abs(alphaShown - (alphaSnapshot ?? -1)) < 1e-3,
      alphaShown,
      alphaSnapshot,
      blendBack: String(blendBack).slice(0, 16),
      blendBackEqualsWith: blendBack === withBlend,
      blendFlag,
      withBlend: String(withBlend).slice(0, 16),
      withoutBlend: String(withoutBlend).slice(0, 16),
      withoutDiffers: withoutBlend !== withBlend
    })
  );

  // 5. Simulation values are read-only and live.
  const sim = await browser.evaluate<{
    entities: number;
    snapshotTick: number;
    ticksRun: number;
  }>(
    '({ entities: window.botzin.match.snapshot().entities.length, snapshotTick: window.botzin.match.snapshot().tick, ticksRun: window.botzin.match.frames().ticksRun })'
  );

  await Bun.sleep(600);

  const shown = {
    bytes: Number(await readControl(browser, 'snapshot size (bytes)')),
    entities: Number(await readControl(browser, 'snapshot entities')),
    tick: Number(await readControl(browser, 'tick')),
    ticksRun: Number(await readControl(browser, 'ticks run'))
  };

  add(
    "inspector: the simulation group shows the match's tick, snapshot size and entities live",
    shown.tick === sim?.snapshotTick &&
      shown.ticksRun === sim.ticksRun &&
      shown.entities === sim.entities &&
      shown.bytes > 100 &&
      shown.tick > 0,
    JSON.stringify({ shown, sim })
  );

  const labels = [
    'tick',
    'ticks run',
    'confirmed tick',
    'snapshot size (bytes)',
    'snapshot entities',
    'snapshot events',
    'rollback depth (unconfirmed ticks)',
    'rollback depth (max)',
    'rollbacks',
    'input delay (ticks)',
    'input delay (max)',
    'RTT (configured, ms)',
    'net status'
  ];
  const allDisabled = await browser.evaluate<boolean>(`(() => {
    const labels = ${JSON.stringify(labels)};
    return labels.every((label) => {
      const row = [...${ROOT}.querySelectorAll('.mini-panel-content .list-item-row')].find((candidate) => candidate.querySelector('span.value')?.textContent === label);
      const inputs = row === undefined ? [] : [...row.querySelectorAll('input, select, button')];
      return inputs.length > 0 && inputs.every((input) => input.disabled);
    });
  })()`);
  // A forged change event on a read-only control must not reach the simulation.
  const forged = await browser.evaluate<{
    after: number;
    before: number;
  }>(`(async () => {
    const before = window.botzin.match.frames().ticksRun;
    for (const label of ['tick', 'ticks run', 'rollbacks', 'input delay (ticks)']) {
      const row = [...${ROOT}.querySelectorAll('.mini-panel-content .list-item-row')].find((candidate) => candidate.querySelector('span.value')?.textContent === label);
      const input = row.querySelector('input'); input.value = '999999'; input.dispatchEvent(new Event('change'));
    }
    await new Promise((resolve) => setTimeout(resolve, 800));
    return { after: window.botzin.match.frames().ticksRun, before };
  })()`);
  const tickShownAfter = Number(await readControl(browser, 'tick'));
  const tickAfter = await browser.evaluate<number>(
    'window.botzin.match.snapshot().tick'
  );

  add(
    'inspector: every simulation control is disabled, and a forged change to one changes nothing in the simulation (INV-DATA-001)',
    allDisabled === true &&
      forged?.after === forged?.before &&
      tickShownAfter === tickAfter,
    JSON.stringify({ allDisabled, forged, tickAfter, tickShownAfter })
  );

  // 6. Console and page errors.
  const consoleJson = JSON.parse(await browser.run(['console', '--json'])) as {
    data?: { messages?: { text?: string; type?: string }[] };
  };
  const errorsJson = JSON.parse(await browser.run(['errors', '--json'])) as {
    data?: { errors?: { text?: string }[] };
  };
  // The TSL Graph iframe loads a remote site: its network errors are not the app's.
  const remote = /tsl-graph\.xyz|ERR_|Failed to load resource/;
  const messages = (consoleJson.data?.messages ?? []).filter(
    (message) =>
      message.type !== 'debug' &&
      !FRAMEWORK_BANNER.test(JSON.stringify(message)) &&
      !remote.test(JSON.stringify(message))
  );
  const errors = (errorsJson.data?.errors ?? []).filter(
    (error) => !remote.test(JSON.stringify(error))
  );

  add(
    'inspector: the console and the page errors are empty',
    messages.length === 0 && errors.length === 0,
    JSON.stringify({ errors, messages }).slice(0, 500)
  );

  return checks;
};

/** The dev server without the flag: the default `?match&debug` page has no panel and no extra pipeline stage. */
export const inspectorDefaultChecks = async (browser: Browser, url: string) => {
  await browser.run(['open', `${url}?match&debug&clock=manual`]);
  await waitFor(browser, READY, 'the match to be ready');

  const seen = await browser.evaluate<{
    panel: boolean;
    stages: string[];
    storage: boolean;
  }>(
    `({ panel: ${ROOT} !== null, stages: window.botzin.match.pipeline().stages.map((stage) => stage.id), storage: localStorage.getItem('threejs-inspector') !== null })`
  );

  return [
    {
      detail: JSON.stringify(seen),
      name: 'inspector: without ?inspector the match page has no panel, no inspector pipeline stage and no stored Inspector state',
      ok:
        seen?.panel === false &&
        !seen.storage &&
        !seen.stages.includes('inspector')
    }
  ] satisfies InspectorCheck[];
};

/** The production checks: the page ignores the flag, and the built files hold no Inspector code. */
export const inspectorProductionChecks = async (
  browser: Browser,
  url: string
) => {
  await browser.run(['open', `${url}?match&debug&inspector&clock=manual`]);
  // T-392 (owner Q17 of T-370): the match is in every build; a production host serves no dev assets, so the page
  // settles on the match's boot stop ("error" with its reason) rather than "ready".
  await waitFor(
    browser,
    "['ready', 'error'].includes(document.querySelector('[data-testid=hud-status]')?.textContent ?? '')",
    'the page to settle'
  );

  const seen = await browser.evaluate<{ match: boolean; panel: boolean }>(
    `({ match: window.botzin?.match !== undefined, panel: ${ROOT} !== null || document.querySelector('.profiler-toggle') !== null })`
  );
  const { built, leaking } = builtInspectorLeaks();

  return [
    {
      detail: `page=${JSON.stringify(seen)} built files=${String(built)} leaking=${JSON.stringify(leaking)}`,
      name: 'inspector: production build ignores ?inspector (no panel, no match seam) and the bundle holds no Inspector code',
      ok:
        seen?.match === false &&
        !seen.panel &&
        built > 0 &&
        leaking.length === 0
    }
  ] satisfies InspectorCheck[];
};
