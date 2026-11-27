// spec: docs/specs/networking/classic-directory.md
// A seatless observer follows a match with the data the players already exchange: a hand-over, regular messages and
// departures. The observer is a local `SimSession` of the same setup; its snapshot must equal the player's byte for
// byte. The module is built by `pnpm build` of `@botzin/sim`.
import { describe, expect, test } from 'bun:test';

import content from '../../../../../../packages/game-schema/fixtures/content.mvp.json';
import { hotSeatSetup } from './match-setup.ts';
import { ANY_SEAT, loadSimWasm } from './sim-wasm.ts';
import { neutralInput } from './tick-inputs.ts';

const WASM = new URL(
  '../../../../../../packages/sim/dist/botzin_sim.wasm',
  import.meta.url
);
const CELLS = 256 * 256;

/** A flat `.ter` v3 file: every height 0, one material. */
const flatTerrain = () => {
  const bytes = new Uint8Array(1 + CELLS * 2 + CELLS + 11 + CELLS + 8);

  bytes[0] = 3;
  bytes.fill(0x80, 1 + CELLS * 2, 1 + CELLS * 3);
  bytes.set([3, 114, 111, 99], 1 + CELLS * 3);
  bytes.fill(255, 1 + CELLS * 3 + 11, 1 + CELLS * 4 + 11);

  return bytes;
};

/** The documents of one match: every session of the test starts from the same ones. */
const documents = () => ({
  content: JSON.stringify(content),
  setup: JSON.stringify(hotSeatSetup('world_1', [1, 2], 1, 1)),
  terrain: flatTerrain()
});

/** The input of `clientId` on `tick`: a move pattern, and the trigger for part of the first client's ticks. */
const input = (clientId: number, tick: number) => ({
  ...neutralInput(clientId, clientId === 0 && tick % 50 < 8),
  axes: [((tick + clientId) % 3) - 1, 0, 0] as [number, number, number]
});

describe('spectator', () => {
  test('a local run feeds an observer with its hand-over and seat messages, by seat or inferred', async () => {
    const module = await loadSimWasm(await Bun.file(WASM).arrayBuffer());

    if (module instanceof Error) throw module;

    const player = module.createSession(documents());
    const observer = module.createSession(documents());

    if (player instanceof Error) throw player;
    if (observer instanceof Error) throw observer;

    /** Runs the player `ticks` more ticks with both clients' inputs. */
    const play = (ticks: number) => {
      for (let step = 0; step < ticks; step += 1) {
        const tick = player.tick() + 1;

        expect(player.step(tick, [input(0, tick), input(1, tick)])).toBe(
          undefined
        );
      }
    };

    play(45);

    const handOver = player.spectatorHandOver();

    if (handOver instanceof Error) throw handOver;
    expect(observer.observeResume(handOver)).toBe(undefined);
    expect(observer.tick()).toBe(45);

    for (const round of [0, 1, 2]) {
      play(60);

      for (const seat of [0, 1]) {
        const frames = player.spectatorFrames(seat, observer.tick());

        if (frames instanceof Error) throw frames;
        if (frames === undefined) throw new Error('no frames');
        // The second round names no seat: it is inferred from the frames.
        expect(
          observer.observeMessage(
            round === 1 ? ANY_SEAT : seat,
            frames,
            round * 1000
          )
        ).toBe(undefined);
      }

      expect(observer.tick()).toBe(player.tick());
      expect(observer.snapshot(0)).toEqual(player.snapshot(0));
    }

    // Nothing newer: undefined, not an empty message.
    expect(player.spectatorFrames(0, player.tick())).toBe(undefined);
    // Garbage and wrong kinds are failures, never a thrown error.
    expect(
      observer.observeMessage(0, new Uint8Array([1, 2, 3]), 0)
    ).toBeInstanceOf(Error);
    expect(observer.observeResume(new Uint8Array([1, 2, 3]))).toBeInstanceOf(
      Error
    );
    expect(observer.step()).toBeInstanceOf(Error);
    expect(player.observeResume(handOver)).toBeInstanceOf(Error);
    player.free();
    observer.free();
  });

  test('a rollback pair feeds an observer: the checkpoint, then the regular messages of both players', async () => {
    const module = await loadSimWasm(await Bun.file(WASM).arrayBuffer());

    if (module instanceof Error) throw module;

    const a = module.createNetSession(documents(), 0);
    const b = module.createNetSession(documents(), 1);
    const observer = module.createSession(documents());

    if (a instanceof Error) throw a;
    if (b instanceof Error) throw b;
    if (observer instanceof Error) throw observer;

    const peers = [a, b] as const;
    let observing = false;

    for (let round = 0; round < 260; round += 1) {
      const now = round * 32;

      for (const [index, peer] of peers.entries()) {
        expect(
          peer.step(now, [input(index, peer.tick() + 1)])
        ).not.toBeInstanceOf(Error);

        const message = peer.outgoing(now);

        if (message instanceof Error) throw message;

        if (message !== undefined) {
          expect(peers[1 - index]?.receive(now, message)).toBe(undefined);

          if (observing) {
            expect(observer.observeMessage(index, message, now)).toBe(
              undefined
            );
          }
        }
      }

      if (round === 100) {
        const handOver = a.spectatorHandOver();

        if (handOver instanceof Error) throw handOver;
        expect(observer.observeResume(handOver)).toBe(undefined);
        observing = true;
      }
    }

    expect(observer.tick()).toBeGreaterThan(200);
    expect(observer.tick()).toBeLessThanOrEqual(Math.max(a.tick(), b.tick()));
    expect(a.hashes(1).length).toBeGreaterThan(100);
    a.free();
    b.free();
    observer.free();
  });
});
