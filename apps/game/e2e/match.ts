// T-059 oracle, browser part: one match of world_1 with two Bot01Shape bots in one browser, driven by the Rust
// simulation in WebAssembly on the fixed tick (dev server only: it loads the original terrain and the converted
// bot from work/, spec: docs/specs/release/versions.md#static-release-staging). Every check reads what the simulation emitted; none invents a value.
//
//   1. WebGPU backend, one canvas, the match HUD panel on the bus
//   2. at tick 0 the HUD (phase, clock, both bots' HP) equals the snapshot and the snapshot's per-bot health
//   3. the converted glTF bots are drawn at the snapshot positions, on the terrain (with/without-bots pixel diff,
//      scene position equals the snapshot position, ray down to the terrain mesh)
//   4. the fixed loop: 16 ms is half a tick (alpha 0.5, no tick), 32 ms more is one tick; real time runs ~31 ticks/s
//      and the frames carry varying alphas
//   5. one scripted SingleCannon shot: pending, starting (4000 ms), active (6016 ms), releasing, flying (a projectile
//      entity, ammo 4), ending, starting again for the other client; the HUD shows each phase and the clock
//   6. the console and the page errors are empty
import type { Browser } from './browser.ts';

import { backendName } from './browser.ts';
import {
  MATCH_SEAM_KEYS,
  NET_SEAM_KEYS,
  seamDifference
} from './match-seam.ts';

/** One check's verdict. */
export type MatchCheck = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};

const BOOT_TIMEOUT_MS = 60_000;
const POLL_MS = 150;
const READY =
  "window.botzin?.match !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
/** Banners the dev tooling prints on its own: Vite's connection lines and React's DevTools hint. */
const FRAMEWORK_BANNER =
  /\[vite\] (connecting|connected)|Download the React DevTools/;
/** The spawn placement keeps a bot 1 unit above the terrain or static it was cast onto (`packages/sim/src/spawn.rs`). */
const SPAWN_LIFT = 1;
/** Pixels that must change in a bot's window when the bots are hidden for the converted model to count as drawn. */
const MIN_CHANGED_PIXELS = 300;
/** Real time the loop is observed for. */
const REALTIME_MS = 4000;

/** Polls a page expression until it is truthy, or throws with the last value. */
const waitFor = async (browser: Browser, expression: string, what: string) => {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  let last: unknown;

  while (Date.now() < deadline) {
    last = await browser.evaluate<unknown>(expression);

    if (last) {
      return;
    }

    await Bun.sleep(POLL_MS);
  }

  throw new Error(
    `timed out waiting for ${what} (last: ${JSON.stringify(last)})`
  );
};

/** The text of a HUD element. */
const hud = (browser: Browser, testId: string) =>
  browser.evaluate<string>(
    `document.querySelector('[data-testid=${testId}]')?.textContent ?? null`
  );

/** Waits for the HUD element to show `text`, then returns it (React renders after the bus changes). */
const hudShows = async (browser: Browser, testId: string, text: string) => {
  try {
    await waitFor(
      browser,
      `document.querySelector('[data-testid=${testId}]')?.textContent === ${JSON.stringify(text)}`,
      `${testId} to show ${text}`
    );
  } catch {
    // The failing value is reported by the caller.
  }

  return hud(browser, testId);
};

type Summary = {
  ammo: null | number;
  clockRemainingMs: null | number;
  events: string[];
  imageStates: string[];
  maxPower: number;
  phase: string;
  projectiles: number;
  simMs: number;
  tick: number;
  turnClient: null | number;
  turnNum: number;
};

/**
 * Steps the match in 32 ms slices, as 32 ms frames would, until the phase equals `phase`, and summarises what the
 * simulation reported on the way (events, image states of the bots, the largest charge, the projectiles seen).
 */
const stepToPhase = (browser: Browser, phase: string) =>
  browser.evaluate<Summary>(`(() => {
    const m = window.botzin.match;
    const events = new Set();
    const imageStates = new Set();
    let maxPower = 0;
    let projectiles = 0;
    let s = m.snapshot();
    for (let i = 0; i < 4000 && s.hud.phase !== ${JSON.stringify(phase)}; i += 1) {
      m.advance(32);
      s = m.snapshot();
      for (const e of s.events) events.add(e.event.kind);
      for (const e of s.entities) if (e.kind === 'bot' && e.imageState) imageStates.add(e.imageState);
      maxPower = Math.max(maxPower, s.hud.power);
      projectiles = Math.max(projectiles, s.entities.filter((e) => e.kind === 'projectile').length);
    }
    return {
      ammo: s.hud.ammo, clockRemainingMs: s.hud.clockRemainingMs, events: [...events],
      imageStates: [...imageStates], maxPower, phase: s.hud.phase, projectiles, simMs: s.simMs,
      tick: s.tick, turnClient: s.hud.turnClient, turnNum: s.hud.turnNum
    };
  })()`);

type Inspected = {
  changed: number;
  groundGap: null | number;
  id: number;
  onScreen: boolean;
  scene: number[];
  snapshot: number[];
};

/** All the checks of the match. */
export const matchChecks = async (browser: Browser, url: string) => {
  const checks: MatchCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };
  const page = `${url}?match&debug&clock=manual&script=fire`;

  await browser.run(['set', 'viewport', '1280', '720']);
  await browser.run(['open', page]);
  await waitFor(browser, READY, 'the match to be ready');

  // 0. The debug seam keeps the shape every harness reads through (T-379, R2).
  const seamKeys = await browser.evaluate<{
    match: string[];
    net: string[];
  }>(
    '({ match: Object.keys(window.botzin.match).sort(), net: Object.keys(window.botzin.net).sort() })'
  );
  const seamGap = [
    ['match', seamDifference(MATCH_SEAM_KEYS, seamKeys?.match ?? [])],
    ['net', seamDifference(NET_SEAM_KEYS, seamKeys?.net ?? [])]
  ]
    .filter(([, difference]) => difference !== '')
    .map(([seam, difference]) => `${String(seam)}: ${String(difference)}`)
    .join(' | ');

  add(
    'the debug seam has the recorded shape (window.botzin.match and .net)',
    seamKeys !== undefined && seamGap === '',
    seamGap === ''
      ? `${String(seamKeys?.match.length)} match keys, ${String(seamKeys?.net.length)} net keys`
      : seamGap
  );

  // 1. Backend, canvas, HUD panel.
  const backend = await browser.evaluate<string>('window.botzin.backend');
  const canvases = await browser.evaluate<number>(
    'document.querySelectorAll("canvas").length'
  );
  const panel = await browser.evaluate<boolean>(
    "document.querySelector('[data-testid=hud-match]') !== null"
  );

  add(
    'match: WebGPU backend and match HUD',
    backend === backendName() && canvases === 1 && panel === true,
    `backend=${String(backend)} canvases=${String(canvases)} panel=${String(panel)}`
  );

  // Check the direct match surface after the island reads its query at hydration.
  const [{ m }, { localeOfTag }] = await Promise.all([
    import('../__generated__/paraglide/messages.js'),
    import('../src/pages/_locale.ts')
  ]);
  const shell = await browser.evaluate<{
    canvasLabel: null | string;
    classicWindUnit: boolean;
    lang: string;
    matchLayer: boolean;
  }>(`({
    canvasLabel: document.querySelector('main.stage canvas')?.getAttribute('aria-label') ?? null,
    classicWindUnit: Array.from(document.querySelectorAll('[data-testid=hud-classic] span')).some(
      (element) => element.textContent === 'KM/H'
    ),
    lang: document.documentElement.lang,
    matchLayer: document.querySelector('[data-testid=hud-match-layer] .match-hud-layer') !== null
  })`);
  const locale = localeOfTag(shell?.lang);

  add(
    'direct match: localized canvas, Classic wind unit and match HUD layer',
    locale !== undefined &&
      shell?.canvasLabel === m.port_aria_game_view({}, { locale }) &&
      shell.classicWindUnit &&
      shell.matchLayer,
    shell === undefined ? 'shell missing' : JSON.stringify(shell)
  );

  // 2. The HUD at tick 0 is the simulation's.
  const first = await browser.evaluate<{
    entities: {
      defId: string;
      health: number;
      kind: string;
      maxHealth: number;
      mountedWeapon: null | string;
    }[];
    phase: string;
    tick: number;
  }>(
    '(() => { const s = window.botzin.match.snapshot(); return { entities: s.entities, phase: s.hud.phase, tick: s.tick }; })()'
  );
  const phaseText = await hudShows(browser, 'hud-phase', first?.phase ?? '');
  const hp = [await hud(browser, 'hud-hp-1'), await hud(browser, 'hud-hp-2')];
  const clock = await hud(browser, 'hud-clock');

  // Row 58 (`docs/research/match-rules.md`): nothing is mounted at spawn; the turn client's `EquipItem` (the script sends
  // `equipSlot: 0` in `starting`, `scripted-inputs.ts`) mounts SingleCannon on its bot. Step until that bot holds it.
  const equipped = await browser.evaluate<{
    others: (null | string)[];
    turnBotWeapon: null | string;
  }>(`(() => {
    const m = window.botzin.match;
    let s = m.snapshot();
    for (let i = 0; i < 4000 && s.hud.phase !== 'starting'; i += 1) { m.advance(32); s = m.snapshot(); }
    m.advance(32 * 5);
    s = m.snapshot();
    const bots = s.entities.filter((e) => e.kind === 'bot');
    const armed = bots.filter((e) => e.mountedWeapon === 'SingleCannon');
    return { others: bots.filter((e) => e.mountedWeapon !== 'SingleCannon').map((e) => e.mountedWeapon), turnBotWeapon: armed.length === 1 ? armed[0].mountedWeapon : null };
  })()`);

  // Back to a fresh match for the checks that follow.
  await browser.run(['open', page]);
  await waitFor(browser, READY, 'the match to be ready again');

  add(
    'match: tick 0 snapshot has two unarmed bots and the equip input mounts SingleCannon; HUD phase, clock and HP come from the simulation',
    first?.tick === 0 &&
      first.phase === 'pending' &&
      phaseText === 'pending' &&
      first.entities.length === 2 &&
      first.entities.every(
        (entity) =>
          entity.kind === 'bot' &&
          entity.defId === 'Bot01Shape' &&
          entity.mountedWeapon === null
      ) &&
      equipped?.turnBotWeapon === 'SingleCannon' &&
      equipped.others.length === 1 &&
      equipped.others[0] === null &&
      hp.every((text) => text === '100/100') &&
      first.entities.every(
        (entity) => entity.health === 100 && entity.maxHealth === 100
      ) &&
      clock === '-',
    `snapshot=${JSON.stringify(first).slice(0, 200)} equipped=${JSON.stringify(equipped)} phase=${String(phaseText)} hp=${JSON.stringify(hp)} clock=${String(clock)}`
  );

  // 3. The converted bots are drawn at the snapshot positions, on the terrain.
  const bots = await browser.evaluate<number[]>(
    'window.botzin.match.snapshot().entities.filter((e) => e.kind === "bot").map((e) => e.id)'
  );
  const inspected: Inspected[] = [];

  for (const id of bots ?? []) {
    await browser.evaluate(`window.botzin.match.focus(${String(id)})`);
    await browser.evaluate('window.botzin.match.advance(0)');

    const [one] =
      (await browser.evaluate<Inspected[]>(
        `window.botzin.match.inspect().then((all) => all.filter((b) => b.id === ${String(id)}))`
      )) ?? [];

    if (one !== undefined) {
      inspected.push(one);
    }
  }

  await browser.evaluate('window.botzin.match.focus(null)');
  add(
    'match: the glTF bots are drawn at the snapshot positions and stand on the ground (terrain or a static)',
    inspected.length === 2 &&
      inspected.every(
        (bot) =>
          bot.onScreen &&
          bot.changed >= MIN_CHANGED_PIXELS &&
          bot.scene.every(
            (value, axis) =>
              Math.abs(value - (bot.snapshot[axis] ?? Number.NaN)) < 1e-3
          ) &&
          bot.groundGap !== null &&
          Math.abs(bot.groundGap - SPAWN_LIFT) < 0.01
      ),
    JSON.stringify(inspected)
  );

  // 4. The fixed loop, by hand: half a tick, then a whole one.
  const half = await browser.evaluate<{
    alpha: number;
    tick: number;
    ticks: number;
  }>(
    '(() => { const r = window.botzin.match.advance(16); const s = window.botzin.match.snapshot(); return { alpha: s.alpha, tick: s.tick, ticks: r.ticks }; })()'
  );
  const whole = await browser.evaluate<{
    alpha: number;
    simMs: number;
    tick: number;
  }>(
    '(() => { window.botzin.match.advance(16 + 10); const s = window.botzin.match.snapshot(); return { alpha: s.alpha, simMs: s.simMs, tick: s.tick }; })()'
  );

  add(
    'match: 16 ms is half a tick (alpha 0.5, no tick); 26 ms more makes one tick with alpha 10/32',
    half?.tick === 0 &&
      half.ticks === 0 &&
      Math.abs(half.alpha - 0.5) < 1e-6 &&
      whole?.tick === 1 &&
      whole.simMs === 32 &&
      Math.abs(whole.alpha - 10 / 32) < 1e-6,
    `after 16 ms ${JSON.stringify(half)}; after 42 ms ${JSON.stringify(whole)}`
  );

  // 5. One scripted shot through the turn phases, on a fresh match (reset restarts from tick 0).
  await browser.run(['open', page]);
  await waitFor(browser, READY, 'the match to be ready again');

  const starting = await stepToPhase(browser, 'starting');
  const startingText = await hudShows(browser, 'hud-phase', 'starting');
  const active = await stepToPhase(browser, 'active');
  const activeText = await hudShows(browser, 'hud-phase', 'active');
  const activeClock = await hud(browser, 'hud-clock');
  const releasing = await stepToPhase(browser, 'releasing');
  const releasingText = await hudShows(browser, 'hud-phase', 'releasing');
  const flying = await stepToPhase(browser, 'flying');
  const flyingText = await hudShows(browser, 'hud-phase', 'flying');
  const ammoText = await hud(browser, 'hud-ammo');
  const ending = await stepToPhase(browser, 'ending');
  const endingText = await hudShows(browser, 'hud-phase', 'ending');
  const next = await stepToPhase(browser, 'starting');
  const nextText = await hudShows(browser, 'hud-phase', 'starting');
  const nextTurn = await hud(browser, 'hud-turn');
  const nextClient = await hud(browser, 'hud-turn-client');
  const hpAfter = [
    await hud(browser, 'hud-hp-1'),
    await hud(browser, 'hud-hp-2')
  ];
  const lastEvent = await hud(browser, 'hud-last-event');

  add(
    'match: turn phases advance per the simulation, at its exact milliseconds, and the HUD follows',
    starting?.simMs === 4000 &&
      startingText === 'starting' &&
      active?.simMs === 6016 &&
      active.turnNum === 1 &&
      activeText === 'active' &&
      activeClock ===
        ((active.clockRemainingMs ?? Number.NaN) / 1000).toFixed(1) &&
      releasingText === 'releasing' &&
      flyingText === 'flying' &&
      endingText === 'ending' &&
      nextText === 'starting',
    JSON.stringify({
      active,
      activeClock,
      ending,
      flying,
      next,
      releasing,
      starting
    })
  );
  add(
    'match: one scripted shot is charged, fired (a projectile entity is in the snapshot) and spent; the other client is next; the shell explodes and its radius damage reaches a bot',
    (releasing?.maxPower ?? 0) > 0 &&
      (releasing?.imageStates ?? []).includes('power') &&
      (flying?.events ?? []).includes('shotFired') &&
      (flying?.imageStates ?? []).includes('fire') &&
      flying?.ammo === 4 &&
      ammoText === '4' &&
      flying.projectiles >= 1 &&
      next?.turnNum === 2 &&
      nextTurn === '2' &&
      next.turnClient !== active?.turnClient &&
      nextClient === String(next.turnClient) &&
      (ending?.events ?? []).includes('explosion') &&
      (ending?.events ?? []).includes('damaged') &&
      hpAfter.some((text) => Number(text?.split('/')[0] ?? 100) < 100) &&
      lastEvent !== undefined &&
      lastEvent !== '-',
    JSON.stringify({
      ammoText,
      ending,
      flying,
      hpAfter,
      lastEvent,
      next,
      nextClient,
      nextTurn,
      releasing
    })
  );

  // 6. Real time: the wall clock drives the fixed loop, and frames carry the tick fraction. Frame time is fed to the
  // loop capped per frame, so the check compares the ticks run with the time the loop was fed, not the raw clock.
  await browser.run(['open', `${url}?match&debug&script=fire`]);
  await waitFor(browser, READY, 'the real-time match to be ready');

  const t0 = await browser.evaluate<{ at: number; fed: number }>(
    '({ at: performance.now(), fed: window.botzin.match.frames().fedMs })'
  );

  await Bun.sleep(REALTIME_MS);

  const t1 = await browser.evaluate<{
    alphas: number[];
    at: number;
    fed: number;
    ticks: number;
  }>(
    '(() => { const f = window.botzin.match.frames(); return { alphas: f.alphas, at: performance.now(), fed: f.fedMs, ticks: f.ticksRun }; })()'
  );
  const elapsed = (t1?.at ?? 0) - (t0?.at ?? 0);
  const fed = t1?.fed ?? 0;
  const distinct = new Set((t1?.alphas ?? []).map((alpha) => alpha.toFixed(3)));

  add(
    'match: real time drives the fixed 32 ms loop (ticks = fed time / 32) and frames carry varying tick fractions',
    fed >= elapsed * 0.5 &&
      fed <= elapsed + 300 &&
      t1?.ticks === Math.floor(fed / 32) &&
      distinct.size >= 3 &&
      t1.alphas.every((alpha) => alpha >= 0 && alpha < 1),
    `${String(t1?.ticks)} ticks from ${fed.toFixed(0)} ms fed in ${elapsed.toFixed(0)} ms elapsed; ${String(distinct.size)} distinct alphas of ${String(t1?.alphas.length)} in [${String(Math.min(...(t1?.alphas ?? [0])))}, ${String(Math.max(...(t1?.alphas ?? [0])))}]`
  );

  // 7. Console and page errors, over both pages' lifetime in this session.
  const consoleJson = JSON.parse(await browser.run(['console', '--json'])) as {
    data?: { messages?: unknown[] };
  };
  const errorsJson = JSON.parse(await browser.run(['errors', '--json'])) as {
    data?: { errors?: unknown[] };
  };
  const messages = (consoleJson.data?.messages ?? []).filter(
    (message) => !FRAMEWORK_BANNER.test(JSON.stringify(message))
  );

  add(
    'match: console and page errors are empty',
    messages.length === 0 && (errorsJson.data?.errors ?? []).length === 0,
    JSON.stringify({ errors: errorsJson.data?.errors, messages }).slice(0, 400)
  );

  return checks;
};
