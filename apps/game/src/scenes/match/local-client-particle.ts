// A `ParticleData` datablock as the original's own client holds it in a local (solo) match.
//
// A local match still sends every datablock through `NetConnection` (`connectLocal`, `base/main.cs:482`). On receipt
// `SimDataBlockEvent::process` (`bin:0x48b9f0`) finds the server's block by id, re-packs the freshly unpacked copy and
// unpacks that into the server's block (`packData` vtable `+0x48`, `unpackData` `+0x4c`), so the one shared block holds the
// script values after TWO pack/unpack passes. Measured on the original (`work/t-266`, swampSmoke): alpha 0.1 reads
// 0.0866 (one pass: 0.0945), 0.08 reads 0.0709, grey 0.5 reads 0.496.
//
// `ParticleData::packData` is `bin:0x506d90`, `unpackData` `bin:0x507120` (stock `particleEngine.cc`). The codec is stock's
// `writeFloat` / `readFloat` (`bin:0x4548e0`, `0x454920`, truncating `cvttsd2si` at `0x6a5f40`) and the signed pair
// (`0x454960`, `0x4549b0`): `trunc(f * (2^n - 1))` and `i / (2^n - 1)`, every stored value a float32 (`Math.fround`).
// The key count is the index of the first key whose time is `>= 1`, plus one (`bin:0x506f3d`); keys after it are not sent,
// so the client keeps the constructor's values for them (`bin:0x506970`: colours 1, sizes 1, times 1, 1, 2, 2).
// Intermediate arithmetic is done in doubles where the x87 uses extended precision; the products are exact in either.
// spec: docs/research/player-water.md#how-the-original-draws-the-spray
import type { ParticleDataInput } from '@botzin/movie/movie-wasm';

/** Lifetimes travel in 32 ms units (ParticleData at bin:0x506e6c and ParticleEmitterData at bin:0x508f9d). */
export const clientLifetime = (ms: number) => Math.floor(ms / 32) * 32;

const KEYS = 4;
/** The constructor's key values (`bin:0x506970`): colour 1, size 1, times 1, 1, 2, 2 (the last two the float at `bin:0x71c7cc`). */
const DEFAULT_COLOUR = [1, 1, 1, 1] as const;
const DEFAULT_TIMES = [1, 1, 2, 2] as const;

const f32 = Math.fround;
/** `writeFloat(v, bits)` then `readFloat(bits)`: `trunc(v * (2^bits - 1)) / (2^bits - 1)`, as a float32. */
const unsigned = (v: number, bits: number) => {
  const max = 2 ** bits - 1;
  return f32(Math.trunc(f32(v) * max) / max);
};
/** `writeSignedFloat` then `readSignedFloat`: `trunc((v + 1) * 0.5 * max)`, read as `2i / max - 1`. */
const signed = (v: number, bits: number) => {
  const max = 2 ** bits - 1;
  return f32((2 * Math.trunc((f32(v) + 1) * 0.5 * max)) / max - 1);
};

/** One `packData` then `unpackData` of the fields the emitter reads. Spin, wind and the exact-integer fields round-trip as they are. */
const quantise = (data: ParticleDataInput): ParticleDataInput => {
  // Keys after the first whose time is `>= 1` are not sent (`bin:0x506f3d`); the client keeps the constructor's values.
  const first = data.times.findIndex((t) => f32(t) >= 1);
  const sent = Math.min(first < 0 ? KEYS : first + 1, KEYS);
  return {
    ...data,
    colors: Array.from({ length: KEYS }, (_, i) => {
      const color = data.colors[i];
      if (i >= sent || color === undefined) return DEFAULT_COLOUR;
      return [
        unsigned(color[0], 7),
        unsigned(color[1], 7),
        unsigned(color[2], 7),
        unsigned(color[3], 7)
      ] as const;
    }),
    dragCoefficient: f32(unsigned(f32(data.dragCoefficient / 5), 10) * 5),
    gravityCoefficient: f32(signed(f32(data.gravityCoefficient / 10), 12) * 10),
    inheritedVelFactor: unsigned(data.inheritedVelFactor, 9),
    lifetimeMs: clientLifetime(data.lifetimeMs),
    lifetimeVarianceMs: clientLifetime(data.lifetimeVarianceMs),
    sizes: Array.from({ length: KEYS }, (_, i) =>
      i < sent ? f32(unsigned(f32((data.sizes[i] ?? 1) / 50), 14) * 50) : 1
    ),
    times: Array.from({ length: KEYS }, (_, i) =>
      i < sent ? unsigned(data.times[i] ?? 1, 8) : (DEFAULT_TIMES[i] ?? 1)
    )
  };
};

/** Two passes: what the shared block holds in a local match (see the file header). The input is not changed. */
export const localClientParticle = (
  data: ParticleDataInput
): ParticleDataInput => quantise(quantise(data));
