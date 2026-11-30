//! The award table of `botzin-progression` (ADR 0062 sections 1 to 3) as a WebAssembly module with a C ABI, so the
//! TypeScript workers (the classic directory's pending awards, the `MatchValidator` Durable Object's commit; T-528)
//! award with the one implementation instead of a copy. `botzin-progression` stays `no_std`; this crate links std
//! because a `cdylib` needs it.
//!
//! The host writes the match into a buffer from [`botzin_progression_alloc`] in the layout of [`decode`]
//! (little-endian, fixed size: no JSON parser in the module), calls [`botzin_progression_award`] and reads the
//! awards at [`botzin_progression_out_ptr`]: per award `seat u32, bonus i32, credits i32` (12 bytes).
//! spec: docs/adr/0062-ranked-points-and-progression.md#3-table

use core::cell::RefCell;

use botzin_progression::{MatchFacts, SeatFacts, award};

/// Bytes of the match header in the input.
pub const HEADER_BYTES: usize = 16;
/// Bytes of one seat in the input.
pub const SEAT_BYTES: usize = 24;
/// Bytes of one award in the output.
pub const AWARD_BYTES: usize = 12;
/// What [`botzin_progression_award`] returns for an input that is not the layout of [`decode`].
pub const MALFORMED: u32 = u32::MAX;

thread_local! {
    /// The last call's awards, encoded.
    static OUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// A little-endian reader over the input.
struct Reader<'a> {
    /// The bytes left.
    rest: &'a [u8],
}

impl Reader<'_> {
    /// The next `N` bytes.
    fn take<const N: usize>(&mut self) -> Option<[u8; N]> {
        let (head, rest) = self.rest.split_first_chunk::<N>()?;

        self.rest = rest;
        Some(*head)
    }

    /// The next byte.
    fn byte(&mut self) -> Option<u8> {
        self.take::<1>().map(|[byte]| byte)
    }

    /// The next flag: 0 or 1.
    fn flag(&mut self) -> Option<bool> {
        match self.byte()? {
            0 => Some(false),
            1 => Some(true),
            _ => None,
        }
    }

    /// The next `u32`.
    fn word(&mut self) -> Option<u32> {
        self.take::<4>().map(u32::from_le_bytes)
    }
}

/// The decoded input: match facts, the room (channel 1 to 3), bots per client and the seats.
pub type Input = (MatchFacts, u8, u32, Vec<SeatFacts>);

/// Reads the input layout:
///
/// - header (16 bytes): `verdictReached u8, hasCpuSeat u8, reachedRoundTwo u8, everyHumanFired u8,
///   servicesReachable u8, replaysDisagree u8, room u8, seatCount u8, clientCount u32, botsPerClient u32`;
/// - then `seatCount` seats (24 bytes each): `seat u32, team u32, kills u32, alive u32, decayIndex u32,
///   hasAccount u8, level u8, dropped u8, won u8`.
///
/// Flags are 0 or 1. `None` when the bytes are not exactly that.
#[must_use]
pub fn decode(bytes: &[u8]) -> Option<Input> {
    let mut reader = Reader { rest: bytes };
    let verdict_reached = reader.flag()?;
    let has_cpu_seat = reader.flag()?;
    let reached_round_two = reader.flag()?;
    let every_human_fired = reader.flag()?;
    let services_reachable = reader.flag()?;
    let replays_disagree_on_dropped = reader.flag()?;
    let room = reader.byte()?;
    let count = usize::from(reader.byte()?);
    let client_count = reader.word()?;
    let bots_per_client = reader.word()?;
    let mut seats = Vec::with_capacity(count);

    for _ in 0..count {
        let seat = reader.word()?;
        let team = reader.word()?;
        let kills = reader.word()?;
        let alive = reader.word()?;
        let decay_index = reader.word()?;
        let has_account = reader.flag()?;
        let level = reader.byte()?;
        let dropped = reader.flag()?;
        let won = reader.flag()?;

        seats.push(SeatFacts {
            seat,
            team,
            has_account,
            level,
            kills,
            alive,
            dropped,
            won,
            decay_index,
        });
    }
    if !reader.rest.is_empty() {
        return None;
    }
    Some((
        MatchFacts {
            verdict_reached,
            client_count,
            has_cpu_seat,
            reached_round_two,
            every_human_fired,
            services_reachable,
            replays_disagree_on_dropped,
        },
        room,
        bots_per_client,
        seats,
    ))
}

/// Awards the decoded input with `botzin_progression::award` and encodes the awards (12 bytes each).
#[must_use]
pub fn award_encoded(bytes: &[u8]) -> Option<Vec<u8>> {
    let (facts, room, bots_per_client, seats) = decode(bytes)?;
    let awards = award(&facts, room, bots_per_client, &seats);
    let mut out = Vec::with_capacity(awards.len() * AWARD_BYTES);

    for each in awards {
        out.extend_from_slice(&each.seat.to_le_bytes());
        out.extend_from_slice(&each.bonus.to_le_bytes());
        out.extend_from_slice(&each.credits.to_le_bytes());
    }
    Some(out)
}

/// Allocates a zeroed buffer of `len` bytes for the host to fill; release it with [`botzin_progression_dealloc`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_progression_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0_u8; len].into_boxed_slice()).cast::<u8>()
}

/// Releases a buffer from [`botzin_progression_alloc`].
///
/// # Safety
/// `ptr` and `len` must be exactly the pointer and length of one live [`botzin_progression_alloc`] buffer, and the
/// buffer must not be used afterwards.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_progression_dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    // SAFETY: the caller passes the pointer and length of a boxed slice made by `botzin_progression_alloc`.
    drop(unsafe { Box::from_raw(core::ptr::slice_from_raw_parts_mut(ptr, len)) });
}

/// Awards the match in the buffer (the layout of [`decode`]): returns the number of awards (0 when the match is not
/// eligible or every seat is a guest), or [`MALFORMED`]. The awards are at [`botzin_progression_out_ptr`].
///
/// # Safety
/// `ptr` must address `len` readable bytes, or `len` must be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_progression_award(ptr: *const u8, len: usize) -> u32 {
    let bytes = if ptr.is_null() || len == 0 {
        &[][..]
    } else {
        // SAFETY: the caller guarantees `ptr` addresses `len` readable bytes and it is non-null here.
        unsafe { core::slice::from_raw_parts(ptr, len) }
    };
    let encoded = award_encoded(bytes);
    let count = encoded.as_ref().map_or(MALFORMED, |out| {
        u32::try_from(out.len() / AWARD_BYTES).unwrap_or(MALFORMED)
    });

    OUT.with(|cell| *cell.borrow_mut() = encoded.unwrap_or_default());
    count
}

/// The address of the last call's awards; valid until the next call.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_progression_out_ptr() -> *const u8 {
    OUT.with(|cell| cell.borrow().as_ptr())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The header of an eligible 1v1 in room `room`.
    fn header(room: u8, seats: u8) -> Vec<u8> {
        let mut bytes = vec![1, 0, 1, 1, 1, 0, room, seats];

        bytes.extend_from_slice(&2_u32.to_le_bytes());
        bytes.extend_from_slice(&3_u32.to_le_bytes());
        bytes
    }

    /// One seat.
    fn seat(seat: u32, team: u32, kills: u32, alive: u32, level: u8, won: bool) -> Vec<u8> {
        let mut bytes = Vec::new();

        for word in [seat, team, kills, alive, 0] {
            bytes.extend_from_slice(&word.to_le_bytes());
        }
        bytes.extend_from_slice(&[1, level, 0, u8::from(won)]);
        bytes
    }

    /// Reads the encoded awards back.
    fn awards(out: &[u8]) -> Vec<(u32, i32, i32)> {
        let (chunks, rest) = out.as_chunks::<AWARD_BYTES>();

        assert_eq!(rest.len(), 0);
        chunks
            .iter()
            .map(|chunk| {
                let word = |at: usize| <[u8; 4]>::try_from(&chunk[at..at + 4]).unwrap();
                (
                    u32::from_le_bytes(word(0)),
                    i32::from_le_bytes(word(4)),
                    i32::from_le_bytes(word(8)),
                )
            })
            .collect()
    }

    #[test]
    /// The encoded form awards exactly what `botzin_progression::award` gives for the same facts: a 1v1 with 3 bots
    /// each, the winner killing 2 with 1 alive, both level 1, in room 2.
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    fn the_encoded_award_is_the_table() {
        let mut input = header(2, 2);

        input.extend(seat(0, 1, 2, 1, 1, true));
        input.extend(seat(1, 2, 0, 0, 1, false));
        let (facts, room, bots, seats) = decode(&input).unwrap();
        let expected: Vec<(u32, i32, i32)> = award(&facts, room, bots, &seats)
            .iter()
            .map(|each| (each.seat, each.bonus, each.credits))
            .collect();

        // Winner: killPts floor(16/3)=5, alivePts floor(4/3)=1, base 16, mult 1 → 16; credits (10+10+20)*1 = 40.
        // Loser: base min(0, -8 + 0) = -8, mult min(2, 1) = 1 → -8; credits 10.
        assert_eq!(expected, [(0, 16, 40), (1, -8, 10)]);
        assert_eq!(awards(&award_encoded(&input).unwrap()), expected);
    }

    #[test]
    /// A wrong length, a flag that is not 0 or 1, or a trailing byte is refused, never read with defaults.
    fn malformed_input_is_refused() {
        let mut input = header(1, 1);

        input.extend(seat(0, 1, 0, 0, 1, true));
        assert!(decode(&input).is_some());
        assert!(decode(&input[..input.len() - 1]).is_none());
        let mut trailing = input.clone();

        trailing.push(0);
        assert!(decode(&trailing).is_none());
        let mut flag = input;

        flag[0] = 2;
        assert!(decode(&flag).is_none());
        assert!(decode(&[]).is_none());
    }

    #[test]
    /// An ineligible match (a CPU seat) awards nothing, and a guest seat gets no award.
    // spec: docs/adr/0062-ranked-points-and-progression.md#1-eligibility
    fn ineligible_matches_and_guests_get_nothing() {
        let mut cpu = header(1, 2);

        cpu[1] = 1;
        cpu.extend(seat(0, 1, 1, 1, 1, true));
        cpu.extend(seat(1, 2, 0, 0, 1, false));
        assert_eq!(award_encoded(&cpu).unwrap(), Vec::<u8>::new());
        let mut guest = header(1, 2);

        guest.extend(seat(0, 1, 1, 1, 1, true));
        let mut second = seat(1, 2, 0, 0, 1, false);

        second[20] = 0;
        guest.extend(second);
        assert_eq!(
            awards(&award_encoded(&guest).unwrap())
                .iter()
                .map(|each| each.0)
                .collect::<Vec<_>>(),
            [0]
        );
    }
}
