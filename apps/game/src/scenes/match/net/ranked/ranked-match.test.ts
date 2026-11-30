// T-528 oracle (client half; ADR 0062, INV-NET-007, INV-NET-009): two rollback peers on the real simulation module run
// the ranked commit-reveal, record and sign their replays while exchanging chunk signatures beside the net messages,
// and export at the confirmed verdict a replay the validator module accepts, ranked, with every chunk signed. A forged
// signature reports nothing; a match with a CPU seat, a sandbox, an observer or one person never runs the ranked side.
import { decode, encode } from '@botzin/codec/msgpack';
import { contentKeys } from '@botzin/snapshot/snapshot';
import { describe, expect, test } from 'bun:test';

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
  GUEST,
  rankedEligible,
  type RankedReport,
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
  readonly memory: WebAssembly.Memory;
};

/** Re-simulates `replay` ranked in the validator module: its code and report line. */
const validateRanked = async (
  documents: readonly [Uint8Array, Uint8Array, Uint8Array],
  replay: Uint8Array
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
  const buffers = [manifest, contentBytes, terrain, shapes, replay].map(
    (bytes) => {
      const pointer = exported.botzin_validator_alloc(bytes.length);

      new Uint8Array(exported.memory.buffer, pointer, bytes.length).set(bytes);

      return [pointer, bytes.length] as const;
    }
  );
  const code = exported.botzin_validator_validate_ranked(...buffers.flat());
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
  tamper: (frame: Uint8Array, to: number) => Uint8Array = (frame) => frame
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
  const storages = [memoryStorage(), memoryStorage()];
  const ranked = [0, 1].map((index) => {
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
      roomId: 'room-1',
      setup,
      storage: storages[index],
      /** A fixed wall clock. */
      wall: () => 1_764_500_000_000
    });
  });
  const [first, second] = ranked;

  if (!first || !second) throw new Error('no ranked side');

  await documents;
  await Promise.resolve();

  const inbox: { frame: Uint8Array; to: number }[] = [];
  /** Puts frames from `from` on the reliable channel to the other peer. */
  const send = (from: number, frames: Error | readonly Uint8Array[]) => {
    if (frames instanceof Error) throw frames;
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

  const sessions = ranked.map((peer, index) => {
    const module = modules[index];

    if (module === undefined || module instanceof Error)
      throw new Error('no module');

    const setupText = JSON.stringify({ ...setup, seed: peer.seed() });
    const session = module.createNetSession(
      { content: CONTENT, setup: setupText, terrain },
      index
    );

    if (session instanceof Error) throw session;

    peer.attach(session, setupText);

    return session;
  });
  const netInbox: { at: number; bytes: Uint8Array; to: number }[] = [];
  const drivers = sessions.map((session, index) =>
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
        netInbox.push({ at: clock.now + TICK_MS, bytes, to: 1 - index });
      },
      session
    })
  );
  let round = 0;

  /** Runs `rounds` frames on both peers: net messages, a tick each, then the ranked step's frames. */
  const run = (rounds: number) => {
    for (let count = 0; count < rounds; count += 1) {
      round += 1;
      clock.now = round * TICK_MS;

      for (const message of netInbox.splice(0)) {
        if (message.at <= clock.now)
          drivers[message.to]?.receive(message.bytes);
        else netInbox.push(message);
      }

      for (const driver of drivers) driver.advance(TICK_MS);
      for (const [index, peer] of ranked.entries()) send(index, peer.step());
      deliver();
    }
  };

  return {
    clock,
    documents: [contentBytes, terrain, new Uint8Array(0)] as const,
    drivers,
    ranked,
    registrations,
    reports,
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
