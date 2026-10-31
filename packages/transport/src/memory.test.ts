import { describe, expect, test } from 'bun:test';

import { formatContractResult, runContract } from './contract.ts';
import { createMemoryHub } from './memory.ts';
import { UnknownPeerError } from './transport.ts';

describe('memory transport', () => {
  test('passes the transport contract: 1 000 frames on each channel between two endpoints', async () => {
    const hub = createMemoryHub();
    const a = hub.join('a');
    const b = hub.join('b');
    const results = await Promise.all([
      runContract(a, { intervalMs: 0 }),
      runContract(b, { intervalMs: 0 })
    ]);
    const initiator = results.find((r) => r.role === 'initiator');

    for (const result of results) {
      expect(
        result.checks.filter((c) => !c.pass),
        formatContractResult(result)
      ).toEqual([]);
      expect(result.ok).toBe(true);
    }

    expect(initiator?.metrics.unreliable?.loss).toBe(0);
    expect(initiator?.metrics.reliable?.loss).toBe(0);
    expect(initiator?.metrics.unreliable?.sent).toBe(1000);
    console.info(
      `memory contract: unreliable loss=${String(initiator?.metrics.unreliable?.loss)} rtt_p50_ms=${initiator?.metrics.unreliable?.rtt.p50.toFixed(3) ?? '-'}; reliable loss=${String(initiator?.metrics.reliable?.loss)}`
    );
  });

  test('the unreliable channel drops frames when configured; the reliable one never does', async () => {
    const hub = createMemoryHub({
      /** Records which endpoint saw which frame. */
      random: () => 0.25,
      unreliableLoss: 0.5
    });
    const a = hub.join('a');
    const b = hub.join('b');
    const received: string[] = [];

    b.onFrame((_peer, channel) => received.push(channel));
    await Promise.resolve();
    a.send('b', 'unreliable', new Uint8Array(4));
    a.send('b', 'reliable', new Uint8Array(4));
    await Promise.resolve();
    await Promise.resolve();

    expect(received).toEqual(['reliable']);
  });

  test('broadcast reaches every peer once and reports each outcome', async () => {
    const hub = createMemoryHub();
    const [a, b, c] = [hub.join('a'), hub.join('b'), hub.join('c')];
    const got: string[] = [];

    for (const t of [b, c]) {
      t.onFrame((_peer, _channel, frame) =>
        got.push(`${t.localId}:${String(frame[0])}`)
      );
    }

    await Promise.resolve();
    const results = a.broadcast('reliable', Uint8Array.of(7));

    await Promise.resolve();
    await Promise.resolve();

    expect([...results.keys()].toSorted()).toEqual(['b', 'c']);
    expect(got.toSorted()).toEqual(['b:7', 'c:7']);
  });

  test('send copies the bytes and refuses unknown peers', async () => {
    const hub = createMemoryHub();
    const a = hub.join('a');
    const b = hub.join('b');
    const got: number[] = [];

    b.onFrame((_peer, _channel, frame) => got.push(frame[0] ?? -1));
    await Promise.resolve();
    const buffer = Uint8Array.of(1);

    a.send('b', 'reliable', buffer);
    buffer[0] = 9;
    await Promise.resolve();
    await Promise.resolve();

    expect(got).toEqual([1]);
    expect(a.send('zz', 'reliable', buffer)).toBeInstanceOf(UnknownPeerError);
  });
});
