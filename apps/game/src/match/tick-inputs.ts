// `TickInputs` on the wire (T-051, ADR 0011): the odinlite MessagePack map `botzin-input-codec` decodes. Keys keep
// the Rust struct's field order, which is the insertion order of the object built here, and every float is
// rounded to f32 first, because the Rust side widens an f32 and the bytes must match what it would write.
import { encode } from '@botzin/codec/msgpack';

/** One client's input for one tick, shaped like `ClientInput` of `packages/game-schema`. */
export type ClientInput = {
  readonly axes: readonly [number, number, number];
  readonly clientId: number;
  readonly equipSlot: null | number;
  readonly fire: boolean;
  readonly jump: boolean;
  readonly pitch: number;
  readonly yaw: number;
};

/** A neutral input with the trigger as given: no movement, no aim change, nothing equipped. */
export const neutralInput = (clientId: number, fire = false) =>
  ({
    axes: [0, 0, 0],
    clientId,
    equipSlot: null,
    fire,
    jump: false,
    pitch: 0,
    yaw: 0
  }) satisfies ClientInput;

/** Rounds to f32 and drops the sign of zero (`-0` is written as `0` by both codecs). */
const f32 = (value: number) => Math.fround(value) + 0;

/** Builds a plain object whose keys keep this order on the wire (the codec writes insertion order). */
const ordered = (entries: readonly (readonly [string, unknown])[]) =>
  Object.fromEntries(entries);

/** Encodes one tick's inputs for `botzin_sim_step`; the key order is the Rust struct's field order. */
export const encodeTickInputs = (
  tick: number,
  inputs: readonly ClientInput[]
) =>
  encode(
    ordered([
      ['tick', tick],
      [
        'inputs',
        inputs.map((input) =>
          ordered([
            ['clientId', input.clientId],
            ['axes', input.axes.map(f32)],
            ['yaw', f32(input.yaw)],
            ['pitch', f32(input.pitch)],
            ['fire', input.fire],
            ['jump', input.jump],
            ['equipSlot', input.equipSlot]
          ])
        )
      ]
    ])
  );
