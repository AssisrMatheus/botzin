// spec: docs/specs/networking/classic-directory.md#ranked-absence-evidence
import {
  directoryRequest,
  type Rooms
} from '@botzin/classic-directory/directory';
import {
  type FinishedMatch,
  type FinishServices,
  replayFacts
} from '@botzin/classic-directory/finish';
import { signSeatTicket } from '@botzin/classic-directory/test-tickets';
import { decode, encode } from '@botzin/codec/msgpack';
import { expect, setSystemTime } from 'bun:test';

import type { recoveredFixture } from './recovered-fixture.ts';

/**
 * Launches two authenticated accounts through the directory's HTTP entry point and reports the fixture's verdict.
 * The only substituted directory dependency is the service adapter. All registration, grace, membership,
 * replay eligibility, evidence freezing, and award-planning decisions use the production implementation.
 */
export async function submitRecoveredMatch(
  fixture: ReturnType<typeof recoveredFixture>,
  services: FinishServices,
  secret: string,
  started: number
) {
  const rooms: Rooms = [];
  const finished: FinishedMatch[] = [];
  const facts = replayFacts(fixture.bytes);
  if (!facts?.matchId) throw new Error('unsigned recovery fixture');
  const room = 'ab'.repeat(16);
  const tokens = ['57'.repeat(32), '68'.repeat(32)] as const;
  const publicKeys = ['04' + '11'.repeat(64), '04' + '22'.repeat(64)] as const;
  const settings = {
    bots: 1,
    channel: 2,
    map: 'world_1',
    turnSeconds: 15,
    wind: true
  };
  /** Sends one public operation with the requested seat's own credential, checking the HTTP result. */
  const call = async (
    slot: 0 | 1,
    op: string,
    fields: Record<string, unknown> = {}
  ) => {
    const response = await directoryRequest(
      new Request('https://directory.test/classic-directory', {
        body: encode({
          id: room,
          multi: true,
          nickname: 'Player' + String(slot),
          op,
          publicKey: publicKeys[slot],
          token: tokens[slot],
          verifier: '',
          versions: { assets: 'fixture', client: 'fixture', sim: 'fixture' },
          ...fields
        }),
        headers: { 'content-type': 'application/msgpack' },
        method: 'POST'
      }),
      (change) => Promise.resolve(change(rooms, [], [], finished)),
      secret,
      services
    );
    const decoded = decode(await response.arrayBuffer());
    if (decoded instanceof Error) throw decoded;
    expect({
      error: response.ok ? undefined : decoded.value,
      op,
      status: response.status
    }).toEqual({ error: undefined, op, status: 200 });
    return decoded.value as Record<string, unknown>;
  };
  for (const slot of [0, 1] as const) {
    await call(slot, slot === 0 ? 'create' : 'join', {
      name: 'Recovered fixture',
      settings,
      ticket: await signSeatTicket(
        secret,
        slot === 0 ? 'acc-red' : 'acc-white',
        slot + 1
      )
    });
    await call(slot, 'profile', {
      profile: {
        attributes: { dx: 100, ht: 100, iq: 100, st: 100 },
        botDef: 'Bot01Shape',
        items: ['SingleCannon'],
        team: slot + 1
      }
    });
    await call(slot, 'ready', { ready: true, settings });
  }
  const launch = (await call(0, 'poll')).nextLaunch;
  await call(0, 'start', {
    keyEnvelopes: publicKeys.map((publicKey) => ({
      envelope: '08'.repeat(60),
      publicKey
    })),
    launch
  });
  for (const slot of [0, 1] as const)
    await call(slot, 'rankKey', {
      commit: facts.commits[slot],
      key: facts.keys[slot],
      launch,
      matchId: facts.matchId
    });
  /** Run the lease clock to the given tick, sending three-second directory heartbeats along the way. */
  const heartbeats = async (
    first: number,
    last: number,
    slots: readonly (0 | 1)[]
  ) => {
    for (let tick = first; tick < last; tick += 90) {
      setSystemTime(started + tick * 32);
      for (const slot of slots)
        await call(slot, 'poll', { frontier: tick, launch });
    }
    setSystemTime(started + last * 32);
  };
  await heartbeats(1, fixture.from - 1, [0, 1]);
  await call(0, 'away', { frontier: fixture.from - 1, launch });
  expect(
    await call(1, 'rankLoss', { epoch: 1, from: fixture.from, launch, slot: 0 })
  ).toEqual({ registered: true });
  await heartbeats(fixture.from, fixture.to, [1]);
  await call(0, 'reclaim', { frontier: fixture.from - 1, launch });
  expect(
    await call(0, 'rankResume', {
      epoch: 1,
      key: fixture.key,
      launch,
      to: fixture.to
    })
  ).toEqual({ registered: true });
  await heartbeats(fixture.to + 1, facts.endTick, [0, 1]);
  await call(1, 'finish', {
    claim: {
      botsPerClient: 1,
      // Claim the opposite winner. Only the re-simulated result may settle the accounts.
      seats: [
        { alive: 1, dropped: false, kills: 0, seat: 0, won: true },
        { alive: 0, dropped: false, kills: 0, seat: 1, won: false }
      ]
    },
    matchId: facts.matchId,
    replay: fixture.bytes,
    room
  });
}
