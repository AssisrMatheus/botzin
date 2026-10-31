import {
  type Channel,
  FrameTooLargeError,
  MAX_FRAME_BYTES,
  type Transport,
  UnknownPeerError
} from './transport.ts';

/**
 * The contract every `Transport` implementation must pass, written against the `Transport` interface only. Each
 * peer runs `runContract` on its own transport; the one with the lower `localId` drives the exchange and the other
 * echoes, so two browser pages on one room URL and two in-memory endpoints run the identical code. Frames are
 * opaque test bytes: this file never uses the codec, like the transport.
 */

/** Test knobs. Defaults match the T-017 oracle: 1 000 frames per channel. */
export type ContractOptions = {
  /** Frames sent on each channel. */
  readonly count?: number;
  /** Delay between unreliable frames. Torque's 32 ms tick is the real cadence; this is a stress rate. */
  readonly intervalMs?: number;
  /** Largest round-trip loss accepted on the unreliable channel, 0 to 1. */
  readonly maxLoss?: number;
  /** How long to wait for any single step. */
  readonly stepTimeoutMs?: number;
};

const DEFAULTS = {
  count: 1000,
  intervalMs: 2,
  maxLoss: 0.1,
  stepTimeoutMs: 20_000
} as const;
const KIND = { bye: 5, end: 3, ping: 1, pong: 2, report: 4 } as const;
const CHANNEL_CODE = { reliable: 0, unreliable: 1 } as const satisfies Record<
  Channel,
  number
>;
const CHANNEL_BY_CODE = ['reliable', 'unreliable'] as const;
const BODY_BYTES = 160;
/** kind (1), channel (1), seq (4), sentAt (8). */
const HEADER_BYTES = 14;
const REPORT_BYTES = 14;
const POLL_MS = 5;
/** After the last unreliable frame, how long to wait for stragglers before declaring the rest lost. */
const STRAGGLER_MS = 1500;
/** Time given to a closed peer to show up as left. */
const LEAVE_TIMEOUT_MS = 20_000;
/** Time the responder lets the `bye` frame settle before closing. */
const CLOSE_DELAY_MS = 100;

/** Per-channel numbers: what was sent, echoed, lost and how long the round trip took. */
type ChannelMetrics = {
  readonly echoed: number;
  readonly loss: number;
  readonly oneWayLoss: number;
  readonly rtt: {
    readonly max: number;
    readonly p50: number;
    readonly p95: number;
  };
  readonly sent: number;
};

/** One named pass/fail observation. */
type Check = {
  readonly detail: string;
  readonly name: string;
  readonly pass: boolean;
};

/** Reports whether every check passed. */
const PASS_ALL = (checks: readonly Check[]) =>
  checks.every((check) => check.pass);

/** The deterministic body for a sequence number; both sides can recompute it to detect corruption. */
const makeBody = (seq: number) =>
  Uint8Array.from({ length: BODY_BYTES }, (_, i) => (seq * 31 + i) & 0xff);

/** Builds a ping or pong frame. */
const makeEcho = (
  kind: typeof KIND.ping | typeof KIND.pong,
  channel: Channel,
  seq: number,
  sentAt: number
) => {
  const frame = new Uint8Array(HEADER_BYTES + BODY_BYTES);
  const view = new DataView(frame.buffer);

  frame[0] = kind;
  frame[1] = CHANNEL_CODE[channel];
  view.setUint32(2, seq, true);
  view.setFloat64(6, sentAt, true);
  frame.set(makeBody(seq), HEADER_BYTES);

  return frame;
};

/** Builds a header-only control frame (`end`, `bye`). */
const makeSignal = (
  kind: typeof KIND.bye | typeof KIND.end,
  channel: Channel
) => Uint8Array.from([kind, CHANNEL_CODE[channel]]);

/** Builds the responder's report for one channel. */
const makeReport = (channel: Channel, tally: Tally) => {
  const frame = new Uint8Array(REPORT_BYTES);
  const view = new DataView(frame.buffer);

  frame[0] = KIND.report;
  frame[1] = CHANNEL_CODE[channel];
  view.setUint32(2, tally.received, true);
  view.setUint32(6, tally.outOfOrder, true);
  view.setUint32(10, tally.corrupt, true);

  return frame;
};

/** What one side observed arriving on one channel. */
type Tally = {
  corrupt: number;
  highest: number;
  outOfOrder: number;
  received: number;
};

/** Starts an empty tally. */
const newTally = (): Tally => ({
  corrupt: 0,
  highest: -1,
  outOfOrder: 0,
  received: 0
});

/** Parses a ping/pong frame, or returns undefined when it is the wrong shape. */
const readEcho = (frame: Uint8Array) => {
  if (frame.byteLength !== HEADER_BYTES + BODY_BYTES) {
    return undefined;
  }

  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const seq = view.getUint32(2, true);
  const expected = makeBody(seq);
  const intact = expected.every((byte, i) => frame[HEADER_BYTES + i] === byte);

  return { intact, sentAt: view.getFloat64(6, true), seq };
};

/** Counts one frame into a tally. */
const tallyFrame = (tally: Tally, seq: number, intact: boolean) => {
  tally.received += 1;
  tally.corrupt += intact ? 0 : 1;
  tally.outOfOrder += seq < tally.highest ? 1 : 0;
  tally.highest = Math.max(tally.highest, seq);
};

/** Resolves after a delay. */
const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/** Polls until the condition holds or the timeout passes; returns whether it held. */
const until = async (condition: () => boolean, timeoutMs: number) => {
  const deadline = performance.now() + timeoutMs;

  while (!condition() && performance.now() < deadline) {
    await sleep(POLL_MS);
  }

  return condition();
};

/** Returns the value at a quantile of a sorted list, or 0 for an empty list. */
const quantile = (sorted: readonly number[], q: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;

/**
 * Runs one side of the contract on a transport and resolves with every check and metric. Call it before the
 * first await after creating the transport, so no join event is missed.
 */
export const runContract = async (
  transport: Transport,
  options: ContractOptions = {}
) => {
  const { count, intervalMs, maxLoss, stepTimeoutMs } = {
    ...DEFAULTS,
    ...options
  };
  const checks: Check[] = [];
  const metrics: Partial<Record<Channel, ChannelMetrics>> = {};

  /** Records one observation. */
  const check = (name: string, pass: boolean, detail = '') => {
    checks.push({ detail, name, pass });
  };

  const joins: string[] = [];
  const leaves: string[] = [];
  const unsubscribers = [
    transport.onPeerJoin((peer) => joins.push(peer)),
    transport.onPeerLeave((peer) => leaves.push(peer))
  ];

  const seen = { reliable: newTally(), unreliable: newTally() };
  const echoes = { reliable: newTally(), unreliable: newTally() };
  const rtts = { reliable: [] as number[], unreliable: [] as number[] };
  const reports: Partial<
    Record<Channel, { corrupt: number; outOfOrder: number; received: number }>
  > = {};
  const pendingEnds: Channel[] = [];
  let byeReceived = false;

  /** Handles every frame this side receives, whichever role it plays. */
  const unsubscribeFrames = transport.onFrame((peer, channel, frame) => {
    const kind = frame[0];
    const channelFromFrame = CHANNEL_BY_CODE[frame[1] ?? -1];
    const echo =
      kind === KIND.ping || kind === KIND.pong ? readEcho(frame) : undefined;

    if (
      kind === KIND.ping &&
      echo !== undefined &&
      channelFromFrame === channel
    ) {
      tallyFrame(seen[channel], echo.seq, echo.intact);
      transport.send(
        peer,
        channel,
        makeEcho(KIND.pong, channel, echo.seq, echo.sentAt)
      );
    } else if (
      kind === KIND.pong &&
      echo !== undefined &&
      channelFromFrame === channel
    ) {
      tallyFrame(echoes[channel], echo.seq, echo.intact);
      rtts[channel].push(performance.now() - echo.sentAt);
    } else if (kind === KIND.end && channelFromFrame !== undefined) {
      pendingEnds.push(channelFromFrame);
    } else if (
      kind === KIND.report &&
      channelFromFrame !== undefined &&
      frame.byteLength === REPORT_BYTES
    ) {
      const view = new DataView(
        frame.buffer,
        frame.byteOffset,
        frame.byteLength
      );

      reports[channelFromFrame] = {
        corrupt: view.getUint32(10, true),
        outOfOrder: view.getUint32(6, true),
        received: view.getUint32(2, true)
      };
    } else if (kind === KIND.bye) {
      byeReceived = true;
    } else {
      check(
        'well-formed frame',
        false,
        `unexpected frame kind ${String(kind)} on ${channel}`
      );
    }
  });

  const gotPeer = await until(() => joins.length > 0, stepTimeoutMs);
  const peer = joins[0];

  check(
    'peer joined',
    gotPeer && peer !== undefined,
    gotPeer ? (peer ?? '') : 'timeout'
  );

  if (peer === undefined) {
    unsubscribeFrames();

    return finish(transport, checks, metrics, 'none', unsubscribers);
  }

  await sleep(50);
  check(
    'join reported exactly once',
    joins.length === 1,
    `${String(joins.length)} events`
  );
  check(
    'peers() lists the peer, not self',
    transport.peers().includes(peer) &&
      !transport.peers().includes(transport.localId)
  );

  const role = transport.localId < peer ? 'initiator' : 'responder';

  if (role === 'responder') {
    // Echo until the initiator says bye; replies to `end` with a report.
    await until(() => {
      for (const channel of pendingEnds.splice(0)) {
        transport.send(peer, 'reliable', makeReport(channel, seen[channel]));
      }

      return byeReceived;
    }, stepTimeoutMs * 4);
    check('initiator finished', byeReceived);
    check(
      'reliable frames in order',
      seen.reliable.outOfOrder === 0,
      `${String(seen.reliable.outOfOrder)} out of order`
    );
    check(
      'no corrupt frames received',
      seen.reliable.corrupt + seen.unreliable.corrupt === 0
    );
    await sleep(CLOSE_DELAY_MS);
    unsubscribeFrames();
    await transport.close();

    return finish(transport, checks, metrics, role, unsubscribers);
  }

  // Initiator: API error paths first, they need no cooperation from the peer.
  check(
    'send to unknown peer is an error value',
    transport.send('nobody', 'reliable', new Uint8Array(1)) instanceof
      UnknownPeerError
  );

  for (const channel of ['reliable', 'unreliable'] as const) {
    const oversize = transport.send(
      peer,
      channel,
      new Uint8Array(MAX_FRAME_BYTES[channel])
    );

    check(
      `oversize ${channel} frame is refused`,
      oversize instanceof FrameTooLargeError
    );
  }

  for (const channel of ['reliable', 'unreliable'] as const) {
    const sentAt: number[] = [];
    let refused = 0;

    for (let seq = 0; seq < count; seq++) {
      const result = transport.send(
        peer,
        channel,
        makeEcho(KIND.ping, channel, seq, performance.now())
      );

      sentAt.push(seq);
      refused += 'ok' in result ? 0 : 1;

      if (channel === 'unreliable') {
        await sleep(intervalMs);
      }
    }

    check(
      `${channel}: every send accepted`,
      refused === 0,
      `${String(refused)} refused`
    );

    const all = await until(
      () => echoes[channel].received >= count,
      channel === 'reliable' ? stepTimeoutMs : STRAGGLER_MS
    );

    if (channel === 'reliable') {
      check(
        'reliable: all frames echoed',
        all,
        `${String(echoes.reliable.received)}/${String(count)}`
      );
    }

    transport.send(peer, 'reliable', makeSignal(KIND.end, channel));
    await until(() => reports[channel] !== undefined, stepTimeoutMs);

    const report = reports[channel];
    const sorted = rtts[channel].toSorted((x, y) => x - y);
    const echoed = echoes[channel].received;
    const received = report?.received ?? 0;

    metrics[channel] = {
      echoed,
      loss: 1 - echoed / count,
      oneWayLoss: 1 - received / count,
      rtt: {
        max: sorted.at(-1) ?? 0,
        p50: quantile(sorted, 0.5),
        p95: quantile(sorted, 0.95)
      },
      sent: count
    };
    check(`${channel}: peer reported`, report !== undefined);
    check(
      `${channel}: no corrupt frames`,
      echoes[channel].corrupt === 0 && (report?.corrupt ?? 0) === 0
    );

    if (channel === 'reliable') {
      check(
        'reliable: delivered in order, none lost',
        echoes.reliable.received === count &&
          echoes.reliable.outOfOrder === 0 &&
          received === count &&
          report?.outOfOrder === 0
      );
    } else {
      const loss = 1 - echoed / count;

      check('unreliable: some frames arrive', echoed > 0);
      check(
        'unreliable: loss within tolerance',
        loss <= maxLoss,
        `${(loss * 100).toFixed(2)}% <= ${(maxLoss * 100).toFixed(2)}%`
      );
    }
  }

  transport.send(peer, 'reliable', makeSignal(KIND.bye, 'reliable'));
  check(
    'peer leave reported after it closes',
    await until(() => leaves.includes(peer), LEAVE_TIMEOUT_MS)
  );
  check('peers() empty after leave', transport.peers().length === 0);
  unsubscribeFrames();
  await transport.close();

  return finish(transport, checks, metrics, role, unsubscribers);
};

/** Unsubscribes the contract's listeners and packages the verdict. */
const finish = (
  transport: Transport,
  checks: readonly Check[],
  metrics: Partial<Record<Channel, ChannelMetrics>>,
  role: 'initiator' | 'none' | 'responder',
  unsubscribers: readonly (() => void)[]
) => {
  for (const unsubscribe of unsubscribers) {
    unsubscribe();
  }

  return {
    checks,
    id: transport.localId,
    metrics,
    ok: PASS_ALL(checks),
    role,
    stats: transport.stats()
  };
};

/** Formats one side's verdict as plain text for logs. */
export const formatContractResult = (
  result: Awaited<ReturnType<typeof runContract>>
) =>
  [
    `${result.ok ? 'PASS' : 'FAIL'} ${result.role} ${result.id}`,
    ...result.checks.map(
      (c) =>
        `  ${c.pass ? 'ok  ' : 'FAIL'} ${c.name}${c.detail ? ` (${c.detail})` : ''}`
    )
  ].join('\n');
