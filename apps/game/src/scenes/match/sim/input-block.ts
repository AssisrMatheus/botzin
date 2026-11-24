// The input block of ADR 0029, layout version 2: one tick's inputs as fixed 32-byte little-endian records in the
// session's module-owned block (`botzin_sim_inputs_ptr`). The shell writes and never encodes: the module decodes the
// records (`packages/sim/src/input_block.rs`, which holds the same layout) and rejects what `botzin-input-codec`
// rejects. The wire between peers stays MessagePack and is written by the module (INV-STRUCTURE-005, INV-NET-004).
import type { ClientInput } from './tick-inputs.ts';

import { INPUT_LAYOUT } from '../../../engine/versions/abi.ts';

/** The layout version used for current simulations (`LAYOUT_VERSION` in `input_block.rs`), declared once for the ABI check. */
export const INPUT_LAYOUT_VERSION = INPUT_LAYOUT;

/** Bytes of one record (`RECORD_BYTES` in `input_block.rs`). */
export const INPUT_RECORD_BYTES = 32;

/** The `equipSlot` word for none (`NO_SLOT` in `input_block.rs`). */
export const INPUT_NO_SLOT = 0xff_ff_ff_ff;

/** Flag bit 0: fire held. */
export const INPUT_FLAG_FIRE = 1;

/** Flag bit 1: jump held. */
export const INPUT_FLAG_JUMP = 2;
/** First-person button in the original Move. */
export const INPUT_FLAG_FIRST_PERSON = 4;
/** Free-look button in the original Move. */
export const INPUT_FLAG_FREE_LOOK = 8;

/**
 * One tick's inputs. `image`, when present, holds the same inputs already as records in the block's layout
 * (`clients * 32` bytes): the source writes them straight from typed arrays and the session copies the bytes, so no
 * double is read through an object field per tick (T-335, `docs/research/hud-allocation.md` "Technique per case").
 * The `ClientInput` entries are read-only views of the image for tests and tools.
 */
export type InputBatch = readonly ClientInput[] & {
  readonly image?: Uint8Array;
};

/**
 * A record image for `clients` clients, in the block's layout, with typed views over it. The words of client `i` are
 * `8 * i ..= 8 * i + 7` (`clientId`, `equipSlot`, flags, then the five floats). Throws on a big-endian host.
 */
export const createInputImage = (clients: number) => {
  const buffer = new ArrayBuffer(clients * INPUT_RECORD_BYTES);
  const words = new Uint32Array(buffer);
  const floats = new Float32Array(buffer);

  if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) {
    throw new Error('the input image needs a little-endian host');
  }

  /** The `ClientInput` view of record `index`, reading the image (never used on the hot path). */
  const view = (index: number): ClientInput => {
    const base = index * 8;

    return {
      /** The three move axes. */
      get axes() {
        return [
          floats[base + 3] ?? 0,
          floats[base + 4] ?? 0,
          floats[base + 5] ?? 0
        ] as const;
      },
      /** The client id. */
      get clientId() {
        return words[base] ?? 0;
      },
      /** The tray slot, or null for none. */
      get equipSlot() {
        const slot = words[base + 1] ?? INPUT_NO_SLOT;

        return slot === INPUT_NO_SLOT ? null : slot;
      },
      /** Whether fire is held. */
      get fire() {
        return ((words[base + 2] ?? 0) & INPUT_FLAG_FIRE) !== 0;
      },
      /** Whether first person is held. */
      get firstPerson() {
        return ((words[base + 2] ?? 0) & INPUT_FLAG_FIRST_PERSON) !== 0;
      },
      /** Whether free look is held. */
      get freeLook() {
        return ((words[base + 2] ?? 0) & INPUT_FLAG_FREE_LOOK) !== 0;
      },
      /** Whether jump is held. */
      get jump() {
        return ((words[base + 2] ?? 0) & INPUT_FLAG_JUMP) !== 0;
      },
      /** The elevation delta. */
      get pitch() {
        return floats[base + 7] ?? 0;
      },
      /** The heading delta. */
      get yaw() {
        return floats[base + 6] ?? 0;
      }
    };
  };
  const batch: InputBatch = Object.defineProperty(
    Array.from({ length: clients }, (_, index) => view(index)),
    'image',
    { value: new Uint8Array(buffer) }
  );

  return { batch, floats, words };
};

/**
 * Writes `inputs` as records from `base` (a byte offset into the memory `view` covers) and returns how many it wrote.
 * It allocates nothing. Floats go through `setFloat32`, which rounds like `Math.fround`; the module turns `-0` into `0`
 * and refuses NaN, infinity and out-of-range ids, so no check is repeated here.
 */
export const writeInputs = (
  view: DataView,
  base: number,
  inputs: readonly ClientInput[]
) => {
  let at = base;

  for (const input of inputs) {
    view.setUint32(at, input.clientId, true);
    view.setUint32(at + 4, input.equipSlot ?? INPUT_NO_SLOT, true);
    view.setUint32(
      at + 8,
      (input.fire ? INPUT_FLAG_FIRE : 0) |
        (input.jump ? INPUT_FLAG_JUMP : 0) |
        (input.firstPerson ? INPUT_FLAG_FIRST_PERSON : 0) |
        (input.freeLook ? INPUT_FLAG_FREE_LOOK : 0),
      true
    );
    view.setFloat32(at + 12, input.axes[0], true);
    view.setFloat32(at + 16, input.axes[1], true);
    view.setFloat32(at + 20, input.axes[2], true);
    view.setFloat32(at + 24, input.yaw, true);
    view.setFloat32(at + 28, input.pitch, true);
    at += INPUT_RECORD_BYTES;
  }

  return inputs.length;
};
