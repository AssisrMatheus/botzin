// T-528 oracle (client half; ADR 0062, INV-NET-007, INV-NET-009): two rollback peers on the real simulation module run
// the ranked commit-reveal, record and sign their replays while exchanging chunk signatures beside the net messages,
// and export at the confirmed verdict a replay the validator module accepts, ranked, with every chunk signed. A forged
// signature reports nothing; a match with a CPU seat, a sandbox, an observer or one person never runs the ranked side.
import { decode, encode } from '@botzin/codec/msgpack';
import { contentKeys } from '@botzin/snapshot/snapshot';
import { SEAT_GRACE_MS } from '@botzin/transport/classic-room';
import { describe, expect, test } from 'bun:test';

import type { NetSession, SeatDeparture } from '../../sim/sim-wasm.ts';

import content from '../../../../../../../packages/game-schema/fixtures/content.mvp.json';
import { createInputSource } from '../../sim/input-source.ts';
import { hotSeatSetup } from '../../sim/match-setup.ts';
import { createFireScript } from '../../sim/scripted-inputs.ts';
import { loadSimWasm } from '../../sim/sim-wasm.ts';
import { createNetDriver } from '../net-driver.ts';
import { hexOf, readRankFrame } from './handshake.ts';
import {
  CHUNK_TICKS,
  createRankedMatch,
  DEPARTURE_GRACE,
  GUEST,
  rankedEligible,
  type RankedReport,
  type RankedSession,
  type RankKeyRegistration,
  sha256Hex
} from './ranked-match.ts';

// Built by `pnpm build` of `@botzin/sim` and `@botzin/validator` (`rust-gate build-wasm`); `test` depends on `^build`.
const ROOT = new URL('../../../../../../../', import.meta.url);
const SIM_WASM = new URL('packages/sim/dist/botzin_sim.wasm', ROOT);
const VALIDATOR_WASM = new URL(
  'packages/validator/dist/botzin_validator.wasm',
  ROOT
);
const CELLS = 256 * 256;
const CONTENT = JSON.stringify(content);
const TICK_MS = 32;

/** A flat `.ter` v3 file: every height 0, one material (the same synthetic file as the Rust tests). */
const flatTerrain = () => {
  const bytes = new Uint8Array(1 + CELLS * 2 + CELLS + 11 + CELLS + 8);

  bytes[0] = 3;
  bytes.fill(0x80, 1 + CELLS * 2, 1 + CELLS * 3);
  bytes.set([3, 114, 111, 99], 1 + CELLS * 3);
  bytes.fill(255, 1 + CELLS * 3 + 11, 1 + CELLS * 4 + 11);

  return bytes;
};

/** The validator module's exports this test calls. */
type ValidatorExports = {
  readonly botzin_validator_alloc: (length: number) => number;
  readonly botzin_validator_dealloc: (pointer: number, length: number) => void;
  readonly botzin_validator_report_len: () => number;
  readonly botzin_validator_report_ptr: () => number;
  readonly botzin_validator_validate_ranked: (
    ...arguments_: number[]
  ) => number;
  readonly botzin_validator_validate_recovered: (
    ...arguments_: number[]
  ) => number;
  readonly memory: WebAssembly.Memory;
};

/** Re-simulates `replay` ranked in the validator module: its code and report line. */
const validateRanked = async (
  documents: readonly [Uint8Array, Uint8Array, Uint8Array],
  replay: Uint8Array,
  evidence?: unknown
) => {
  const { instance } = await WebAssembly.instantiate(
    await Bun.file(VALIDATOR_WASM).arrayBuffer(),
    {}
  );
  const exported = instance.exports as unknown as ValidatorExports;
  const [contentBytes, terrain, shapes] = documents;
  /** The manifest entry of a document the validator holds as played. */
  const entry = async (bytes: Uint8Array) => {
    const hash = await sha256Hex(bytes);

    return { sha256: hash, sourceSha256: hash };
  };
  const manifest = new TextEncoder().encode(
    JSON.stringify({
      content: await entry(contentBytes),
      format: 'botzin-sim-docs',
      shapes: await entry(shapes),
      terrain: await entry(terrain),
      version: 1
    })
  );
  const buffers = [
    manifest,
    contentBytes,
    terrain,
    shapes,
    replay,
    ...(evidence === undefined
      ? []
      : [new TextEncoder().encode(JSON.stringify(evidence))])
  ].map((bytes) => {
    const pointer = exported.botzin_validator_alloc(bytes.length);

    new Uint8Array(exported.memory.buffer, pointer, bytes.length).set(bytes);

    return [pointer, bytes.length] as const;
  });
  const code = (
    evidence === undefined
      ? exported.botzin_validator_validate_ranked
      : exported.botzin_validator_validate_recovered
  )(...buffers.flat());
  const report = new TextDecoder().decode(
    new Uint8Array(
      exported.memory.buffer,
      exported.botzin_validator_report_ptr(),
      exported.botzin_validator_report_len()
    )
  );

  for (const [pointer, length] of buffers) {
    exported.botzin_validator_dealloc(pointer, length);
  }

  return { code, report };
};

/** A decoded reliable frame's value. */
const valueOf = (frame: Uint8Array) => {
  const decoded = decode(frame);

  return 'ok' in decoded ? decoded.value : undefined;
};

/** A storage over a map. */
const memoryStorage = () => {
  const map = new Map<string, string>();

  return {
    /** Reads a key. */
    getItem: (key: string) => map.get(key) ?? null,
    map,
    /** Removes a key. */
    removeItem: (key: string) => {
      map.delete(key);
    },
    /** Writes a key. */
    setItem: (key: string, value: string) => {
      map.set(key, value);
    }
  };
};

/** Silent logging. */
const log = {
  /** Drops the line. */
  debug: () => undefined,
  /** Drops the line. */
  warn: () => undefined
};

/**
 * Two ranked peers on the real module: the commit-reveal over an in-memory reliable channel, then rollback sessions
 * created from its seed with the signed replay attached. `tamper` may change a reliable frame on its way.
 */
const rankedPair = async (
  tamper: (frame: Uint8Array, to: number) => Uint8Array = (frame) => frame,
  legacy = false
) => {
  const simBytes = await Bun.file(SIM_WASM).bytes();
  const terrain = flatTerrain();
  const contentBytes = new TextEncoder().encode(CONTENT);
  const modules = await Promise.all([
    loadSimWasm(simBytes),
    loadSimWasm(simBytes)
  ]);
  const setup = hotSeatSetup('world_1', [1, 2], 1);
  const documents = Promise.all([
    sha256Hex(simBytes),
    sha256Hex(contentBytes),
    sha256Hex(terrain),
    sha256Hex(new Uint8Array(0))
  ]).then(([simBuild, contentHash, terrainHash, shapes]) => ({
    content: contentHash,
    shapes,
    simBuild,
    terrain: terrainHash,
    versions: { assets: 'dev', client: 'dev', sim: 'dev' }
  }));
  const clock = { now: 0 };
  const reports: RankedReport[][] = [[], []];
  const registrations: RankKeyRegistration[][] = [[], []];
  const losses: { client: number; epoch: number; from: number }[] = [];
  const returns: { client: number; epoch: number; to: number }[] = [];
  const storages = [memoryStorage(), memoryStorage()];
  /** Opens the ranked shell for a fresh page over that device's durable launch. */
  const openRanked = (index: number) => {
    const module = modules[index];

    if (module === undefined || module instanceof Error)
      throw module ?? new Error('no module');

    return createRankedMatch({
      botsPerClient: setup.settings.playersPerClient,
      crypto: module.rankedCrypto,
      documents,
      identity: Promise.resolve(
        index === 0 ? GUEST : { account: 'acc-1', level: 2 as const }
      ),
      log,
      /** Captures the continuing client's authenticated loss boundary. */
      loss: (client, epoch, from) => {
        losses.push({ client, epoch, from });
      },
      /** The test clock. */
      now: () => clock.now,
      people: [0, 1],
      /** Keeps the registration. */
      register: (registration) => {
        registrations[index]?.push(registration);
      },
      /** Keeps the report. */
      report: (report) => {
        reports[index]?.push(report);
      },
      /** Captures the returning device's independently authenticated boundary. */
      resume: (epoch, to) => {
        returns.push({ client: index, epoch, to });
      },
      roomId: 'room-1',
      setup,
      storage: storages[index],
      /** A fixed wall clock. */
      wall: () => 1_764_500_000_000
    });
  };
  const ranked = [0, 1].map(openRanked);
  const [first, second] = ranked;

  if (!first || !second) throw new Error('no ranked side');

  await documents;
  await Promise.resolve();

  const inbox: { frame: Uint8Array; to: number }[] = [];
  const away = new Set<number>();
  /** Puts frames from `from` on the reliable channel to the other peer. */
  const send = (from: number, frames: Error | readonly Uint8Array[]) => {
    if (frames instanceof Error) throw frames;
    if (!away.has(1 - from))
      for (const frame of frames) inbox.push({ frame, to: 1 - from });
  };
  /** Delivers every frame in flight, and the answers they cause. */
  const deliver = () => {
    for (let message = inbox.shift(); message; message = inbox.shift()) {
      const peer = ranked[message.to];

      send(
        message.to,
        peer?.receive(valueOf(tamper(message.frame, message.to))) ?? []
      );
    }
  };

  for (const [index, peer] of ranked.entries()) {
    const opened = peer.join(index, () => undefined);

    send(index, opened instanceof Error ? opened : opened.frames);
  }
  deliver();

  /** Opens the same seeded simulation with either a new launch or a returning seat's recorder. */
  const openSession = (index: number, replacement = false) => {
    const peer = ranked[index];
    if (!peer) throw new Error('no ranked page');
    const module = modules[index];

    if (module === undefined || module instanceof Error)
      throw new Error('no module');

    const setupText = JSON.stringify({ ...setup, seed: peer.seed() });
    const session = module.createNetSession(
      { content: CONTENT, setup: setupText, terrain },
      index
    );

    if (session instanceof Error) throw session;

    peer.attach(
      legacy ? { ...session, recovery: undefined } : session,
      setupText,
      replacement
    );

    return session;
  };
  const sessions = ranked.map((_, index) => openSession(index));
  const netInbox: { at: number; bytes: Uint8Array; to: number }[] = [];
  /** Builds a clocked rollback driver for the current session at the seat. */
  const openDriver = (session: NetSession, index: number) =>
    createNetDriver({
      inputs: createInputSource({
        clientIds: [index],
        /** The test never holds the keyboard trigger. */
        fireHeld: () => false,
        script: createFireScript({ client: index, holdTicks: 10, shots: 1 })
      }),
      keys: contentKeys(content),
      /** The test clock. */
      now: () => clock.now,
      /** The test reads no tick. */
      onTick: () => undefined,
      /** Puts the net message on the link, one round later. */
      send: (bytes) => {
        if (!away.has(1 - index))
          netInbox.push({
            at: clock.now + TICK_MS,
            bytes: ranked[index]?.sendInput(bytes) ?? bytes,
            to: 1 - index
          });
      },
      session
    });
  const drivers = sessions.map(openDriver);
  let round = 0;

  /** Runs `rounds` frames on both peers: net messages, a tick each, then the ranked step's frames. */
  const run = (rounds: number) => {
    for (let count = 0; count < rounds; count += 1) {
      round += 1;
      clock.now = round * TICK_MS;

      for (const message of netInbox.splice(0)) {
        if (message.at <= clock.now) {
          const input = ranked[message.to]?.receiveInput(
            1 - message.to,
            message.bytes
          );
          if (input) drivers[message.to]?.receive(input);
        } else netInbox.push(message);
      }

      for (const [index, driver] of drivers.entries())
        if (!away.has(index)) driver.advance(TICK_MS);
      for (const [index, peer] of ranked.entries())
        if (!away.has(index)) send(index, peer.step());
      deliver();
    }
  };

  /** Removes the seat's link. Pending packets to or from it were lost with the real transport. */
  const disconnect = (index: number) => {
    away.add(index);
    netInbox.length = 0;
    const live = sessions[1 - index];
    if (!live) throw new Error('no continuing session');
    const firstNeutral = live.peerContiguous(index) + 1;
    const cut = ranked[1 - index]?.cut(index);
    if (!cut) expect(live.peerLeft()).toBeUndefined();
    else expect(cut.code).toBe(0);
    return (cut?.boundary ?? firstNeutral - 1) + 1;
  };
  /** The returning page adopts the current history, then both sides exchange their retained evidence. */
  const reconnect = async (index: number, reload = false) => {
    if (reload) {
      const fresh = openRanked(index);
      ranked[index] = fresh;
      await documents;
      await Promise.resolve();
      const opened = fresh.join(index, () => undefined);
      expect(opened instanceof Error ? false : opened.ready).toBe(true);
    }
    const live = sessions[1 - index];
    const page = ranked[index];
    if (!live || !page) throw new Error('missing continuing or returning page');
    const history = live.exportResume();
    if (history instanceof Error) throw history;
    const proof = ranked[1 - index]?.exportProof();
    const old = sessions[index];
    const replacement = openSession(index, true);
    page.importProof(proof);
    expect(replacement.mergeResume(history)).toBeUndefined();
    page.adopted();
    old?.free();
    sessions[index] = replacement;
    drivers[index] = openDriver(replacement, index);
    away.delete(index);
    for (const [from, side] of ranked.entries()) send(from, side.rejoin());
    deliver();
    return replacement.stats().confirmedTick;
  };

  return {
    clock,
    disconnect,
    documents: [contentBytes, terrain, new Uint8Array(0)] as const,
    drivers,
    losses,
    ranked,
    reconnect,
    registrations,
    reports,
    returns,
    run,
    sessions: sessions,
    setup,
    storages
  };
};

describe('the ranked match (T-528)', () => {
  test('two peers settle one seed by commit-reveal, sign every chunk and export a replay the validator accepts', async () => {
    const pair = await rankedPair();
    const [first, second] = pair.ranked;

    expect(first?.settled()).toBe(true);
    expect(second?.settled()).toBe(true);
    expect(first?.seed()).toEqual(second?.seed() ?? [0, 0]);
    expect(first?.seed()).not.toEqual(pair.setup.seed);
    // A reload of the page finds the settled launch, with its secret, until the report.
    expect(pair.storages[0]?.map.get('botzin.ranked.v1:room-1')).toBeDefined();
    // Each seat registered its own key and commitment, and the match id both seats derive, before tick 0 (T-528).
    expect(pair.registrations.map((list) => list.length)).toEqual([1, 1]);
    expect(pair.sessions.map((session) => session.replayTick())).toEqual([
      0, 0
    ]);

    pair.run(700);

    // The verdict is confirmed at tick 610 on both pages: the replay closes on the next whole checkpoint, 630.
    for (const [index, peer] of pair.ranked.entries()) {
      const latest = pair.drivers[index]?.latest();

      peer.verdict(610, latest instanceof Error ? undefined : latest);
    }
    expect(pair.reports.map((list) => list.length)).toEqual([0, 0]);

    pair.run(60);

    const [reportA, reportB] = pair.reports.map((list) => list[0]);

    expect(pair.reports.map((list) => list.length)).toEqual([1, 1]);
    if (!reportA || !reportB) throw new Error('no report');
    // Both seats export the same bytes and the same match id (`botzin_net_replay_match_id`, hex).
    expect(reportA.replay).toEqual(reportB.replay);
    expect(reportA.matchId).toMatch(/^[\da-f]{64}$/u);
    expect(reportA.matchId).toBe(reportB.matchId);
    expect(reportA.endedAtMs).toBe(1_764_500_000_000);
    expect(reportA.claim.botsPerClient).toBe(1);
    expect(reportA.claim.seats.map(({ seat }) => seat)).toEqual([0, 1]);
    // The registrations name the reported match and the header's own seat keys and commitments, seat by seat.
    const header = (
      valueOf(reportA.replay) as {
        header: {
          start: { seats: { commit: ArrayBuffer; key: ArrayBuffer }[] };
        };
      }
    ).header.start.seats.map(({ commit, key }) => ({
      commit: hexOf(new Uint8Array(commit)),
      key: hexOf(new Uint8Array(key))
    }));
    expect(pair.registrations.flat()).toEqual(
      header.map((seat) => ({ ...seat, matchId: reportA.matchId }))
    );
    // The launch is forgotten once reported.
    expect(pair.storages[0]?.map.size).toBe(0);

    const verdict = await validateRanked(pair.documents, reportA.replay);

    expect(verdict.report).toStartWith(
      `VALID ticks=${String(CHUNK_TICKS * 21)}`
    );
    expect(verdict.code).toBe(0);
    // The header carries the guest and the account at its committed level (ADR 0062, Decision 2).
    expect(verdict.report).toContain('level:1');
    expect(verdict.report).toContain('level:2');
  }, 60_000);

  for (const end of ['reconnected', 'reloaded', 'time-expired'] as const) {
    test(`a ${end} seat produces ranked scores with directory-certified absence`, async () => {
      const returns = end !== 'time-expired';
      const pair = await rankedPair();
      const live = pair.sessions[0];
      if (!live) throw new Error('missing recording seat');
      expect(live.recovery).toBeDefined();
      pair.run(100);
      const first = pair.disconnect(1);
      // A slow directory delivers its expiry 32 ticks after the full wall-clock grace.
      pair.run(returns ? 125 : Math.ceil(SEAT_GRACE_MS / TICK_MS) + 32);
      if (returns) await pair.reconnect(1, end === 'reloaded');
      else
        expect(
          live.departAt(1, live.stats().confirmedTick - 32)
        ).toBeUndefined();
      const verdictTick = returns ? 610 : live.stats().confirmedTick + 10;
      pair.run(returns ? 475 : 45);
      const frame = pair.drivers[0]?.latest();
      pair.ranked[0]?.verdict(
        verdictTick,
        frame instanceof Error ? undefined : frame
      );
      pair.run(240);
      const report = pair.reports[0]?.[0];
      if (!report) throw new Error('continuing seat produced no ranked report');
      expect(pair.losses).toEqual([{ client: 1, epoch: 1, from: first }]);
      expect(pair.returns.length).toBe(returns ? 1 : 0);
      const evidence = {
        absences: [
          { client: 1, from: first, key: null, to: pair.returns[0]?.to ?? null }
        ],
        matchId: report.matchId
      };
      const accepted = await validateRanked(
        pair.documents,
        report.replay,
        evidence
      );
      expect(accepted.report).toStartWith('VALID');
      expect(accepted.code).toBe(0);
      const forged = valueOf(report.replay.slice()) as {
        recovery: [number, number, number, ArrayBuffer, ArrayBuffer][][];
      };
      const signature = forged.recovery[1]?.[0]?.[4];
      if (!signature) throw new Error('no epoch-ending receipt in replay');
      new Uint8Array(signature).fill(0);
      expect(
        (await validateRanked(pair.documents, encode(forged), evidence)).code
      ).not.toBe(0);
      expect(
        (await validateRanked(pair.documents, report.replay)).code
      ).not.toBe(0);
      expect(
        (
          await validateRanked(pair.documents, report.replay, {
            ...evidence,
            absences: []
          })
        ).code
      ).not.toBe(0);
    }, 60000);
  }

  test('either restored seat can report both players’ alternating absences from proofs carried in the handovers', async () => {
    const pair = await rankedPair();
    pair.run(100);
    for (const seat of [1, 0]) {
      pair.disconnect(seat);
      pair.run(90);
      await pair.reconnect(seat, true);
      pair.run(105);
    }
    pair.run(220);
    for (const [index, side] of pair.ranked.entries()) {
      const frame = pair.drivers[index]?.latest();
      side.verdict(610, frame instanceof Error ? undefined : frame);
    }
    pair.run(240);
    expect(pair.losses.map((loss) => loss.client)).toEqual([1, 0]);
    for (const reports of pair.reports) {
      const report = reports[0];
      if (!report) throw new Error('the restored recorder could not report');
      const absences = pair.losses.map((loss) => ({
        client: loss.client,
        from: loss.from,
        key: null,
        to: pair.returns.find(
          (back) => back.client === loss.client && back.epoch === loss.epoch
        )?.to
      }));
      const accepted = await validateRanked(pair.documents, report.replay, {
        absences,
        matchId: report.matchId
      });
      expect(accepted.report).toStartWith('VALID');
      expect(accepted.code).toBe(0);
    }
  }, 60000);

  test('the migrated recorder signs its own ending receipt while the original recorder is away through expiry', async () => {
    const pair = await rankedPair();
    pair.run(100);
    pair.disconnect(1);
    pair.run(90);
    await pair.reconnect(1, true);
    pair.run(105);
    pair.disconnect(0);
    pair.run(Math.ceil(SEAT_GRACE_MS / TICK_MS) + 32);
    const survivor = pair.sessions[1];
    if (!survivor) throw new Error('missing survivor');
    const end = survivor.stats().confirmedTick;
    expect(survivor.departAt(0, end - 32)).toBeUndefined();
    const frame = pair.drivers[1]?.latest();
    pair.ranked[1]?.verdict(end, frame instanceof Error ? undefined : frame);
    pair.run(240);
    const report = pair.reports[1]?.[0];
    if (!report)
      throw new Error(
        'absent opponent prevented the migrated recorder from closing its own epoch'
      );
    const absences = pair.losses.map((loss) => ({
      client: loss.client,
      from: loss.from,
      key: null,
      to:
        pair.returns.find(
          (back) => back.client === loss.client && back.epoch === loss.epoch
        )?.to ?? null
    }));
    const accepted = await validateRanked(pair.documents, report.replay, {
      absences,
      matchId: report.matchId
    });
    expect(accepted.report).toStartWith('VALID');
    expect(accepted.code).toBe(0);
  }, 60000);

  test('a forged chunk signature makes the page that received it report nothing', async () => {
    let forged = false;
    const pair = await rankedPair((frame, to) => {
      const value = readRankFrame(valueOf(frame));

      if (to !== 0 || forged || value?.t !== 's') return frame;
      forged = true;
      const [first, ...rest] = value.s;

      if (!first) return frame;
      const signature = new Uint8Array(first[1]);

      signature[0] = (signature[0] ?? 0) ^ 1;

      return encode({ ...value, s: [[first[0], signature], ...rest] });
    });

    pair.run(700);
    for (const [index, peer] of pair.ranked.entries()) {
      const latest = pair.drivers[index]?.latest();

      peer.verdict(610, latest instanceof Error ? undefined : latest);
    }
    pair.run(300);

    expect(forged).toBe(true);
    expect(pair.ranked[0]?.disabled()).toBe(true);
    expect(pair.reports[0]).toEqual([]);
  }, 60_000);

  test('a seat that reveals another nonce refuses the match before tick 0', async () => {
    const simBytes = await Bun.file(SIM_WASM).bytes();
    const module = await loadSimWasm(simBytes);

    if (module instanceof Error) throw module;

    /** A ranked side of room `index` whose documents are never needed. */
    const make = (index: number) =>
      createRankedMatch({
        botsPerClient: 1,
        crypto: module.rankedCrypto,
        documents: Promise.reject(new Error('not needed')),
        identity: Promise.resolve(GUEST),
        log,
        people: [0, 1],
        /** Reports go nowhere. */
        report: () => undefined,
        roomId: `room-${String(index)}`,
        setup: { seed: [1, 2] }
      });
    const a = make(0);
    const b = make(1);

    for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();

    const openedA = a.join(0, () => undefined);
    const openedB = b.join(1, () => undefined);

    if (openedA instanceof Error || openedB instanceof Error)
      throw new Error('refused at join');

    // B learns A's commitment and answers with its commitment and its reveal.
    const answer = b.receive(valueOf(openedA.frames[0] ?? new Uint8Array()));

    if (answer instanceof Error) throw answer;

    const reveal = answer
      .map(valueOf)
      .find((value) => readRankFrame(value)?.t === 'r');
    const commitB = answer
      .map(valueOf)
      .find((value) => readRankFrame(value)?.t === 'c');

    expect(a.receive(commitB)).not.toBeInstanceOf(Error);

    const swapped = readRankFrame(reveal);

    if (swapped?.t !== 'r') throw new Error('no reveal');
    const refused = a.receive({ ...swapped, n: new Uint8Array(32).fill(9) });

    expect(refused).toBeInstanceOf(Error);
    expect(a.settled()).toBe(false);
    expect(a.join(0, () => undefined)).toBeInstanceOf(Error);
  });
});

/** Fixed documents for a ranked side whose header is never validated. */
const FAKE_DOCUMENTS = Promise.resolve({
  content: 'c',
  shapes: 's',
  simBuild: 'b',
  terrain: 't',
  versions: { assets: 'dev', client: 'dev', sim: 'dev' }
});

/**
 * Two ranked sides of room `roomId` on the real module's crypto, their commit-reveal settled over an in-memory channel;
 * no session yet. `storages` keep each page's stored launch.
 */
const settledRanked = async (roomId: string) => {
  const module = await loadSimWasm(await Bun.file(SIM_WASM).bytes());

  if (module instanceof Error) throw module;

  const reports: RankedReport[][] = [[], []];
  const registrations: RankKeyRegistration[][] = [[], []];
  const storages = [memoryStorage(), memoryStorage()];
  /** A ranked side of seat `index`. */
  const make = (index: number) =>
    createRankedMatch({
      botsPerClient: 1,
      crypto: module.rankedCrypto,
      documents: FAKE_DOCUMENTS,
      identity: Promise.resolve(GUEST),
      log,
      people: [0, 1],
      /** Keeps the registration. */
      register: (registration) => {
        registrations[index]?.push(registration);
      },
      /** Keeps the report. */
      report: (report) => {
        reports[index]?.push(report);
      },
      roomId,
      setup: { seed: [1, 2] },
      storage: storages[index]
    });
  const sides = [make(0), make(1)];

  for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();

  const inbox: { frame: Uint8Array; to: number }[] = [];
  /** Puts frames from `from` on the channel to the other side. */
  const send = (from: number, frames: Error | readonly Uint8Array[]) => {
    if (frames instanceof Error) throw frames;
    for (const frame of frames) inbox.push({ frame, to: 1 - from });
  };

  for (const [index, side] of sides.entries()) {
    const opened = side.join(index, () => undefined);

    send(index, opened instanceof Error ? opened : opened.frames);
  }
  for (let message = inbox.shift(); message; message = inbox.shift())
    send(message.to, sides[message.to]?.receive(valueOf(message.frame)) ?? []);

  return { module, registrations, reports, sides, storages };
};

/**
 * A recording session that has confirmed through tick `recorded`: `signed` says which seat signatures it holds. It
 * counts the recorder calls the ranked side makes.
 */
const fakeSession = ({
  departures = [],
  recorded = CHUNK_TICKS * 21,
  signed
}: {
  readonly departures?: readonly SeatDeparture[];
  readonly recorded?: number;
  readonly signed: (seat: number, tick: number) => boolean;
}) => {
  const calls = { added: 0, signer: 0, start: 0 };
  const session: RankedSession = {
    /** Counts a received signature, kept. */
    addReplaySignature: () => {
      calls.added += 1;

      return 0;
    },
    /** The agreed departures. */
    departures: () => departures,
    /** Some replay bytes. */
    exportReplay: () => new Uint8Array([1, 2, 3]),
    /** A fixed match id. */
    replayMatchId: () => new Uint8Array(32).fill(7),
    /** A signature when `signed` says the seat holds one. */
    replaySignature: (seat, tick) =>
      signed(seat, tick) ? new Uint8Array(64).fill(seat + 1) : undefined,
    /** Signs nothing more. */
    replaySignEnd: () => undefined,
    /** Counts the signer. */
    replaySigner: () => {
      calls.signer += 1;

      return undefined;
    },
    /** The last recorded tick. */
    replayTick: () => recorded,
    /** Counts the start. */
    startReplay: () => {
      calls.start += 1;

      return undefined;
    }
  };

  return { calls, session };
};

// INV-NET-007: a page whose session takes history it did not stamp never signs; a report goes only with every
// signature the validator needs.
describe('ranked integrity across absence and recovery', () => {
  /** Supplies a signature for every seat and tick. */
  const allSigned = () => true;
  test('INV-NET-007: a replacement session records nothing, never signs, and the page reports nothing', async () => {
    const { reports, sides } = await settledRanked('room-replace');
    const [side] = sides;
    const first = fakeSession({ signed: allSigned });
    const replacement = fakeSession({ signed: allSigned });

    if (!side) throw new Error('no side');
    side.attach(first.session, '{}');
    expect(first.calls).toEqual({ added: 0, signer: 1, start: 1 });

    // The session is rebuilt from a peer's history (its own neutral time away included).
    side.attach(replacement.session, '{}', true);

    expect(replacement.calls).toEqual({ added: 0, signer: 0, start: 0 });
    expect(side.disabled()).toBe(true);
    expect(side.step()).toEqual([]);
    expect(side.rejoin()).toEqual([]);
    side.verdict(610, undefined);
    side.step();
    expect(reports[0]).toEqual([]);
  });

  test('INV-NET-007: a page reloaded mid-match keeps the seed but never signs, registers or reports', async () => {
    const { module, sides, storages } = await settledRanked('room-reload');
    const reports: RankedReport[] = [];
    const registrations: RankKeyRegistration[] = [];
    const reloaded = createRankedMatch({
      botsPerClient: 1,
      crypto: module.rankedCrypto,
      documents: FAKE_DOCUMENTS,
      identity: Promise.resolve(GUEST),
      log,
      people: [0, 1],
      /** Keeps the registration. */
      register: (registration) => {
        registrations.push(registration);
      },
      /** Keeps the report. */
      report: (report) => {
        reports.push(report);
      },
      roomId: 'room-reload',
      setup: { seed: [1, 2] },
      storage: storages[0]
    });
    const fake = fakeSession({ signed: allSigned });

    for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();

    expect(reloaded.settled()).toBe(true);
    expect(reloaded.seed()).toEqual(sides[0]?.seed() ?? [0, 0]);
    reloaded.attach(fake.session, '{}');
    expect(fake.calls).toEqual({ added: 0, signer: 0, start: 0 });
    expect(registrations).toEqual([]);
    reloaded.verdict(610, undefined);
    expect(reloaded.step()).toEqual([]);
    expect(reports).toEqual([]);
  });

  test('a legacy module discards incomplete signatures after a confirmed absence', async () => {
    const pair = await rankedPair(undefined, true);
    const [first] = pair.ranked;

    if (!first) throw new Error('no ranked side');

    pair.run(100);
    // Peer 0's session confirmed a filler for seat 1 from tick 100: its signatures from the checkpoint at 120 on are
    // not evidence, even the ones seat 1 really sent.
    first.absent(1, 100);
    pair.run(600);
    for (const [index, peer] of pair.ranked.entries()) {
      const latest = pair.drivers[index]?.latest();

      peer.verdict(610, latest instanceof Error ? undefined : latest);
    }
    // Five frames, far inside `VERDICT_WAIT_MS`: the page does not wait for the absent seat's closing signature.
    pair.run(5);

    expect(first.disabled()).toBe(true);
    expect(pair.reports[0]).toEqual([]);
    // The launch is forgotten: this match can no longer report from this page.
    expect(pair.storages[0]?.map.size).toBe(0);
    // A page that was not told (its own records are whole) reports as before.
    expect(pair.reports[1]?.length).toBe(1);
  }, 60_000);

  test('INV-NET-007: this seat told it was absent stops signing and reporting', async () => {
    const { reports, sides } = await settledRanked('room-self');
    const [side] = sides;
    const fake = fakeSession({ signed: allSigned });

    if (!side) throw new Error('no side');
    side.attach(fake.session, '{}');
    side.absent(0, 40);
    expect(side.disabled()).toBe(true);
    expect(side.step()).toEqual([]);
    side.verdict(610, undefined);
    side.step();
    expect(reports[0]).toEqual([]);
  });

  test('a departed seat is excused only from DEPARTURE_GRACE before its last real tick', async () => {
    const last = 500;
    // The validator needs seat 1's checkpoints through `last - DEPARTURE_GRACE` (459): through 450.
    const required = Math.floor((last - DEPARTURE_GRACE) / CHUNK_TICKS);

    for (const [signedThrough, reports] of [
      [required * CHUNK_TICKS, 1],
      [(required - 1) * CHUNK_TICKS, 0]
    ] as const) {
      const ranked = await settledRanked(`room-grace-${String(reports)}`);
      const [side] = ranked.sides;
      const fake = fakeSession({
        departures: [{ seat: 1, tick: last }],
        /** Seat 0 signs everything; seat 1 stopped after `signedThrough`. */
        signed: (seat, tick) => seat === 0 || tick <= signedThrough
      });

      if (!side) throw new Error('no side');
      side.attach(fake.session, '{}');
      side.absent(1, 470);
      side.verdict(610, undefined);
      side.step();

      expect(ranked.reports[0]?.length).toBe(reports);
      expect(side.disabled()).toBe(reports === 0);
    }
  });

  test('a seat kicked long after its absence began leaves the match unreported (no backdated departure)', async () => {
    const { reports, sides } = await settledRanked('room-kick');
    const [side] = sides;
    // Away from tick 100, kicked at expiry (tick 4787, 150 s later): its checkpoints from 120 to 4746 never exist.
    const fake = fakeSession({
      departures: [{ seat: 1, tick: 4787 }],
      recorded: 5010,
      /** Seat 1 signed only while present. */
      signed: (seat, tick) => seat === 0 || tick < 100
    });

    if (!side) throw new Error('no side');
    side.attach(fake.session, '{}');
    side.absent(1, 100);
    side.verdict(4990, undefined);
    side.step();

    expect(reports[0]).toEqual([]);
    expect(side.disabled()).toBe(true);
  });
});

describe('rankedEligible', () => {
  const people = { clients: [{}, {}] };

  test('a networked match of two people awards; a CPU seat, a sandbox, an observer or one person does not', () => {
    const base = {
      networked: true,
      observer: false,
      people: [0, 1],
      setup: people
    };

    expect(rankedEligible(base)).toBe(true);
    expect(
      rankedEligible({
        ...base,
        setup: { clients: [{}, { cpu: 'novice' }] }
      })
    ).toBe(false);
    expect(
      rankedEligible({ ...base, setup: { ...people, type: 'sandbox' } })
    ).toBe(false);
    expect(rankedEligible({ ...base, observer: true })).toBe(false);
    expect(rankedEligible({ ...base, people: [0] })).toBe(false);
    expect(rankedEligible({ ...base, networked: false })).toBe(false);
  });
});
