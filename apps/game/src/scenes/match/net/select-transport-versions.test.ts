// What `planTransport(...).connect` declares and enforces (versions.md, "When versions do not fit"): the transport it
// builds gets this page's versions in its hello, and is wrapped in the gate with this page's role, so a peer that
// differs never reaches the match.
import { createEmitter } from '@botzin/transport/emitter';
import {
  createRoomCredentials,
  formatRoomFragment
} from '@botzin/transport/room-url';
import { type PeerVersions, type Transport } from '@botzin/transport/transport';
import { describe, expect, test } from 'bun:test';

import type { Versions } from '../../../engine/versions/versions.ts';

import {
  localVersions,
  planTransport,
  type TransportFactories
} from './select-transport.ts';

const SIGNALING = 'wss://signal.example';
const RELAY = 'ws://127.0.0.1:9';
const MINE: Versions = {
  assets: 'a-1',
  client: '2026-11-17-22.4.9',
  sim: 's-1'
};
const OTHER: Versions = {
  assets: 'a-9',
  client: '2026-11-17-22.5.0',
  sim: 's-1'
};

/** A fake transport whose peers declare what a test sets. */
const fakeTransport = () => {
  const joins = createEmitter<[string]>();
  const declared = new Map<string, PeerVersions | undefined>();
  const transport: Transport = {
    /** Unused. */
    broadcast: () => new Map(),
    /** Unused. */
    close: () => Promise.resolve(),
    localId: 'me',
    /** Unused. */
    onFrame: () => () => undefined,
    onPeerJoin: joins.subscribe,
    /** Unused. */
    onPeerLeave: () => () => undefined,
    /** Unused. */
    peers: () => [],
    /** What the peer declared. */
    peerVersions: (peer) => declared.get(peer),
    /** Unused. */
    send: () => ({ bytes: 1, ok: true }),
    /** Unused. */
    stats: () => ({ received: 0, rejected: 0, sent: 0 })
  };

  return {
    /** Announces a peer that declared `versions`. */
    join: (peer: string, versions: PeerVersions) => {
      declared.set(peer, versions);
      joins.emit(peer);
    },
    transport
  };
};

/** Factories that record the options they were given and hand out one fake each. */
const recording = () => {
  const made: ReturnType<typeof fakeTransport>[] = [];
  const options: { versions?: PeerVersions }[] = [];
  const factories: TransportFactories = {
    /** Records and returns a fake. */
    relay: (given) => {
      options.push(given);
      const fake = fakeTransport();

      made.push(fake);

      return fake.transport;
    },
    /** Records and returns a fake. */
    trystero: (given) => {
      options.push(given);
      const fake = fakeTransport();

      made.push(fake);

      return fake.transport;
    }
  };

  return { factories, made, options };
};

/** A page I/O whose reload and fetch are recorded. */
const pageIo = (credentials: { roomId: string; secret: string }) => {
  const reloads: string[] = [];

  return {
    io: {
      clientBase: '/client',
      /** Both clients are published. */
      fetchReleases: () =>
        Promise.resolve({ clients: [MINE.client, OTHER.client], format: 1 }),
      hash: formatRoomFragment(credentials),
      /** Records the reload. */
      reload: (url: string) => {
        reloads.push(url);
      },
      search: '?match'
    },
    reloads
  };
};

/** Lets pending promises settle. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** The two plans: peer to peer and relay, each with the fakes. */
const plans = (href: string | { joining: boolean; relay: null | string }) => {
  const trystero = recording();
  const relay = recording();
  const p2p = planTransport(
    href,
    '',
    '',
    SIGNALING,
    '',
    '',
    '',
    trystero.factories
  );
  const viaRelay = planTransport(
    typeof href === 'string'
      ? href +
          (href.includes('?') ? '&' : '?') +
          'relay=' +
          encodeURIComponent(RELAY)
      : { ...href, relay: RELAY },
    '',
    RELAY,
    SIGNALING,
    '',
    '',
    '',
    relay.factories
  );

  if (p2p instanceof Error || viaRelay instanceof Error) {
    throw new Error('the plans must be valid');
  }

  return { p2p, relay, trystero, viaRelay };
};

describe('planTransport(...).connect', () => {
  test('both transports declare this page versions in their hello', () => {
    const credentials = createRoomCredentials();
    const { p2p, relay, trystero, viaRelay } = plans({
      joining: false,
      relay: null
    });
    const { io } = pageIo(credentials);

    p2p.connect({ ...credentials, io, versions: MINE });
    viaRelay.connect({ ...credentials, io, versions: MINE });

    expect(trystero.options[0]?.versions).toEqual(MINE);
    expect(relay.options[0]?.versions).toEqual(MINE);
  });

  test('without versions given it declares the build versions, sim included', () => {
    const credentials = createRoomCredentials();
    const { p2p, relay, trystero, viaRelay } = plans({
      joining: false,
      relay: null
    });
    const { io } = pageIo(credentials);

    p2p.connect({ ...credentials, io });
    viaRelay.connect({ ...credentials, io });

    expect(trystero.options[0]?.versions).toEqual(localVersions());
    expect(relay.options[0]?.versions).toEqual(localVersions());
    expect(localVersions().sim).toBe('dev');
  });

  test('the build client and assets are declared as such, not swapped', () => {
    // `import.meta.env` is fixed when the build module first loads, so a fresh process reads the values set here.
    const script =
      "const { localVersions } = await import('./select-transport.ts'); console.log(JSON.stringify(localVersions()));";
    const run = Bun.spawnSync([process.execPath, '-e', script], {
      cwd: import.meta.dir,
      env: {
        ...process.env,
        PUBLIC_BOTZIN_ASSETS_VERSION: 'assets-build',
        PUBLIC_BOTZIN_CLIENT_VERSION: 'client-build'
      }
    });

    expect(JSON.parse(run.stdout.toString())).toEqual({
      assets: 'assets-build',
      client: 'client-build',
      sim: 'dev'
    });
  });

  test('the transport is wrapped in the gate: a peer on other versions is never announced, on either transport', async () => {
    const credentials = createRoomCredentials();
    const { p2p, relay, trystero, viaRelay } = plans({
      joining: false,
      relay: null
    });
    const { io } = pageIo(credentials);
    const announced: string[] = [];

    for (const [plan, recorded] of [
      [p2p, trystero],
      [viaRelay, relay]
    ] as const) {
      const transport = plan.connect({ ...credentials, io, versions: MINE });

      transport.onPeerJoin((peer) => announced.push(peer));
      recorded.made[0]?.join('same', { ...MINE });
      recorded.made[0]?.join('other', { ...OTHER });
      await settle();
    }

    expect(announced).toEqual(['same', 'same']);
  });

  test('a joining page reloads into the host client; a hosting page refuses it; whichever way the role is told', async () => {
    const credentials = createRoomCredentials();
    const joinUrl =
      'http://localhost:4321/?match' + formatRoomFragment(credentials);
    const hostUrl = 'http://localhost:4321/?match&host';

    for (const [href, joins] of [
      [joinUrl, true],
      [{ joining: true, relay: null }, true],
      [hostUrl, false],
      [{ joining: false, relay: null }, false]
    ] as const) {
      const { p2p, trystero } = plans(href);
      const { io, reloads } = pageIo(credentials);
      const transport = p2p.connect({ ...credentials, io, versions: MINE });
      const failed: string[] = [];

      transport.onConnectionFailed?.((peer) => failed.push(peer));
      trystero.made[0]?.join('host', { ...OTHER });
      await settle();

      expect(reloads.length === 1, JSON.stringify(href)).toBe(joins);
      expect(failed.length === 1, JSON.stringify(href)).toBe(!joins);
    }
  });
});
