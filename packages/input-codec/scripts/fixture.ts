import { encode } from '@botzin/codec/msgpack';

import mvp from '../../game-schema/fixtures/input.mvp.json';

/** One fixture entry: the values and the bytes `@botzin/codec` writes for them. */
type Case = { hex: string; name: string; tickInputs: TickInputs };

/** One client's input as the Rust `ClientInput` serialises it (camelCase, `equipSlot` null when unset). */
type ClientInput = {
  axes: number[];
  clientId: number;
  equipSlot: null | number;
  fire: boolean;
  jump: boolean;
  pitch: number;
  yaw: number;
};

/** The Rust `TickInputs` as JSON. */
type TickInputs = { inputs: ClientInput[]; tick: number };

/** Seed of the random cases; changing it changes the fixture. */
export const SEED = 0x51_0b_07_01;
/** Number of random cases after the hand-written ones. */
const RANDOM_CASES = 400;
/** The widest wire form of a `clientId`, and so of a tray slot. */
const BYTE_RANGE = 256;
/** Axis values that deliberately hit the integral-float rule (`2.0` is written as the integer `02`). */
const SPECIAL_FLOATS = [
  0,
  1,
  -1,
  2,
  -3,
  100,
  0.5,
  -0.5,
  Math.PI,
  1e-45,
  3.4028234663852886e38,
  -3.4028234663852886e38,
  1.1754943508222875e-38
].map((value) => Math.fround(value));

/** A small, fully specified 32-bit generator (mulberry32), so Rust and TypeScript never need the same one. */
const createRandom = (seed: number) => {
  let state = seed >>> 0;

  /** Next float in [0, 1). */
  const next = () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);

    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };

  return next;
};

/** Rounds to the nearest float32 and drops the sign of zero (`-0` is written as `0` by both codecs). */
const f32 = (value: number) => Math.fround(value) + 0;

/** Builds a plain object whose keys keep this order on the wire (the codec writes insertion order). */
const ordered = (entries: readonly (readonly [string, unknown])[]) =>
  Object.fromEntries(entries);

/** The wire object for one client input, keys in the Rust struct's field order. */
const wireInput = (input: ClientInput) =>
  ordered([
    ['clientId', input.clientId],
    ['axes', input.axes],
    ['yaw', input.yaw],
    ['pitch', input.pitch],
    ['fire', input.fire],
    ['jump', input.jump],
    ['equipSlot', input.equipSlot]
  ]);

/** The wire object for one tick's inputs. */
const wireTick = (tick: TickInputs) =>
  ordered([
    ['tick', tick.tick],
    ['inputs', tick.inputs.map(wireInput)]
  ]);

/** Draws a float32 of one of several kinds from the generator. */
const randomFloat = (random: () => number) => {
  const kind = Math.floor(random() * 5);

  if (kind === 0)
    return SPECIAL_FLOATS[Math.floor(random() * SPECIAL_FLOATS.length)] ?? 0;

  if (kind === 1) return f32(random() * 2 - 1);

  if (kind === 2) return f32((random() * 2 - 1) * Math.PI);

  if (kind === 3) return f32(Math.round(random() * 6 - 3));

  // A random finite float32 bit pattern, including subnormals.
  const view = new DataView(new ArrayBuffer(4));

  view.setUint32(0, Math.floor(random() * 4_294_967_296));
  const value = view.getFloat32(0);

  const size = Math.abs(value);

  // JSON.stringify prints floats between 2^53 and 1e21 as unsafe integer literals, which the JSON lint refuses.
  return Number.isFinite(value) && !(size >= 2 ** 53 && size < 1e21)
    ? value + 0
    : 0.25;
};

/** Draws one client input. */
const randomInput = (random: () => number): ClientInput => ({
  axes: Array.from({ length: 3 }, () => randomFloat(random)),
  clientId: Math.floor(random() * BYTE_RANGE),
  equipSlot: random() < 0.5 ? null : Math.floor(random() * BYTE_RANGE),
  fire: random() < 0.5,
  jump: random() < 0.5,
  pitch: randomFloat(random),
  yaw: randomFloat(random)
});

/** Draws one tick of inputs for zero to four clients. */
const randomTick = (random: () => number): TickInputs => ({
  inputs: Array.from({ length: Math.floor(random() * 5) }, () =>
    randomInput(random)
  ),
  tick: Math.floor(random() * 4_294_967_296)
});

/** Rounds every float of a client input to float32, as a TypeScript peer must before encoding. */
const roundInput = (input: ClientInput): ClientInput => ({
  ...input,
  axes: input.axes.map((axis) => f32(axis)),
  pitch: f32(input.pitch),
  yaw: f32(input.yaw)
});

/** Encodes a case with the reference TypeScript codec; the stored values are the float32-rounded ones. */
const toCase = (name: string, tickInputs: TickInputs): Case => {
  const rounded = { ...tickInputs, inputs: tickInputs.inputs.map(roundInput) };

  return {
    hex: Buffer.from(encode(wireTick(rounded))).toString('hex'),
    name,
    tickInputs: rounded
  };
};

/** Builds every fixture case: the MVP input fixture, edge cases, then seeded random ones. */
export const buildCases = (): Case[] => {
  const random = createRandom(SEED);
  const neutral = randomInput(() => 0);

  return [
    toCase('mvp', mvp),
    toCase('empty', { inputs: [], tick: 0 }),
    toCase('max-tick', {
      inputs: [{ ...neutral, clientId: 255, equipSlot: 255 }],
      tick: 4_294_967_295
    }),
    toCase('neutral', { inputs: [{ ...neutral, equipSlot: null }], tick: 1 }),
    ...Array.from({ length: RANDOM_CASES }, (_, index) =>
      toCase(`random-${String(index)}`, randomTick(random))
    )
  ];
};

/** The fixture document: how it was made, then the cases. */
export const buildFixture = () => ({
  cases: buildCases(),
  generator:
    'bun packages/input-codec/scripts/generate-fixture.ts (encode from @botzin/codec/src/msgpack.ts; mulberry32 from seed)',
  seed: SEED
});
