// The stock `MRandomLCG` (`vendor/tge14/$HWNDPARENT/engine/math/mRandom.cc`): the Lehmer generator, multiplier 16807
// modulo 2^31 - 1. The explosion, debris and splash rules draw from it as the engine draws from `sgRandom` and `gRandGen`
// (`explosion.cc:661`, `debris.cc:447`), so a replay of one shot is the same every time. Presentation only: nothing the
// simulation reads. The particle emitters have their own copy in Rust (`packages/movie/src/particles.rs`).

/** The modulus, `S32_MAX`. */
const MODULUS = 2_147_483_647;

/** The multiplier. */
const MULTIPLIER = 16_807;

/** Creates a generator in state `seed` (the engine's seed is 1). */
export const createRandom = (seed = 1) => {
  let state = seed;

  /** `MRandomLCG::randI()`: the next integer in `1..=2^31 - 2`. */
  const randI = () => {
    // `16807 * 2^31` is below 2^53, so the product is exact in a double.
    state = (state * MULTIPLIER) % MODULUS;

    return state;
  };

  /** `randF()`: the next float in `0..=1`. */
  const randF = () => Math.fround(randI() * Math.fround(1 / MODULUS));

  return {
    /** `randF()`. */
    randF,
    /** `randI()`. */
    randI,
    /** `randI(min, max)`: `min + randI() % (max - min + 1)`, so both ends can occur. */
    randIn: (min: number, max: number) => min + (randI() % (max - min + 1)),
    /** `randF(min, max)`. */
    randRange: (min: number, max: number) => min + (max - min) * randF(),
    /** Puts the generator back to `seed`. */
    reset: (value = seed) => {
      state = value;
    },
    /** The generator's current state, to put back with `reset` (the warm-up stage restores it). */
    state: () => state
  };
};

/** The generator of the engine's effects. */
export type Random = ReturnType<typeof createRandom>;
