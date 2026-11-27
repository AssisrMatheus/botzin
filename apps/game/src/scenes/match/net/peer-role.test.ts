import { encode } from '@botzin/codec/msgpack';
import { createMemoryHub } from '@botzin/transport/memory';
import { expect, test } from 'bun:test';

import { createObserverEnd, createPlayerGate } from './peer-role.ts';

/** Test callback. */
const settle = async () => {
  for (let index = 0; index < 20; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
};

/** Test callback. */
const keys = async () => {
  const pair = await crypto.subtle.generateKey('Ed25519', true, [
    'sign',
    'verify'
  ]);
  return pair;
};

/** Test callback. */
const player = (
  hub: ReturnType<typeof createMemoryHub>,
  id: string,
  pair: CryptoKeyPair,
  extra = {}
) => {
  const joined: string[] = [];
  const got: Uint8Array[] = [];
  const gate = createPlayerGate({
    name: id,
    signer: pair.privateKey,
    transport: hub.join(id),
    verifier: pair.publicKey,
    ...extra
  });
  gate.transport.onPeerJoin((peer) => joined.push(peer));
  gate.transport.onFrame((_peer, _channel, frame) => got.push(frame));
  return { gate, got, joined };
};

test('players admit each other, observers never appear, and unknown peers cannot send', async () => {
  const hub = createMemoryHub();
  const pair = await keys();
  const other = await keys();
  const a = player(hub, 'a', pair);
  const b = player(hub, 'b', pair);
  const frames: Uint8Array[] = [];
  const watcher = createObserverEnd({
    name: 'w',
    /** Test callback. */
    onFrame: (bytes) => frames.push(bytes),
    transport: hub.join('w'),
    verifier: pair.publicKey
  });
  const impostor = player(hub, 'x', other);
  await settle();
  expect(a.joined.sort()).toEqual(['b']);
  expect(a.gate.transport.peers()).toEqual(['b']);
  expect(a.gate.observers()).toBe(1);
  expect(
    watcher
      .players()
      .map((p) => p.peer)
      .sort()
  ).toEqual(['a', 'b']);
  expect(impostor.joined).toEqual([]);
  b.gate.transport.send('a', 'unreliable', new Uint8Array([1, 2]));
  await settle();
  expect(a.got.map((f) => [...f])).toEqual([[1, 2]]);
  expect(frames.map((f) => [...f])).toEqual([[1, 2]]);
});

test('broadcast forwards one copy to observers; bye is forwarded, team chat is not', async () => {
  const hub = createMemoryHub();
  const pair = await keys();
  const a = player(hub, 'a', pair);
  player(hub, 'b', pair);
  player(hub, 'c', pair);
  const frames: Uint8Array[] = [];
  const byes: Uint8Array[] = [];
  const chats: string[] = [];
  createObserverEnd({
    name: 'w',
    /** Test callback. */
    onBye: (bytes) => byes.push(bytes),
    /** Test callback. */
    onChat: (n, t) => chats.push(n + ':' + t),
    /** Test callback. */
    onFrame: (bytes) => frames.push(bytes),
    transport: hub.join('w'),
    verifier: pair.publicKey
  });
  await settle();
  a.gate.transport.broadcast('unreliable', new Uint8Array([9]));
  a.gate.transport.broadcast(
    'reliable',
    encode({ b: new Uint8Array([7]), k: 'bye' })
  );
  a.gate.transport.broadcast(
    'reliable',
    encode({ k: 'chat', team: false, text: 'hi' })
  );
  a.gate.transport.send(
    'b',
    'reliable',
    encode({ k: 'chat', team: true, text: 'teammates only' })
  );
  a.gate.publicChat('all');
  await settle();
  expect(frames).toHaveLength(1);
  expect(byes).toHaveLength(1);
  expect(chats).toEqual(['a:all']);
});

test('setup and handover reach an observer, which can ask again; observers chat both ways', async () => {
  const hub = createMemoryHub();
  const pair = await keys();
  const seen: string[] = [];
  const a = player(hub, 'a', pair, {
    /** Test callback. */
    handover: () => new Uint8Array([4, 5, 6]),
    /** Test callback. */
    onObserverChat: (n: string, t: string) => seen.push(n + ':' + t),
    setup: 'S'
  });
  const setups: string[] = [];
  const resumes: number[][] = [];
  const chats: string[] = [];
  const w1 = createObserverEnd({
    name: 'w1',
    /** Test callback. */
    onFrame: () => undefined,
    /** Test callback. */
    onResume: (bytes) => resumes.push([...bytes]),
    /** Test callback. */
    onSetup: (s) => setups.push(s),
    transport: hub.join('w1'),
    verifier: pair.publicKey
  });
  const w2 = createObserverEnd({
    name: 'w2',
    /** Test callback. */
    onChat: (n, t) => chats.push(n + ':' + t),
    /** Test callback. */
    onFrame: () => undefined,
    transport: hub.join('w2'),
    verifier: pair.publicKey
  });
  await settle();
  expect(setups).toEqual(['S']);
  expect(w1.requestHandover()).toBe(true);
  expect(w1.requestHandover()).toBe(true);
  w1.sendChat('yo');
  await settle();
  expect(resumes).toEqual([
    [4, 5, 6],
    [4, 5, 6]
  ]);
  expect(seen).toEqual(['w1:yo']);
  expect(chats).toEqual(['w1:yo']);
  expect(a.gate.observers()).toBe(2);
  expect(w2.players()).toHaveLength(1);
});

test('observer end reports the end when the last player leaves', async () => {
  const hub = createMemoryHub();
  const pair = await keys();
  const a = player(hub, 'a', pair);
  let ended = 0;
  createObserverEnd({
    name: 'w',
    /** Test callback. */
    onEnd: () => (ended += 1),
    /** Test callback. */
    onFrame: () => undefined,
    transport: hub.join('w'),
    verifier: pair.publicKey
  });
  await settle();
  await a.gate.transport.close();
  await settle();
  expect(ended).toBe(1);
});
