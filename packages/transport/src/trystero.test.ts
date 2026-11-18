// The versions on the peer-to-peer transport (versions.md, "Carrying the versions"): its `hello` carries ours, the peer
// is announced only once its own `hello` has arrived and acknowledged ours, and its versions are readable only then.
// Trystero and the peer connection are fakes: the framing, the handshake and the order of events are the real code.
import { describe, expect, test } from 'bun:test';

import { decodeWire, encodeControl } from './frame.ts';
import { createTrysteroTransport } from './trystero.ts';

const MINE = { assets: 'a-1', client: 'c-1', sim: 's-1' };
const THEIRS = { assets: 'a-2', client: 'c-2', sim: null };
const PEER = 'peer-1';

/** A data channel that is open from the start, records what is sent and lets a test deliver frames. */
const fakeChannel = () => {
  const listeners: Record<string, ((event: unknown) => void)[]> = {};
  const sent: Uint8Array[] = [];

  return {
    /** Registers a listener. */
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      (listeners[type] ??= []).push(listener);
    },
    binaryType: 'blob',
    bufferedAmount: 0,
    /** Closes nothing. */
    close: () => undefined,
    /** Delivers one frame as the peer sent it. */
    deliver: (data: Uint8Array) => {
      for (const listener of listeners.message ?? []) {
        listener({ data });
      }
    },
    readyState: 'open',
    /** Records what the transport wrote. */
    send: (data: Uint8Array) => {
      sent.push(data);
    },
    sent
  };
};

/** A Trystero room that admits one peer when the test says so. */
const setup = (declare = true) => {
  const channels: ReturnType<typeof fakeChannel>[] = [];
  const connection = {
    /** Creates the next channel: reliable first, then unreliable. */
    createDataChannel: () => {
      const channel = fakeChannel();

      channels.push(channel);

      return channel;
    }
  };
  const room = {
    /** The one peer's connection. */
    getPeers: () => ({ [PEER]: connection }),
    /** Leaving closes nothing here. */
    leave: () => Promise.resolve(),
    onPeerJoin: undefined as ((peer: string) => void) | undefined,
    onPeerLeave: undefined as ((peer: string) => void) | undefined
  };
  const transport = createTrysteroTransport({
    joinRoom: (() => room) as never,
    roomId: 'room',
    secret: 'secret',
    versions: declare ? MINE : undefined
  });
  const joined: string[] = [];

  transport.onPeerJoin((peer) => joined.push(peer));
  room.onPeerJoin?.(PEER);

  const reliable = channels[0];

  if (reliable === undefined) {
    throw new Error('the link opens its channels when the peer is admitted');
  }

  return {
    /** The ack the peer sends once it has our hello. */
    ack: () => {
      reliable.deliver(encodeControl('ack'));
    },
    /** The peer's hello, with its versions. */
    hello: () => {
      reliable.deliver(encodeControl('hello', THEIRS));
    },
    joined,
    reliable,
    transport
  };
};

describe('trystero transport versions', () => {
  test('its hello carries the versions it was given, and none when it was given none', () => {
    const carrying = setup(true);
    const bare = setup(false);
    const first = carrying.reliable.sent[0];
    const bareFirst = bare.reliable.sent[0];

    expect(first && decodeWire(first, 'reliable')).toMatchObject({
      kind: 'hello',
      versions: MINE
    });
    expect(bareFirst && decodeWire(bareFirst, 'reliable')).not.toHaveProperty(
      'versions'
    );
  });

  test('a peer is announced only after its hello and its ack, in either order, and shows the versions it declared', () => {
    const helloFirst = setup();

    helloFirst.hello();
    expect(helloFirst.joined).toEqual([]);
    helloFirst.ack();
    expect(helloFirst.joined).toEqual([PEER]);
    expect(helloFirst.transport.peerVersions(PEER)).toEqual(THEIRS);

    const ackFirst = setup();

    ackFirst.ack();
    expect(ackFirst.joined).toEqual([]);
    expect(ackFirst.transport.peers()).toEqual([]);
    ackFirst.hello();
    expect(ackFirst.joined).toEqual([PEER]);
    expect(ackFirst.transport.peerVersions(PEER)).toEqual(THEIRS);
  });

  test('versions are not exposed before the peer is announced', () => {
    const { hello, transport } = setup();

    hello();

    expect(transport.peerVersions(PEER)).toBeUndefined();
  });

  test('a hello answers with an ack', () => {
    const { hello, reliable } = setup();
    const before = reliable.sent.length;

    hello();

    const reply = reliable.sent[before];

    expect(reply && decodeWire(reply, 'reliable')).toMatchObject({
      kind: 'ack'
    });
  });
});
