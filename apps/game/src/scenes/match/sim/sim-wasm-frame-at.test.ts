// T-400: `frameAt` (the tick fraction through the module's fraction cell) writes the same frame bytes as `frame` (the
// fraction as an argument) for the same tick and fraction. The module is built by `pnpm build` of `@botzin/sim`.
import { describe, expect, test } from 'bun:test';

import content from '../../../../../../packages/game-schema/fixtures/content.mvp.json';
import {
  createInputImage,
  INPUT_FLAG_FIRST_PERSON,
  INPUT_FLAG_FREE_LOOK,
  INPUT_NO_SLOT
} from './input-block.ts';
import { hotSeatSetup } from './match-setup.ts';
import { loadSimWasm } from './sim-wasm.ts';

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

/** A sim released before T-400 (no `botzin_sim_frame_at`), from the local CDN when this checkout has it. */
const RELEASED = new URL(
  '../../../../../../work/cdn/sim/2026-11-18-15.31.43/',
  import.meta.url
);
const RELEASED_WASM = Bun.file(new URL('botzin_sim.wasm', RELEASED));
const RELEASED_CONTENT = Bun.file(new URL('content.json', RELEASED));
const RELEASED_TERRAIN = Bun.file(
  new URL('maps/world_1/terrain.ter', RELEASED)
);

const HAS_RELEASED = (
  await Promise.all([
    RELEASED_WASM.exists(),
    RELEASED_CONTENT.exists(),
    RELEASED_TERRAIN.exists()
  ])
).every(Boolean);

/** Compares `frameAt` with `frame` using the module and its own simulation inputs. */
const compare = async (
  bytes: ArrayBuffer,
  contentText: string,
  terrain: Uint8Array
) => {
  const module = await loadSimWasm(bytes);

  if (module instanceof Error) throw module;

  /** A session over the fixture match. */
  const make = () => {
    const session = module.createSession({
      content: contentText,
      setup: JSON.stringify(hotSeatSetup('world_1', [1, 2], 1, 1)),
      terrain
    });

    if (session instanceof Error) throw session;

    return session;
  };
  const byValue = make();
  const byCell = make();
  const inputs = createInputImage(1);
  inputs.words[1] = INPUT_NO_SLOT;
  inputs.words[2] = INPUT_FLAG_FIRST_PERSON | INPUT_FLAG_FREE_LOOK;
  expect(byCell.step(1, inputs.batch)).toBeUndefined();
  expect(byValue.step(1, [...inputs.batch])).toBeUndefined();
  // The legacy adapter may clear only the two supported camera bits. The module still rejects unknown flags.
  inputs.words[2] = INPUT_FLAG_FIRST_PERSON | INPUT_FLAG_FREE_LOOK | 0x80;
  expect(byCell.step(2, inputs.batch)).toBeInstanceOf(Error);
  /** The frame bytes, copied out of linear memory. */
  const copy = (memory: ArrayBufferLike, pointer: number, length: number) =>
    new Uint8Array(memory.slice(pointer, pointer + length));
  const block = { alpha: 0 };

  for (const alpha of [0, 0.25, 1 / 3, 0.5, 0.999_999_9, 0.999_999_999_999]) {
    block.alpha = alpha;

    const a = byValue.frame(alpha, copy);
    const b = byCell.frameAt(block, copy);

    if (a instanceof Error) throw a;
    if (b instanceof Error) throw b;

    expect(a.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  }

  // T-400 (V13 SW3): after linear memory grows, the old fraction view is detached; frameAt must write through a new
  // view, or it frames at a stale fraction. Grow memory by opening sessions until a frame reads a new buffer.
  let first: ArrayBufferLike | undefined;
  const memoryState = { grown: false };
  const extra = [];
  /** Records the memory a frame was read from. */
  const seen = (memory: ArrayBufferLike, pointer: number, length: number) => {
    first ??= memory;
    memoryState.grown ||= memory !== first;

    return copy(memory, pointer, length);
  };

  byCell.frameAt(block, seen);
  for (let i = 0; i < 200 && !memoryState.grown; i += 1) {
    extra.push(make());
    byCell.frameAt(block, seen);
  }
  expect(memoryState.grown).toBe(true);
  block.alpha = 0.75;

  const late = byValue.frame(0.75, copy);
  const lateCell = byCell.frameAt(block, copy);

  if (late instanceof Error) throw late;
  if (lateCell instanceof Error) throw lateCell;
  expect(lateCell).toEqual(late);

  for (const session of extra) session.free();
  byValue.free();
  byCell.free();
};

describe('frameAt', () => {
  test('writes the same frame bytes as frame for the same fraction, 0 and just below 1 included', async () => {
    await compare(
      await Bun.file(WASM).arrayBuffer(),
      JSON.stringify(content),
      flatTerrain()
    );
  });
  // A dev page may load a sim released before the cell export (`?sim=<version>`, versions.md): it keeps the by-value path.
  test.skipIf(!HAS_RELEASED)(
    'a released sim without the cell export still frames through frameAt',
    async () => {
      await compare(
        await RELEASED_WASM.arrayBuffer(),
        await RELEASED_CONTENT.text(),
        await RELEASED_TERRAIN.bytes()
      );
    }
  );
});
