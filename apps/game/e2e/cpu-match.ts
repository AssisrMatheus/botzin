// T-522 oracle, browser part: a lone person with one Novice CPU plays a local match, and the CPU takes a turn and fires
// (spec: docs/specs/game/cpu-players.md, "Seat"; ADR 0061).
//
//   1. the match launches the way the Classic menu launches a lone host's room (its history entry: the room roster with
//      the person first and the CPU seat after it, the seats' attributes beside it), with no room link, and says `ready`
//   2. two clients, one bot each, all alive
//   3. stepping the manual clock with no key pressed, the CPU's client (1) gets a turn
//   4. during that turn the local tray is hidden (the person's controls are off, as on a remote player's turn)
//   5. a projectile flies during the CPU's turn: the simulation played the seat by itself
//   6. on the person's next turn the local tray shows again
//   7. the console and the page errors are empty
// Dev server only (the match loads the original terrain from `work/`, spec: docs/specs/release/versions.md#static-release-staging).
import type { Browser } from './browser.ts';

/** One check's verdict. */
export type CpuMatchCheck = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};

const BOOT_TIMEOUT_MS = 90_000;
const POLL_MS = 150;
const READY =
  "window.botzin?.match !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
const FRAMEWORK_BANNER =
  /\[vite\] (connecting|connected)|Download the React DevTools/;
/**
 * A HUD gauge warning every match group has printed since 2026-11-28 (`closing-e2e` runs: `match`, `animation`,
 * `camera`), from `packages/ui`, not from CPU seats; the other groups still report it.
 */
const KNOWN_GAUGE_WARNING =
  /\[ui-sdk\] meter#[\w-]+: Meter has no accessible name/;
/** Simulated milliseconds per stepped frame. */
const STEP_MS = 96;
/** Frames to wait for the CPU's turn, then for its shot (each about 96 s of simulated time). */
const MAX_STEPS = 1000;
const MATCH_ID = 'e2e-cpu-match';
const ATTRIBUTES = { dx: 100, ht: 100, iq: 100, st: 100 };
/** The launch roster of a lone host's room with one CPU (`classic-network/client.ts`, `matchUrlOf`). */
const ROSTER = [
  { botDef: 'Bot01Shape', items: ['SingleCannon'], team: 1 },
  { botDef: 'Bot01Shape', cpu: 'novice', items: ['SingleCannon'], team: 2 }
];

/** Polls a page expression until it is truthy. */
const waitFor = async (browser: Browser, expression: string, what: string) => {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression).catch(() => false)) {
      return;
    }

    await Bun.sleep(POLL_MS);
  }

  throw new Error(`timed out waiting for ${what}`);
};

/** How many tray slots the match HUD's inventory shows (`InventoryContainer`; none while the bot HUD is hidden). */
const TRAY_SLOTS =
  'document.querySelectorAll(\'ul[aria-label="Weapons"] [role=group]\').length';

/** Polls a page expression until it is truthy or a few seconds pass; returns whether it became true. */
const settles = async (browser: Browser, expression: string) => {
  const deadline = Date.now() + 5000;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression).catch(() => false)) {
      return true;
    }
    await Bun.sleep(POLL_MS);
  }

  return false;
};

/** The checks of the lone-host-and-CPU match. */
export const cpuMatchChecks = async (browser: Browser, url: string) => {
  const checks: CpuMatchCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };
  const query = `?match=${MATCH_ID}&debug&clock=manual`;
  const setupSearch = `${query}&map=world_1&bots=1&turn=15&roster=${encodeURIComponent(JSON.stringify(ROSTER))}`;

  await browser.run(['set', 'viewport', '1280', '720']);
  await browser.run(['open', `${url}${query}`]);
  // The menu's launch: the setup and the seats' attributes in the tab's history entry, never in the URL (T-506).
  await browser.evaluate(`(() => {
    history.replaceState(${JSON.stringify({
      attributes: { seats: [ATTRIBUTES, ATTRIBUTES] },
      matchId: MATCH_ID,
      setupHash: '',
      setupSearch
    })}, '', location.href);
    location.reload();
    return true;
  })()`);
  try {
    await waitFor(browser, READY, 'the match with a CPU seat');
  } catch (error) {
    // Say what the page shows instead: its address, its status line and its errors.
    const seen = await browser
      .evaluate<string>(
        `JSON.stringify({ href: location.href, state: history.state, status: document.querySelector('[data-testid=hud-status]')?.textContent ?? null, message: document.querySelector('[data-testid=hud-message]')?.textContent ?? null, text: document.body?.innerText.slice(0, 300) })`
      )
      .catch(() => 'unreadable');
    const errors = await browser.run(['errors', '--json']).catch(() => '');
    const logged = await browser.run(['console', '--json']).catch(() => '');
    throw new Error(
      `${String(error)}: ${seen ?? ''} ${errors.slice(0, 600)} ${logged.slice(0, 1200)}`
    );
  }
  const roomless = await browser.evaluate<string>('location.hash');
  add(
    'a lone person with a CPU loads a local match (no room link)',
    roomless === '',
    JSON.stringify({ hash: roomless })
  );

  const seats = await browser.evaluate<{
    bots: readonly { id: number; life: string }[];
    clients: readonly { id: number; numPlayers: number }[];
  }>(`(() => {
    const s = window.botzin.match.snapshot();
    return {
      bots: s.entities.filter((e) => e.kind === 'bot').map((e) => ({ id: e.id, life: e.life })),
      clients: s.hud.clients.map((c) => ({ id: c.id, numPlayers: c.numPlayers }))
    };
  })()`);
  add(
    'two clients, one bot each, all alive',
    seats?.clients.length === 2 &&
      seats.clients.every((client) => client.numPlayers === 1) &&
      seats.bots.length === 2 &&
      seats.bots.every((bot) => bot.life === 'alive'),
    JSON.stringify(seats)
  );

  const turn = await browser.evaluate<{
    phase: string;
    tick: number;
    turnClient: null | number;
  }>(`(() => {
    const m = window.botzin.match;
    const cpuTurn = () => { const h = m.snapshot().hud; return h.phase === 'active' && h.turnClient === 1; };
    for (let i = 0; i < ${String(MAX_STEPS)} && !cpuTurn(); i += 1) m.advance(${String(STEP_MS)});
    const s = m.snapshot();
    return { phase: s.hud.phase, tick: s.tick, turnClient: s.hud.turnClient };
  })()`);
  add(
    "the CPU's client gets a turn",
    turn?.phase === 'active' && turn.turnClient === 1,
    JSON.stringify(turn)
  );

  // The local person's controls are off on the CPU's turn, as on a remote player's turn (cpu-players.md).
  const hiddenOnCpu = await settles(browser, `${TRAY_SLOTS} === 0`);
  add(
    "during the CPU's turn the local tray is hidden (the person's controls are off)",
    hiddenOnCpu,
    JSON.stringify({
      slots: await browser.evaluate<number>(TRAY_SLOTS),
      turnClient: turn?.turnClient
    })
  );

  const shot = await browser.evaluate<{
    fired: boolean;
    tick: number;
    turnClient: null | number;
  }>(`(() => {
    const m = window.botzin.match;
    const flying = () => m.snapshot().entities.some((e) => e.kind === 'projectile');
    let fired = false;
    for (let i = 0; i < ${String(MAX_STEPS)} && m.snapshot().hud.turnClient === 1; i += 1) {
      m.advance(${String(STEP_MS)});
      if (flying()) { fired = true; break; }
    }
    const s = m.snapshot();
    return { fired, tick: s.tick, turnClient: s.hud.turnClient };
  })()`);
  add(
    'the CPU fires during its turn, with no key pressed',
    shot?.fired === true && shot.turnClient === 1,
    JSON.stringify(shot)
  );

  const own = await browser.evaluate<{
    phase: string;
    tick: number;
    turnClient: null | number;
  }>(`(() => {
    const m = window.botzin.match;
    const ownTurn = () => { const h = m.snapshot().hud; return h.phase === 'active' && h.turnClient === 0; };
    for (let i = 0; i < ${String(MAX_STEPS)} && !ownTurn(); i += 1) m.advance(${String(STEP_MS)});
    const s = m.snapshot();
    return { phase: s.hud.phase, tick: s.tick, turnClient: s.hud.turnClient };
  })()`);
  const shownOnOwn = await settles(browser, `${TRAY_SLOTS} > 0`);
  add(
    "on the person's next turn the local tray shows again",
    own?.phase === 'active' && own.turnClient === 0 && shownOnOwn,
    JSON.stringify({
      own,
      slots: await browser.evaluate<number>(TRAY_SLOTS)
    })
  );

  const consoleJson = JSON.parse(await browser.run(['console', '--json'])) as {
    data?: { messages?: unknown[] };
  };
  const errorsJson = JSON.parse(await browser.run(['errors', '--json'])) as {
    data?: { errors?: unknown[] };
  };
  const messages = (consoleJson.data?.messages ?? []).filter(
    (message) =>
      !FRAMEWORK_BANNER.test(JSON.stringify(message)) &&
      !KNOWN_GAUGE_WARNING.test(JSON.stringify(message))
  );
  const errors = errorsJson.data?.errors ?? [];

  add(
    'the console and the page errors are empty',
    messages.length === 0 && errors.length === 0,
    JSON.stringify({ errors, messages }).slice(0, 400)
  );

  return checks;
};
