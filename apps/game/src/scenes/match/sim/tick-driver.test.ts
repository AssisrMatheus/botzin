import type { RenderSnapshot, Vec3 } from '@botzin/snapshot/types';

import { contentKeys } from '@botzin/snapshot/snapshot';
import { describe, expect, test } from 'bun:test';

import content from '../../../../../../packages/game-schema/fixtures/content.mvp.json';
import { createSandboxControls } from '../../../debug/sandbox-controls.ts';
import { createFrameReader } from './frame-reader.ts';
import { createInputSource } from './input-source.ts';
import { clientIdsOf, hotSeatSetup } from './match-setup.ts';
import { createFireScript } from './scripted-inputs.ts';
import { loadSimWasm, SimCreateError, type SimSession } from './sim-wasm.ts';
import { createTickDriver, type TickReport } from './tick-driver.ts';

// Built by `pnpm build` of `@botzin/sim` (`rust-gate build-wasm`); the app's `test` task depends on `^build`.
const WASM = new URL(
  '../../../../../../packages/sim/dist/botzin_sim.wasm',
  import.meta.url
);
const CELLS = 256 * 256;
// The synthetic terrain is at zero, so its test spawns must start at ground level too.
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

/** Loads the module, failing the test with the error value on a bad module. */
const load = async () => {
  const module = await loadSimWasm(await Bun.file(WASM).arrayBuffer());

  if (module instanceof Error) {
    throw module;
  }

  return module;
};

/** A session of the hot-seat setup on the flat terrain. */
const start = async (items?: readonly string[], missionType = 1) => {
  const session = (await load()).createSession({
    content: CONTENT,
    setup: JSON.stringify(
      hotSeatSetup('world_1', [1, 2], 1, missionType, undefined, items)
    ),
    terrain: flatTerrain()
  });

  if (session instanceof Error) {
    throw session;
  }

  return session;
};

/** A driver over `session` that records every tick's report, with the given scripted trigger. */
const drive = (session: SimSession, shots: number, firstPerson = false) => {
  const reports: TickReport[] = [];
  /** The keyboard trigger is never down in these tests. */
  const released = () => false;
  /** Keeps every tick's report. */
  const record = (report: TickReport) => {
    // The driver reuses one report object (T-331): keep a copy of its two fields.
    reports.push({ events: report.events, snapshot: report.snapshot });
  };
  const source = createInputSource({
    clientIds: clientIdsOf(hotSeatSetup('world_1', [1, 2])),
    fireHeld: released,
    script: createFireScript({ holdTicks: 10, shots })
  });
  /** Aims above the flat ground so the shot does not land beside its shooter (T-152: negative `Move` pitch looks up). */
  const inputs = (snapshot: RenderSnapshot, nextTick: number) =>
    source(snapshot, nextTick).map((input) => ({
      ...input,
      firstPerson,
      pitch: -0.01
    }));
  const driver = createTickDriver({
    inputs,
    keys: contentKeys(content),
    onTick: record,
    session
  });

  return { driver, reports };
};

describe('the match driver over the WebAssembly simulation', () => {
  // spec: docs/specs/game/scenes/match.md#sandbox-controls
  test('only a local sandbox applies an operator command to the rendered roster', async () => {
    const module = await load();
    const setup = hotSeatSetup('world_1', [1, 2]);
    for (const sandbox of [false, true]) {
      const session = module.createSession({
        content: CONTENT,
        setup: JSON.stringify(sandbox ? { ...setup, type: 'sandbox' } : setup),
        terrain: flatTerrain()
      });
      if (session instanceof Error) throw session;
      const reader = createFrameReader(contentKeys(content));
      /** Reads the exact frame the scene uses to choose each bot model. */
      const snapshot = () => {
        const result = session.frame(0, reader.read);
        if (result instanceof Error) throw result;
        return result;
      };
      const controls = createSandboxControls({
        content,
        /** Dispatches through the same WASM export as the Inspector. */
        simDebug: (command) => session.debug(command)?.message,
        snapshot
      });
      try {
        const before = snapshot().entities.length;
        const result = controls.commands.addBot(2, 'BotG201Shape');
        if (sandbox) expect(result).toBe('queued');
        else expect(result).not.toBe('queued');
        expect(session.stepEncoded(new Uint8Array())).toBeUndefined();
        const frame = snapshot();
        expect(frame.entities.length).toBe(before + Number(sandbox));
        expect(
          frame.entities.some(
            (entity) => entity.team === 2 && entity.defId === 'BotG201Shape'
          )
        ).toBe(sandbox);
      } finally {
        controls.dispose();
        session.free();
      }
    }
  });

  test('frame time becomes whole ticks and the snapshot carries alpha, prev and curr', async () => {
    const { driver, reports } = drive(await start(), 0);
    const first = driver.advance(16);

    expect(first).not.toBeInstanceOf(Error);
    expect(reports.map((report) => report.snapshot.tick)).toEqual([0]);
    expect((first as RenderSnapshot).alpha).toBeCloseTo(0.5, 5);

    const second = driver.advance(48) as RenderSnapshot;

    // 16 + 48 = 64 ms: two ticks at 32 ms, no remainder.
    expect(reports.at(-1)?.snapshot.tick).toBe(2);
    expect(second.tick).toBe(2);
    expect(second.alpha).toBe(0);
    expect(second.simMs).toBe(2 * TICK_MS);
    expect(second.entities).toHaveLength(2);
  });

  // T-400: the `if (block.deltaMs > 0)` form of `Math.max(0, deltaMs)` must keep ignoring a negative frame time.
  test('a negative frame time feeds no time and runs no tick', async () => {
    const { driver, reports } = drive(await start(), 0);

    driver.advance(16);
    driver.advance(-5);
    expect(driver.fedMs[0]).toBe(16);
    expect(reports.map((report) => report.snapshot.tick)).toEqual([0]);
  });

  test('one scripted shot advances the turn: pending, starting, active, releasing, flying, ending, starting', async () => {
    const { driver, reports } = drive(await start(), 1);
    const phases: string[] = [];

    for (let frame = 0; frame < 2000 && phases.length < 7; frame += 1) {
      const snapshot = driver.advance(TICK_MS);

      if (snapshot instanceof Error) {
        throw snapshot;
      }

      if (phases.at(-1) !== snapshot.hud.phase) {
        phases.push(snapshot.hud.phase);
      }
    }

    expect(phases).toEqual([
      'pending',
      'starting',
      'active',
      'releasing',
      'flying',
      'ending',
      'starting'
    ]);

    const started = reports
      .flatMap((report) => report.events)
      .filter((event) => event.event.kind === 'turnStarted');

    // Each event is reported once although the tail of an unchanged snapshot repeats it.
    expect(new Set(started.map((event) => event.id)).size).toBe(started.length);
    expect(started.length).toBeGreaterThanOrEqual(1);
    // T-166: this asserted full health, which held only while the pitch sent before the first turn bent the aim
    // into a miss; no bot is controlled then (`script:base/server/game.cs:526`), so the shot now lands.
    expect(
      reports
        .at(-1)
        ?.snapshot.entities.filter((entity) => entity.kind === 'bot')
        .every((bot) => bot.health > 0 && bot.health <= bot.maxHealth)
    ).toBe(true);
  });

  // T-484: exercise every registered image through normal match setup, input and the WASM wire.
  test.each(Object.entries(content.weapons))(
    '%s equips and fires in a match',
    async (weapon, definition) => {
      let origin: Vec3 = [0, 0, 0];
      let endpoint: Vec3 = [0, 0, 0];
      for (const firstPerson of [false, true]) {
        const session = await start(
          [weapon],
          definition.generation === 2 ? 888 : 1
        );
        try {
          const { driver, reports } = drive(session, 1, firstPerson);
          let fired = false;
          for (let frame = 0; frame < 600 && !fired; frame += 1) {
            const view = driver.advance(TICK_MS);
            if (view instanceof Error) throw view;
            fired =
              reports
                .at(-1)
                ?.events.some(
                  ({ event }) =>
                    event.kind === 'shotFired' && event.weaponId === weapon
                ) === true;
          }
          expect(fired).toBe(true);
          if ('projectile' in definition) {
            const launched = reports
              .at(-1)
              ?.snapshot.entities.find(
                (entity) =>
                  entity.kind === 'projectile' && entity.defId === weapon
              );
            if (launched === undefined)
              throw new Error(`Missing first frame for ${weapon}`);
            expect(launched.prev.position).not.toEqual(launched.curr.position);
            if (firstPerson) {
              // weapon.cs:127 backs the launch point away from its socket along the selected vector.
              if (definition.image.correctMuzzleVector) {
                expect(launched.prev.position).not.toEqual(origin);
                expect(launched.curr.position).not.toEqual(endpoint);
              } else {
                expect(launched.prev.position).toEqual(origin);
                expect(launched.curr.position).toEqual(endpoint);
              }
            } else {
              origin = [...launched.prev.position];
              endpoint = [...launched.curr.position];
            }
          }
        } finally {
          session.free();
        }
      }
    }
  );

  test('a refused setup is reported as a value with its code', async () => {
    const module = await load();
    const failed = module.createSession({
      content: CONTENT,
      setup: JSON.stringify(hotSeatSetup('nowhere', [1, 2])),
      terrain: flatTerrain()
    });

    expect(failed).toBeInstanceOf(SimCreateError);
    expect((failed as SimCreateError).reason).toBe(5);
  });
});
