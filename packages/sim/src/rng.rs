//! Counter-based random streams (ADR 0011, "Randomness").
//!
//! Draw `n` of stream `s` is a pure function of `(seed, s, n)`, so restoring the counters in
//! [`RngState`] and re-simulating replays the same draws. This does not reproduce Torque's `gRandGen`
//! sequence: parity with the original's random outcomes is not a goal (ADR 0011); the *shape* of each draw
//! (`getRandom(a, b)` is an inclusive integer, `getRandom()` is a float in `[0, 1)`) follows stock
//! `getRandom` (`vendor/tge14/…/engine/math/mathTypes.cc:533`).

use botzin_game_schema::state::RngState;

/// The independent random streams, one per game rule that draws.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stream {
    /// Wind direction, speed and the time to the next roll.
    Wind,
    /// Spawn tie-breaks and jitter.
    Spawn,
    /// Team shuffles and the better-balanced-team coin flip.
    TurnOrder,
    /// The once-per-match team-mix roll.
    TeamMix,
    /// The winner coin flip when score, kills and team size tie.
    Verdict,
    /// `respawnItems` and `getItemSpawnPoint`: the drop sphere, the jitter and the kind roll (T-145).
    Items,
}

/// A distinct constant per stream, mixed into the key so streams never share draws.
const fn stream_id(stream: Stream) -> u64 {
    match stream {
        Stream::Wind => 1,
        Stream::Spawn => 2,
        Stream::TurnOrder => 3,
        Stream::TeamMix => 4,
        Stream::Verdict => 5,
        Stream::Items => 6,
    }
}

/// The `SplitMix64` finaliser: a bijective, well-mixed 64-bit hash.
const fn mix(value: u64) -> u64 {
    let mut z = value.wrapping_add(0x9E37_79B9_7F4A_7C15);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

/// Draw `counter` of `stream` for `seed`, as 64 random bits. Pure: no state, no clock.
#[must_use]
pub fn draw(seed: [u32; 2], stream: Stream, counter: u32) -> u64 {
    draw_keyed(seed, stream_id(stream), counter)
}

/// Draw `counter` of the stream named by a raw `stream_key`, for `seed`: what [`draw`] computes for a [`Stream`]. For
/// rules that are a pure function of an index and keep no counter in [`RngState`], such as the lightning strikes
/// (T-203), so adding them changes neither the state nor its hash. Keys of `1 << 63` and above never meet a
/// [`Stream`] id.
#[must_use]
pub fn draw_keyed(seed: [u32; 2], stream_key: u64, counter: u32) -> u64 {
    let key = (u64::from(seed[0]) << 32) | u64::from(seed[1]);

    mix(mix(key ^ stream_key.wrapping_mul(0xD6E8_FEB8_6659_FD93)) ^ u64::from(counter))
}

/// The counter of `stream` in `rng`.
const fn counter_mut(rng: &mut RngState, stream: Stream) -> &mut u32 {
    match stream {
        Stream::Wind => &mut rng.wind,
        Stream::Spawn => &mut rng.spawn,
        Stream::TurnOrder => &mut rng.turn_order,
        Stream::TeamMix => &mut rng.team_mix,
        Stream::Verdict => &mut rng.verdict,
        Stream::Items => &mut rng.items,
    }
}

/// Takes the next draw of `stream` and advances its counter.
pub fn next(rng: &mut RngState, stream: Stream) -> u64 {
    let seed = rng.seed;
    let counter = counter_mut(rng, stream);
    let n = *counter;

    *counter = n.wrapping_add(1);
    draw(seed, stream, n)
}

/// `getRandom(min, max)`: an integer in the inclusive range; the bounds are swapped when `min > max`, as
/// stock `getRandom` does.
pub fn range(rng: &mut RngState, stream: Stream, min: i64, max: i64) -> i64 {
    let (low, high) = if min > max { (max, min) } else { (min, max) };
    let span = u64::try_from(high.saturating_sub(low).saturating_add(1))
        .unwrap_or(1)
        .min(1 << 32);
    let offset = ((next(rng, stream) >> 32) * span) >> 32;

    low.saturating_add(i64::try_from(offset).unwrap_or(0))
}

/// `getRandom()`: a float in `[0, 1)` with 23 random mantissa bits.
pub fn unit(rng: &mut RngState, stream: Stream) -> f32 {
    let mantissa = u32::try_from(next(rng, stream) >> 41).unwrap_or(0);

    f32::from_bits(0x3F80_0000 | mantissa) - 1.0
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A fresh counter state with a given seed.
    fn fresh(seed: [u32; 2]) -> RngState {
        RngState {
            seed,
            wind: 0,
            spawn: 0,
            turn_order: 0,
            team_mix: 0,
            verdict: 0,
            items: 0,
        }
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// ADR 0011 "Randomness": a draw is a pure function of `(seed, stream, counter)`, and the counters in the
    /// state replay the same sequence after a restore.
    fn draws_are_pure_functions_of_seed_stream_and_counter() {
        let mut a = fresh([1, 2]);
        let first: Vec<u64> = (0..4).map(|_| next(&mut a, Stream::Wind)).collect();

        assert_eq!(a.wind, 4);
        assert_eq!(
            first,
            (0..4)
                .map(|n| draw([1, 2], Stream::Wind, n))
                .collect::<Vec<_>>()
        );
        let mut b = fresh([1, 2]);

        assert_eq!(
            first,
            (0..4)
                .map(|_| next(&mut b, Stream::Wind))
                .collect::<Vec<_>>()
        );
        assert_ne!(
            draw([1, 2], Stream::Wind, 0),
            draw([1, 2], Stream::Spawn, 0)
        );
        assert_ne!(draw([1, 2], Stream::Wind, 0), draw([2, 1], Stream::Wind, 0));
    }

    #[test]
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen_test::wasm_bindgen_test)]
    /// Stock `getRandom(a, b)` is inclusive on both ends and swaps reversed bounds
    /// (`mathTypes.cc:533`); `getRandom()` is in `[0, 1)`.
    fn range_is_inclusive_and_unit_is_half_open() {
        let mut rng = fresh([7, 9]);
        let mut seen = [false; 7];

        for _ in 0..2000 {
            let value = range(&mut rng, Stream::Wind, 7, 1);

            assert!((1..=7).contains(&value));
            seen[usize::try_from(value - 1).unwrap()] = true;
        }
        assert!(seen.iter().all(|hit| *hit), "every value 1..=7 is drawn");
        for _ in 0..2000 {
            let value = unit(&mut rng, Stream::Spawn);

            assert!((0.0..1.0).contains(&value));
        }
        assert_eq!(range(&mut rng, Stream::Wind, 5, 5), 5);
    }
}
