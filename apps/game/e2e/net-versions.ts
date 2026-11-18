// Two peers on a real relay, each behind the versions gate (`scenes/match/net/version-gate.ts`), with a test double that
// changes one peer's client version (versions.md, "When versions do not fit", row "A joining peer runs another sim or
// client version"). The frames, the hello with its versions and the relay are the real ones; only the page's reload is a
// recorded call, so no browser is needed:
//
//   1. equal versions: both peers are announced and a frame crosses each way (the match plays as before)
//   2. the joiner runs another client: it reloads into the host's client URL, keeping the query and the `#` fragment,
//      and is not announced; the host refuses it with a logged reason
//   3. the joiner after that reload (the host's client, the same assets and sim): both peers are announced
//   4. a joiner that still differs after the reload (assets): refused on both sides before it is announced, with the
//      reason logged, so the match never reaches tick 0
//
//   bun run e2e/net-versions.ts [--timeout <seconds>]
import { createLogger } from '@botzin/log/logger';
import { createRelayTransport } from '@botzin/relay-transport/relay';
import { startRelay } from '@botzin/relay-transport/test-server';
import { createRoomCredentials } from '@botzin/transport/room-url';

import type { Versions } from '../src/engine/versions/versions.ts';

import { gateVersions } from '../src/scenes/match/net/version-gate.ts';
import { enterHarness } from './harness-lifecycle.ts';

/** The host's versions. The client is in the dated form the published list accepts; the others are opaque. */
const HOST: Versions = {
  assets: 'assets-1',
  client: '2026-11-17-22.5.0',
  sim: 'dev'
};
/** The joiner's page before it reloads: another client, and the assets that client pins. */
const OLDER: Versions = {
  assets: 'assets-0',
  client: '2026-11-17-22.4.9',
  sim: 'dev'
};
const SETTLE_MS = 2000;
const POLL_MS = 20;
const GRACE_MS = 200;

/** One check's verdict. */
type Check = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};

/** Resolves after `ms`. */
const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** One peer: a relay transport behind the gate, with what it announced, refused, reloaded into and logged. */
const peer = (
  url: string,
  room: { readonly roomId: string; readonly secret: string },
  versions: Versions,
  joining: boolean
) => {
  const announced: string[] = [];
  const refused: string[] = [];
  const reloads: string[] = [];
  const logged: string[] = [];
  const frames: number[] = [];
  const log = createLogger({
    colorMode: 'none',
    /** Captures the logged line. */
    sink: (_level, rendered) => {
      logged.push(rendered.format);
    },
    spec: 'debug'
  });
  const transport = gateVersions(
    createRelayTransport({ ...room, url, versions }),
    {
      io: {
        clientBase: '/client',
        /** The published clients: both of them. */
        fetchReleases: () =>
          Promise.resolve({ clients: [HOST.client, OLDER.client], format: 1 }),
        hash: '#r=' + room.roomId + '&s=' + room.secret,
        /** The double: records where the page would go. */
        reload: (target) => {
          reloads.push(target);
        },
        search: '?match'
      },
      joining,
      local: versions,
      log,
      room: room.roomId
    }
  );

  transport.onPeerJoin((other) => announced.push(other));
  transport.onConnectionFailed?.((other) => refused.push(other));
  transport.onFrame((_other, _channel, frame) => frames.push(frame[0] ?? -1));

  return { announced, frames, logged, refused, reloads, transport };
};

/** Waits until `done` or the settle time passes. */
const until = async (done: () => boolean) => {
  const deadline = Date.now() + SETTLE_MS;

  while (!done() && Date.now() < deadline) {
    await sleep(POLL_MS);
  }
};

/** Whether a peer logged the refusal with a reason that contains `reason`. */
const loggedRefusal = (side: { readonly logged: string[] }, reason: string) =>
  side.logged.some(
    (line) =>
      line.includes('peer refused before tick 0') && line.includes(reason)
  );

/** Runs the four cases against one relay. */
const run = async (url: string) => {
  const checks: Check[] = [];
  /** Records one verdict. */
  const check = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };

  {
    const room = createRoomCredentials();
    const host = peer(url, room, HOST, false);
    const joiner = peer(url, room, HOST, true);

    await until(() => host.announced.length > 0 && joiner.announced.length > 0);
    host.transport.broadcast('reliable', Uint8Array.of(7));
    joiner.transport.broadcast('reliable', Uint8Array.of(9));
    await until(() => host.frames.length > 0 && joiner.frames.length > 0);
    check(
      '1 equal versions play as before',
      host.announced.length === 1 &&
        joiner.announced.length === 1 &&
        host.frames[0] === 9 &&
        joiner.frames[0] === 7 &&
        host.reloads.length + joiner.reloads.length === 0,
      'announced ' +
        String(host.announced.length) +
        '/' +
        String(joiner.announced.length) +
        ', frames ' +
        String(host.frames) +
        '/' +
        String(joiner.frames)
    );
    await Promise.all([host.transport.close(), joiner.transport.close()]);
  }

  {
    const room = createRoomCredentials();
    const host = peer(url, room, HOST, false);
    const joiner = peer(url, room, OLDER, true);

    await until(() => joiner.reloads.length > 0 && host.refused.length > 0);
    check(
      '2 the joiner reloads into the match client, query and fragment kept; nothing is announced',
      joiner.reloads[0] ===
        '/client/' +
          HOST.client +
          '/?match#r=' +
          room.roomId +
          '&s=' +
          room.secret &&
        joiner.announced.length === 0 &&
        host.announced.length === 0,
      'reloads ' + String(joiner.reloads)
    );
    check(
      '2b the host refuses the other client with a logged reason',
      host.refused.length === 1 && loggedRefusal(host, 'differs in'),
      host.logged.join(' | ')
    );
    await Promise.all([host.transport.close(), joiner.transport.close()]);
  }

  {
    const room = createRoomCredentials();
    const host = peer(url, room, HOST, false);
    const joiner = peer(url, room, HOST, true);

    await until(() => host.announced.length > 0 && joiner.announced.length > 0);
    check(
      '3 after the reload both peers are announced',
      host.announced.length === 1 &&
        joiner.announced.length === 1 &&
        joiner.reloads.length === 0,
      'announced ' +
        String(host.announced.length) +
        '/' +
        String(joiner.announced.length)
    );
    await Promise.all([host.transport.close(), joiner.transport.close()]);
  }

  {
    const room = createRoomCredentials();
    const host = peer(url, room, HOST, false);
    const joiner = peer(url, room, { ...HOST, assets: 'assets-0' }, true);

    await until(() => host.refused.length > 0 && joiner.refused.length > 0);
    await sleep(GRACE_MS);
    check(
      '4 a peer that still differs is refused before it is announced, with the reason logged',
      host.refused.length === 1 &&
        joiner.refused.length === 1 &&
        host.announced.length + joiner.announced.length === 0 &&
        joiner.reloads.length === 0 &&
        [host, joiner].every((side) =>
          loggedRefusal(side, 'differs in assets')
        ),
      host.logged.join(' | ') + ' || ' + joiner.logged.join(' | ')
    );
    await Promise.all([host.transport.close(), joiner.transport.close()]);
  }

  return checks;
};

if (import.meta.main) {
  await enterHarness('net-versions', 180);

  const relay = await startRelay();
  let checks: Check[];

  try {
    checks = await run(relay.url);
  } finally {
    relay.stop();
  }

  for (const { detail, name, ok } of checks) {
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ': ' + detail));
  }

  const failed = checks.filter((item) => !item.ok).length;

  console.log(
    failed === 0
      ? 'PASS net-versions: ' + String(checks.length) + ' checks'
      : 'FAIL net-versions: ' +
          String(failed) +
          ' of ' +
          String(checks.length) +
          ' checks failed'
  );
  process.exit(failed === 0 ? 0 : 1);
}
