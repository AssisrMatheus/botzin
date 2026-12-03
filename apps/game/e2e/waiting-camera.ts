// T-178 oracle item 1, browser part: two agent-browser sessions play one relay match (own relay and dev server) and
// each page's camera mode is sampled over both clients' turns. Dev server only (spec: docs/specs/release/versions.md#static-release-staging).
//
//   bun run e2e/waiting-camera.ts [--browser PATH] [--shot DIR]
//
//   1. a client that does not hold the turn is in mode `botOrbit` from the turn start (phase `starting`) until the shot
//   2. a client that holds the turn is in mode `bot` while it aims (`game.cs:1040-1062`, `850-864`)
//   3. both clients were waiting in some sampled turn and acting in another (the turn passes client by client)
//   4. a waiting client's mouse deltas move only the orbit (`rig.orbit` changes), and `z`/`e` do not change its mode
//   5. the console and the page errors are empty
import { startRelay } from '@botzin/relay-transport/test-server';
import {
  createRoomCredentials,
  formatRoomFragment
} from '@botzin/transport/room-url';
import { fileURLToPath } from 'node:url';

import type { Browser } from './browser.ts';

import { createBrowser } from './browser.ts';
import { enterHarness, trackProcess } from './harness-lifecycle.ts';
import { gamePageUrl } from './page-url.ts';

const APP = fileURLToPath(new URL('../', import.meta.url));
const BOOT_TIMEOUT_MS = 90_000;
const JOIN_TIMEOUT_MS = 120_000;
const PLAY_TIMEOUT_MS = 240_000;
const POLL_MS = 100;
const READY =
  "window.botzin?.net !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
const FRAMEWORK_BANNER =
  /\[vite\] (connecting|connected|hot updated)|Download the React DevTools/;

type Sample = {
  client: number;
  mode: string;
  phase: string;
  turnClient: null | number;
};

/** Reads `--name value` from argv. */
const arg = (name: string) => {
  const index = process.argv.indexOf(`--${name}`);

  return index > 0 ? process.argv[index + 1] : undefined;
};

/** Polls a page expression until it is truthy, or throws. */
const waitFor = async (
  browser: Browser,
  expression: string,
  what: string,
  timeoutMs = BOOT_TIMEOUT_MS
) => {
  const deadline = Date.now() + timeoutMs;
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

/** Reserves a free local port. */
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

/** Starts `astro dev` on a free port, with the relay as the only transport. */
const startDev = async (relayUrl: string) => {
  const port = freePort();
  const child = trackProcess(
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
          PUBLIC_BOTZIN_ICE_MODE: '',
          PUBLIC_BOTZIN_RELAY_ALLOWLIST: '',
          PUBLIC_BOTZIN_RELAY_URL: relayUrl,
          PUBLIC_BOTZIN_TURN_SERVERS: ''
        },
        stderr: 'pipe',
        stdout: 'pipe'
      }
    )
  );
  const url = gamePageUrl(port);
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) {
        return {
          /** Stops the server process. */
          stop: () => {
            child.kill();
          },
          url
        };
      }
    } catch {
      // Not listening yet.
    }

    await Bun.sleep(150);
  }

  child.kill();
  throw new Error(`astro dev did not answer on ${url}`);
};

const SAMPLE = `(() => { const m = window.botzin?.match; if (m === undefined || window.botzin.net === undefined) return null; const s = m.snapshot(); if (s === undefined) return null; return { client: window.botzin.net.info().client, mode: m.cameraState().mode, phase: m.cameraState().modePhase, turnClient: m.cameraState().modeTurnClient }; })()`;

/** Plays the relay match and returns every check. */
export const waitingCameraChecks = async (
  url: string,
  launchArgs: string[],
  relayUrl: string,
  shotDir?: string
) => {
  const checks: { detail: string; name: string; ok: boolean }[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };
  const credentials = createRoomCredentials();
  const page = `${url}?match&debug&script=fire&relay=${encodeURIComponent(relayUrl)}${formatRoomFragment(credentials)}`;
  const pages = [createBrowser({ launchArgs }), createBrowser({ launchArgs })];

  try {
    await Promise.all(pages.map((browser) => browser.run(['open', page])));
    await Promise.all(
      pages.map((browser) => waitFor(browser, READY, 'the page to be ready'))
    );
    await Promise.all(
      pages.map((browser) =>
        waitFor(
          browser,
          "window.botzin.net.status() === 'playing'",
          'the opponent to join',
          JOIN_TIMEOUT_MS
        )
      )
    );

    // Sample both pages until turn 3 (each client has had the turn once).
    const samples: Sample[] = [];
    let mouseDone = false;
    let keysOk: boolean | null = null;
    let mouseDetail = '';
    const deadline = Date.now() + PLAY_TIMEOUT_MS;

    for (;;) {
      if (Date.now() > deadline) {
        throw new Error('timed out playing two turns');
      }

      const now = await Promise.all(
        pages.map((browser) => browser.evaluate<null | Sample>(SAMPLE))
      );

      for (const sample of now) {
        if (sample !== undefined && sample !== null) {
          samples.push(sample);
        }
      }

      const waitingIndex = now.findIndex(
        (sample) =>
          sample?.mode === 'botOrbit' &&
          sample.turnClient !== null &&
          sample.turnClient !== sample.client &&
          sample.phase === 'active'
      );
      const waiting = pages[waitingIndex];

      if (!mouseDone && waiting !== undefined) {
        const before = await waiting.evaluate<{
          head: number;
          orbit: { yaw: number };
        }>(
          '(() => { const r = window.botzin.match.cameraState().rig; return { orbit: { ...r.orbit }, head: r.headYaw }; })()'
        );

        await waiting.evaluate(
          "for (const code of ['KeyZ', 'KeyE']) window.dispatchEvent(new KeyboardEvent('keydown', { code, key: code }))"
        );
        await waiting.evaluate(
          "window.dispatchEvent(new MouseEvent('mousemove', { movementX: 40, movementY: 0 }))"
        );
        await Bun.sleep(400);
        const after = await waiting.evaluate<{
          head: number;
          mode: string;
          orbit: { yaw: number };
        }>(
          '(() => { const c = window.botzin.match.cameraState(); return { mode: c.mode, orbit: { ...c.rig.orbit }, head: c.rig.headYaw }; })()'
        );

        await waiting.evaluate(
          "for (const code of ['KeyZ', 'KeyE']) window.dispatchEvent(new KeyboardEvent('keyup', { code, key: code }))"
        );
        mouseDone = true;
        keysOk =
          after?.mode === 'botOrbit' &&
          after.head === (before as typeof after).head &&
          after.orbit.yaw !== (before as typeof after).orbit.yaw;
        mouseDetail = JSON.stringify({ after, before });
        if (shotDir !== undefined) {
          await waiting.run(['screenshot', `${shotDir}/waiting-orbit.png`]);
          // The same pose frozen as a dev camera: a frame no T-178 camera code produces (halo comparison).
          const pose = await waiting.evaluate<string>(
            "(() => { const c = window.botzin.match.cameraState(); const p = c.positionTorque; const f = c.forwardTorque; return p.join(',') + ';' + [p[0] + f[0], p[1] + f[1], p[2] + f[2]].join(',') + ';90h'; })()"
          );

          await waiting.evaluate(
            `window.botzin.match.camera(${JSON.stringify(pose)})`
          );
          await Bun.sleep(500);
          await waiting.run(['screenshot', `${shotDir}/waiting-frozen.png`]);
          mouseDetail += JSON.stringify(
            await waiting.evaluate('window.botzin.match.pipeline()')
          );
          await waiting.evaluate('window.botzin.match.camera(null)');
        }
      }

      const reached = await pages[0]?.evaluate<number>(
        'window.botzin?.match?.snapshot()?.hud.turnNum ?? 0'
      );

      if ((reached ?? 0) >= 3) {
        break;
      }

      await Bun.sleep(POLL_MS);
    }

    const waitingSamples = samples.filter(
      (sample) =>
        sample.turnClient !== null &&
        sample.turnClient !== sample.client &&
        (sample.phase === 'starting' || sample.phase === 'active')
    );
    const startSamples = samples.filter(
      (sample) =>
        sample.turnClient !== null &&
        sample.turnClient !== sample.client &&
        sample.phase === 'starting'
    );
    const actingSamples = samples.filter(
      (sample) =>
        sample.turnClient === sample.client &&
        (sample.phase === 'starting' || sample.phase === 'active')
    );

    add(
      'a waiting client is in mode botOrbit during the other client turn, before the shot',
      waitingSamples.length > 0 &&
        waitingSamples.every(
          (sample) =>
            sample.mode === 'botOrbit' ||
            // Orchestrator check change (2026-11-09): at endTurn every client orbits the new item
            // (`game.cs:837-848`, T-170), which can still show in the next turn's `starting` phase.
            (sample.phase === 'starting' && sample.mode === 'item')
        ),
      JSON.stringify({
        count: waitingSamples.length,
        modes: [...new Set(waitingSamples.map((sample) => sample.mode))],
        // Phase `starting` is read one frame ahead of the director (a stale `item` mode is the previous turn).
        startingModes: [...new Set(startSamples.map((sample) => sample.mode))]
      })
    );
    add(
      'the same client is in mode bot on its own turn',
      actingSamples.length > 0 &&
        actingSamples.every((sample) => sample.mode === 'bot'),
      JSON.stringify({
        count: actingSamples.length,
        modes: [...new Set(actingSamples.map((sample) => sample.mode))]
      })
    );
    add(
      'both clients were seen waiting and acting',
      [0, 1].every(
        (client) =>
          waitingSamples.some((sample) => sample.client === client) &&
          actingSamples.some((sample) => sample.client === client)
      ),
      JSON.stringify([...new Set(samples.map((sample) => sample.client))])
    );
    add(
      'z and e leave a waiting client in botOrbit with its head unchanged, and the mouse moves its orbit',
      keysOk === true,
      mouseDetail
    );

    // Who fired: every shot's bot belongs to the client whose turn it was (a waiting client's fire is refused by the sim,
    // `image.rs:301-307` `active_client == Some(client_id)`; the script is gated the same way, `scripted-inputs.ts`).
    const trail = await pages[0]?.evaluate<{
      events: {
        botId: null | number;
        event: { clientId?: number };
        kind: string;
      }[];
      teams: Record<string, number>;
    }>(
      "({ events: window.botzin.net.events(), teams: Object.fromEntries(window.botzin.match.snapshot().entities.filter((e) => e.kind === 'bot').map((e) => [e.id, e.team])) })"
    );
    let turnOf: number | undefined;
    const shots: { shooterClient: number; turnClient: number | undefined }[] =
      [];

    for (const event of trail?.events ?? []) {
      if (event.kind === 'turnStarted') {
        turnOf = event.event.clientId;
      } else if (event.kind === 'shotFired' && event.botId !== null) {
        shots.push({
          shooterClient: (trail?.teams[String(event.botId)] ?? 0) - 1,
          turnClient: turnOf
        });
      }
    }

    add(
      'every shot was fired by the bot of the client whose turn it was (a waiting client never fires)',
      shots.length > 0 &&
        shots.every((shot) => shot.shooterClient === shot.turnClient),
      JSON.stringify(shots)
    );

    const noise = await Promise.all(
      pages.map(async (browser) => {
        const consoleJson = JSON.parse(
          await browser.run(['console', '--json'])
        ) as { data?: { messages?: unknown[] } };
        const errorsJson = JSON.parse(
          await browser.run(['errors', '--json'])
        ) as { data?: { errors?: unknown[] } };

        return [
          ...(errorsJson.data?.errors ?? []),
          ...(consoleJson.data?.messages ?? []).filter(
            (message) => !FRAMEWORK_BANNER.test(JSON.stringify(message))
          )
        ];
      })
    );

    add(
      'the console and the page errors are empty',
      noise.every((list) => list.length === 0),
      JSON.stringify(noise)
    );
  } finally {
    await Promise.all(
      pages.map((browser) => browser.run(['close']).catch(() => undefined))
    );
  }

  return checks;
};

if (import.meta.main) {
  await enterHarness('waiting-camera', 900);
  const relay = await startRelay();
  const server = await startDev(relay.url);
  const executablePath = arg('browser') ?? process.env.BOTZIN_CHROMIUM;

  try {
    const checks = await waitingCameraChecks(
      server.url,
      executablePath === undefined ? [] : ['--executable-path', executablePath],
      relay.url,
      arg('shot')
    );

    for (const check of checks) {
      console.log(
        `${check.ok ? 'PASS' : 'FAIL'} ${check.name} ${check.detail}`
      );
    }

    process.exitCode = checks.every((check) => check.ok) ? 0 : 1;
  } finally {
    server.stop();
    relay.stop();
  }
}
