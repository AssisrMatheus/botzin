import { formatContractResult, runContract } from '@botzin/transport/contract';
import { createRoomCredentials } from '@botzin/transport/room-url';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { deriveFrameKey, deriveRoom, open, seal } from './crypto.ts';
import {
  checkRelayUrl,
  createRelayTransport,
  InvalidRelayUrlError
} from './relay.ts';
import { startRelay } from './test-server.ts';

/** The first build of the Rust relay can take minutes on a cold machine. */
const BUILD_TIMEOUT_MS = 600_000;
let relay: Awaited<ReturnType<typeof startRelay>>;

beforeAll(async () => {
  relay = await startRelay();
}, BUILD_TIMEOUT_MS);

afterAll(() => {
  relay.stop();
});

describe('relay transport', () => {
  test('passes the transport contract: 1 000 frames on each channel through the Rust relay', async () => {
    const credentials = createRoomCredentials();
    /** Joins the shared room. */
    const make = () => createRelayTransport({ ...credentials, url: relay.url });
    const a = make();
    const b = make();
    const results = await Promise.all([
      runContract(a, { intervalMs: 0 }),
      runContract(b, { intervalMs: 0 })
    ]);

    for (const result of results) {
      expect(
        result.checks.filter((c) => !c.pass),
        formatContractResult(result)
      ).toEqual([]);
      expect(result.ok).toBe(true);
    }

    const initiator = results.find((r) => r.role === 'initiator');

    expect(initiator?.metrics.unreliable?.sent).toBe(1000);
    expect(initiator?.metrics.reliable?.loss).toBe(0);
    console.info(
      `relay contract: unreliable loss=${String(initiator?.metrics.unreliable?.loss)} rtt_p50_ms=${initiator?.metrics.unreliable?.rtt.p50.toFixed(3) ?? '-'}; reliable loss=${String(initiator?.metrics.reliable?.loss)}`
    );
  }, 120_000);

  test('a peer with the wrong secret is refused by the relay and never announced', async () => {
    const credentials = createRoomCredentials();
    const intruder = createRoomCredentials();
    const honest = createRelayTransport({ ...credentials, url: relay.url });
    const joined: string[] = [];

    honest.onPeerJoin((peer) => joined.push(peer));
    const wrong = createRelayTransport({
      roomId: credentials.roomId,
      secret: intruder.secret,
      url: relay.url
    });

    wrong.onPeerJoin((peer) => joined.push(peer));
    await Bun.sleep(500);

    expect(joined).toEqual([]);
    expect(honest.peers()).toEqual([]);
    await Promise.all([honest.close(), wrong.close()]);
  });

  test('each peer reads the versions the other declared in its hello before it is announced', async () => {
    const credentials = createRoomCredentials();
    const first = createRelayTransport({
      ...credentials,
      url: relay.url,
      versions: { assets: 'a1', client: 'c1', sim: 's1' }
    });
    const second = createRelayTransport({
      ...credentials,
      url: relay.url,
      versions: { assets: 'a2', client: 'c2', sim: null }
    });
    const seen: [unknown, unknown] = [undefined, undefined];

    first.onPeerJoin((peer) => {
      seen[0] = first.peerVersions(peer);
    });
    second.onPeerJoin((peer) => {
      seen[1] = second.peerVersions(peer);
    });

    const deadline = Date.now() + 10_000;

    while (
      (seen[0] === undefined || seen[1] === undefined) &&
      Date.now() < deadline
    ) {
      await Bun.sleep(10);
    }

    expect(seen[0]).toEqual({ assets: 'a2', client: 'c2', sim: null });
    expect(seen[1]).toEqual({ assets: 'a1', client: 'c1', sim: 's1' });
    await Promise.all([first.close(), second.close()]);
  }, 30_000);

  test('a third and fourth peer in the room each see the others', async () => {
    const credentials = createRoomCredentials();
    const peers = [1, 2, 3].map(() =>
      createRelayTransport({ ...credentials, url: relay.url })
    );
    const got: string[] = [];

    for (const peer of peers) {
      peer.onFrame((from, _channel, frame) =>
        got.push(`${from}:${String(frame[0])}`)
      );
    }

    const deadline = Date.now() + 10_000;

    while (
      peers.some((peer) => peer.peers().length < 2) &&
      Date.now() < deadline
    ) {
      await Bun.sleep(10);
    }

    expect(peers.map((peer) => peer.peers().length)).toEqual([2, 2, 2]);
    expect(peers[0]?.broadcast('reliable', Uint8Array.of(7)).size).toBe(2);
    await Bun.sleep(300);
    expect(got.toSorted()).toEqual(
      [peers[1]?.localId, peers[2]?.localId].map(
        () => `${peers[0]?.localId ?? ''}:7`
      )
    );
    await Promise.all(peers.map((peer) => peer.close()));
  });
});

describe('frame encryption', () => {
  test('the relay sees no plaintext; a wrong key, recipient, channel or tampered byte does not open', async () => {
    const room = await deriveRoom(
      'room-id-room-id-room-id',
      'secret-secret-secret-secret'
    );
    const other = await deriveRoom(
      'room-id-room-id-room-id',
      'another-secret-another-sec'
    );
    const key = await deriveFrameKey(room.base, 'sender');
    const plain = new TextEncoder().encode('TOP SECRET FRAME BYTES');
    const sealed = await seal(key, 'reliable', 5, 'recipient', plain);

    expect(Buffer.from(sealed).includes(Buffer.from('SECRET'))).toBe(false);
    expect(await open(key, 'recipient', 'reliable', sealed)).toMatchObject({
      counter: 5,
      ok: true
    });
    expect(await open(key, 'someone-else', 'reliable', sealed)).toBeInstanceOf(
      Error
    );
    expect(await open(key, 'recipient', 'unreliable', sealed)).toBeInstanceOf(
      Error
    );
    expect(
      await open(
        await deriveFrameKey(other.base, 'sender'),
        'recipient',
        'reliable',
        sealed
      )
    ).toBeInstanceOf(Error);
    expect(
      await open(
        await deriveFrameKey(room.base, 'impostor'),
        'recipient',
        'reliable',
        sealed
      )
    ).toBeInstanceOf(Error);

    const tampered = sealed.slice();

    tampered[20] = (tampered[20] ?? 0) ^ 1;
    expect(await open(key, 'recipient', 'reliable', tampered)).toBeInstanceOf(
      Error
    );
    expect(room.auth).not.toEqual(other.auth);
    expect(room.roomKey).toEqual(other.roomKey);
  });

  test('plain ws:// is refused except to loopback', () => {
    expect(checkRelayUrl('wss://relay.example/')).toMatchObject({ ok: true });
    expect(checkRelayUrl('ws://127.0.0.1:9')).toMatchObject({ ok: true });
    expect(checkRelayUrl('ws://relay.example/')).toBeInstanceOf(
      InvalidRelayUrlError
    );
    expect(checkRelayUrl('http://relay.example/')).toBeInstanceOf(
      InvalidRelayUrlError
    );
    expect(checkRelayUrl('nonsense')).toBeInstanceOf(InvalidRelayUrlError);
  });
});
