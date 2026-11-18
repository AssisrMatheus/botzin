import { createLogger } from '@botzin/log/logger';
import { createEmitter } from '@botzin/transport/emitter';
import {
  type Channel,
  type PeerVersions,
  type Transport,
  UnknownPeerError
} from '@botzin/transport/transport';
import { describe, expect, test } from 'bun:test';

import type { Versions } from '../../../engine/versions/versions.ts';

import { type GateIo, gateVersions } from './version-gate.ts';

/** Client versions in the dated form the published list accepts; the gate compares them by equality only. */
const CLIENT_1 = '2026-11-17-22.4.9';
const CLIENT_2 = '2026-11-17-22.5.0';
const LOCAL: Versions = { assets: 'a1', client: CLIENT_1, sim: 's1' };
/** A published-client list as `releases.json` holds it. */
const releases = (clients: string[]) => ({ clients, format: 1 });

/** A transport double whose peers declare the versions the test sets; `join` announces one. */
const fake = () => {
  const joins = createEmitter<[string]>();
  const leaves = createEmitter<[string]>();
  const frames = createEmitter<[string, Channel, Uint8Array]>();
  const declared = new Map<string, PeerVersions | undefined>();
  const sent: string[] = [];
  const transport: Transport = {
    /** Not used by the gate. */
    broadcast: () => new Map(),
    /** Nothing to close. */
    close: () => Promise.resolve(),
    localId: 'local',
    onFrame: frames.subscribe,
    onPeerJoin: joins.subscribe,
    onPeerLeave: leaves.subscribe,
    /** Not used by the gate. */
    peers: () => [...declared.keys()],
    /** What the peer declared. */
    peerVersions: (peer) => declared.get(peer),
    /** Records the send. */
    send: (peer) => {
      sent.push(peer);

      return { bytes: 1, ok: true };
    },
    /** Not used by the gate. */
    stats: () => ({ received: 0, rejected: 0, sent: 0 })
  };

  return {
    /** Delivers a frame from a peer, as the network would. */
    frame: (peer: string) => {
      frames.emit(peer, 'reliable', Uint8Array.of(1));
    },
    /** Announces a peer that declared `versions`. */
    join: (peer: string, versions: PeerVersions | undefined) => {
      declared.set(peer, versions);
      joins.emit(peer);
    },
    /** Announces a peer leaving. */
    leave: (peer: string) => {
      leaves.emit(peer);
    },
    sent,
    transport
  };
};

/** A gate over a fake, with the page I/O recorded. */
const setup = ({
  joining,
  list = releases([CLIENT_1, CLIENT_2])
}: {
  joining: boolean;
  list?: unknown;
}) => {
  const inner = fake();
  const reloads: string[] = [];
  const io: GateIo = {
    clientBase: '/client',
    /** Serves the published list. */
    fetchReleases: () =>
      list instanceof Error ? Promise.reject(list) : Promise.resolve(list),
    hash: '#r=room&s=secret',
    /** Records the reload. */
    reload: (url) => {
      reloads.push(url);
    },
    search: '?match'
  };
  const logged: string[] = [];
  const log = createLogger({
    colorMode: 'none',
    /** Captures the logged line. */
    sink: (_level, rendered) => {
      logged.push(rendered.format + ' ' + JSON.stringify(rendered.args));
    },
    spec: 'debug'
  });
  const gate = gateVersions(inner.transport, {
    io,
    joining,
    local: LOCAL,
    log,
    room: 'room'
  });
  const joined: string[] = [];
  const refused: string[] = [];

  gate.onPeerJoin((peer) => joined.push(peer));
  gate.onConnectionFailed?.((peer) => refused.push(peer));

  return { gate, inner, joined, logged, refused, reloads };
};

/** Lets the gate's pending promises settle. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('gateVersions', () => {
  test('a peer on equal versions is announced and may be sent to', async () => {
    const { gate, inner, joined, refused, reloads } = setup({ joining: true });

    inner.join('p', { ...LOCAL });
    await settle();
    gate.send('p', 'reliable', Uint8Array.of(1));

    expect(joined).toEqual(['p']);
    expect(refused).toEqual([]);
    expect(reloads).toEqual([]);
    expect(gate.peers()).toEqual(['p']);
    expect(inner.sent).toEqual(['p']);
  });

  test('a joiner whose client differs reloads into the match client, keeping the query and the fragment, and announces nothing', async () => {
    const { inner, joined, logged, refused, reloads } = setup({
      joining: true
    });

    inner.join('p', { assets: 'a2', client: CLIENT_2, sim: 's1' });
    await settle();

    expect(reloads).toEqual([
      '/client/2026-11-17-22.5.0/?match#r=room&s=secret'
    ]);
    // The log names the client and the URL up to the fragment; the fragment holds the room secret (INV-NET-003).
    const reloadLog = logged.filter((line) =>
      line.includes('reloading into the match client')
    );

    expect(reloadLog).toHaveLength(1);
    expect(reloadLog[0]).toContain(CLIENT_2);
    expect(reloadLog[0]).toContain('/client/2026-11-17-22.5.0/?match');
    expect(logged.join('\n')).not.toContain('secret');
    expect(logged.join('\n')).not.toContain('#');
    expect(joined).toEqual([]);
    expect(refused).toEqual([]);
  });

  test('a match client that is no longer published is refused with a logged reason, not reloaded into', async () => {
    const { inner, joined, logged, refused, reloads } = setup({
      joining: true,
      list: releases([CLIENT_1])
    });

    inner.join('p', { assets: 'a2', client: CLIENT_2, sim: 's1' });
    await settle();

    expect(reloads).toEqual([]);
    expect(joined).toEqual([]);
    expect(refused).toEqual(['p']);
    expect(logged.join('\n')).toContain('peer refused before tick 0');
    expect(logged.join('\n')).toContain('no longer published');
  });

  test('an unreadable published list refuses and does not reload', async () => {
    const { inner, refused, reloads } = setup({
      joining: true,
      list: new Error('offline')
    });

    inner.join('p', { assets: 'a2', client: CLIENT_2, sim: 's1' });
    await settle();

    expect(reloads).toEqual([]);
    expect(refused).toEqual(['p']);
  });

  test('the host refuses a peer on another client, and a peer that still differs after the reload is refused before it is announced', async () => {
    const host = setup({ joining: false });
    const after = setup({ joining: true });

    host.inner.join('p', { ...LOCAL, client: CLIENT_2 });
    after.inner.join('q', { ...LOCAL, assets: 'a2' });
    after.inner.join('r', { ...LOCAL, sim: 's2' });
    await settle();

    expect(host.refused).toEqual(['p']);
    expect(host.logged.join('\n')).toContain('differs in client');
    expect(after.logged.join('\n')).toContain('differs in assets');
    expect(after.logged.join('\n')).toContain('differs in sim');
    expect(host.reloads).toEqual([]);
    expect(after.refused).toEqual(['q', 'r']);
    expect(after.reloads).toEqual([]);
    expect(host.joined.concat(after.joined)).toEqual([]);
  });

  test('a refused peer has no frames delivered, no sends, and is not announced as leaving', async () => {
    const { gate, inner, refused } = setup({ joining: false });
    const frames: string[] = [];
    const leaves: string[] = [];

    gate.onFrame((peer) => frames.push(peer));
    gate.onPeerLeave((peer) => leaves.push(peer));
    inner.join('p', undefined);
    inner.frame('p');
    inner.leave('p');
    await settle();

    expect(refused).toEqual(['p']);
    expect(frames).toEqual([]);
    expect(leaves).toEqual([]);
    expect(gate.send('p', 'reliable', Uint8Array.of(1))).toBeInstanceOf(
      UnknownPeerError
    );
    expect(inner.sent).toEqual([]);
    expect(gate.peerVersions?.('p')).toBeUndefined();
  });

  test('a gate closed while the published list is being read neither reloads nor refuses', async () => {
    const { gate, inner, refused, reloads } = setup({ joining: true });

    inner.join('p', { assets: 'a2', client: CLIENT_2, sim: 's1' });
    await gate.close();
    await settle();

    expect(reloads).toEqual([]);
    expect(refused).toEqual([]);
  });

  test('a held-back peer is never listed, never shows its versions and never receives a broadcast', async () => {
    const { gate, inner, refused } = setup({ joining: false });

    inner.join('p', { ...LOCAL, assets: 'a-other' });
    await settle();

    expect(refused).toEqual(['p']);
    expect(gate.peerVersions?.('p')).toBeUndefined();
    expect(gate.peers()).toEqual([]);
    expect([...gate.broadcast('reliable', Uint8Array.of(1)).keys()]).toEqual(
      []
    );
    expect(inner.sent).toEqual([]);
  });

  test('an accepted peer is listed, shows its versions and receives a broadcast', async () => {
    const { gate, inner } = setup({ joining: false });

    inner.join('p', { ...LOCAL });
    await settle();

    expect(gate.peerVersions?.('p')).toEqual(LOCAL);
    expect(gate.peers()).toEqual(['p']);
    expect([...gate.broadcast('reliable', Uint8Array.of(1)).keys()]).toEqual([
      'p'
    ]);
  });
});
