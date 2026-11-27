import type { RenderSnapshot } from '@botzin/snapshot/types';

import {
  contentKeys,
  createSnapshotReader,
  SnapshotError
} from '@botzin/snapshot/snapshot';
import { describe, expect, test } from 'bun:test';

import content from '../../../../../../packages/game-schema/fixtures/content.mvp.json';
import { createFrameReader, freshEventsAfter } from './frame-reader.ts';
import { createInputSource } from './input-source.ts';
import { clientIdsOf, hotSeatSetup } from './match-setup.ts';
import { createFireScript } from './scripted-inputs.ts';
import { loadSimWasm } from './sim-wasm.ts';

// Built by `pnpm build` of `@botzin/sim` (`rust-gate build-wasm`); the app's `test` task depends on `^build`.
const WASM = new URL(
  '../../../../../../packages/sim/dist/botzin_sim.wasm',
  import.meta.url
);
const CELLS = 256 * 256;
const SETUP = hotSeatSetup('world_1', [1, 2]);
// The synthetic terrain is at zero, so the test spawns start at ground level too (as in `tick-driver.test.ts`).
const CONTENT = JSON.stringify({
  ...content,
  maps: {
    ...content.maps,
    world_1: {
      ...content.maps.world_1,
      spawns: content.maps.world_1.spawns.map((spawn) => ({
        ...spawn,
        position: [spawn.position[0], spawn.position[1], 0]
      }))
    }
  }
});

/** A flat `.ter` v3 file: every height 0, one material. */
const flatTerrain = () => {
  const bytes = new Uint8Array(1 + CELLS * 2 + CELLS + 11 + CELLS + 8);

  bytes[0] = 3;
  bytes.fill(0x80, 1 + CELLS * 2, 1 + CELLS * 3);
  bytes.set([3, 114, 111, 99], 1 + CELLS * 3);
  bytes.fill(255, 1 + CELLS * 3 + 11, 1 + CELLS * 4 + 11);

  return bytes;
};

/** Two sessions of the same setup in one module: the simulation is deterministic, so they stay equal. */
const twins = async (setup = SETUP) => {
  const module = await loadSimWasm(await Bun.file(WASM).arrayBuffer());

  if (module instanceof Error) {
    throw module;
  }

  /** One session of the setup. */
  const open = () => {
    const session = module.createSession({
      content: CONTENT,
      setup: JSON.stringify(setup),
      terrain: flatTerrain()
    });

    if (session instanceof Error) {
      throw session;
    }

    return session;
  };

  return [open(), open()] as const;
};

/** Unwraps a snapshot, failing the test on an error. */
const ok = (value: Error | RenderSnapshot) => {
  if (value instanceof Error) {
    throw value;
  }

  return value;
};

/** The keyboard trigger is never down in these tests. */
const released = () => false;

describe('the frame reader (T-165)', () => {
  test('each bot displays its owner’s enabled drone slots in the WASM frame', async () => {
    const setup = {
      ...SETUP,
      clients: SETUP.clients.map((client) => ({
        ...client,
        items:
          client.team === 1
            ? ['SingleCannon', 'RepairDrone', 'ShieldDrone']
            : ['ShieldDrone']
      }))
    };
    const [reference, framed] = await twins(setup);
    const keys = contentKeys(content);
    try {
      const frame = ok(framed.frame(0, createFrameReader(keys).read));
      const bytes = reference.snapshot(0);
      if (bytes instanceof Error) throw bytes;
      expect(frame.entities).toEqual(
        ok(createSnapshotReader(keys).read(bytes)).entities
      );
      const bots = frame.entities.filter((entity) => entity.kind === 'bot');
      expect(bots.some((bot) => bot.team === 1)).toBe(true);
      expect(bots.some((bot) => bot.team === 2)).toBe(true);
      for (const bot of bots)
        expect(bot.droneMask).toBe(bot.team === 1 ? 3 : 2);
    } finally {
      reference.free();
      framed.free();
    }
  });

  test('reads the same snapshot as the v5 reader, tick by tick, through turns, shots and explosions', async () => {
    const [reference, framed] = await twins();
    const keys = contentKeys(content);
    const v5 = createSnapshotReader(keys);
    const frames = createFrameReader(keys);
    const source = createInputSource({
      clientIds: clientIdsOf(SETUP),
      fireHeld: released,
      script: createFireScript({ holdTicks: 10, shots: 3 })
    });
    const kinds = new Set<string>();

    for (let tick = 0; tick < 2500; tick += 1) {
      const bytes = reference.snapshot(0.25);

      if (bytes instanceof Error) {
        throw bytes;
      }

      const expected = ok(v5.read(bytes));
      const got = ok(framed.frame(0.25, frames.read));

      expect(got).toEqual(expected);

      for (const { event } of got.events) {
        kinds.add(event.kind);
      }

      // A second frame of the same tick: the same values, the same entity objects, a new alpha.
      const again = ok(framed.frame(0.75, frames.read));

      expect(again.alpha).toBe(0.75);
      expect(again.entities).toBe(got.entities);
      expect(again.hud).toBe(got.hud);

      const inputs = source(expected, tick + 1).map((input) => ({
        ...input,
        pitch: -0.01
      }));

      expect(reference.step(tick + 1, inputs)).toBeUndefined();
      expect(framed.step(tick + 1, inputs)).toBeUndefined();
    }

    expect(kinds.has('turnStarted')).toBe(true);
    expect(kinds.has('shotFired')).toBe(true);
    expect(kinds.has('explosion')).toBe(true);
  });

  test('an unchanged match hands out the same pose, client and vector objects', async () => {
    const [session] = await twins();
    const reader = createFrameReader(contentKeys(content));
    // The pending phase lasts 4 s (`script:base/server/game.cs:396`); after 2 s the bots have settled on the ground.
    for (let tick = 0; tick < 60; tick += 1) {
      expect(session.step()).toBeUndefined();
      ok(session.frame(0, reader.read));
    }

    const first = ok(session.frame(0, reader.read));

    expect(first.hud.phase).toBe('pending');
    expect(session.step()).toBeUndefined();

    const second = ok(session.frame(0, reader.read));

    expect(second).not.toBe(first);
    expect(second.tick).toBe(first.tick + 1);
    // The bots' action thread runs every tick (`bodyPosition`), so their records are new; their poses are not.
    expect(second.entities).toHaveLength(first.entities.length);
    second.entities.forEach((entity, n) => {
      const before = first.entities[n];

      expect(before).toBeDefined();
      expect(entity.curr === before?.curr).toBe(true);
      expect(entity.prev === before?.prev).toBe(true);
    });
    expect(second.hud.clients).toBe(first.hud.clients);
    expect(second.hud.teamScores).toBe(first.hud.teamScores);
    expect(second.hud.windDirection).toBe(first.hud.windDirection);
  });

  test('refuses bytes that are not a frame', () => {
    const reader = createFrameReader(contentKeys(content));

    expect(reader.read(new ArrayBuffer(64), 0, 64)).toBeInstanceOf(
      SnapshotError
    );
    expect(reader.read(new ArrayBuffer(8), 0, 8)).toBeInstanceOf(SnapshotError);
  });

  test('fresh events: a shared empty list, the list itself, or the new ones', () => {
    /** A clock warning with the id `id`. */
    const event = (id: number) => ({
      confirmed: true,
      event: { kind: 'clockWarning' } as const,
      id,
      tick: 1
    });
    const all = [event(3), event(4)];

    expect(freshEventsAfter(all, 4)).toHaveLength(0);
    expect(freshEventsAfter(all, 4)).toBe(freshEventsAfter([], 0));
    expect(freshEventsAfter(all, 2)).toBe(all);
    expect(freshEventsAfter(all, 3)).toEqual([event(4)]);
  });
});
