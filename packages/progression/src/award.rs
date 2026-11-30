//! Match eligibility and per-seat awards (`ADR 0062` sections 1 to 3).
//!
//! Inputs are the facts the validator re-simulation produced, never a client claim (`INV-NET-006`). The caller
//! supplies each seat's `decay_index`, the count of earlier gains by the identical set of accounts in the last
//! 24 hours, because this crate holds no history.
//! spec: docs/adr/0062-ranked-points-and-progression.md#3-table

use alloc::vec::Vec;

/// Points a dropped seat loses, before the multiplier (`ADR 0062`: `base` for `dropped`).
const DROP_BASE: i32 = -12;
/// Points a winner starts with (`ADR 0062`: `base` for `won`).
const WIN_BASE: i32 = 10;
/// Points a loser starts with (`ADR 0062`: `base` for `lost`).
const LOSS_BASE: i32 = -8;
/// Highest `killPts` (`ADR 0062`).
const KILL_POINTS_MAX: i32 = 8;
/// `alivePts` scale for the winner (`ADR 0062`).
const ALIVE_POINTS_SCALE: i32 = 4;
/// Credits every non-dropped seat starts with (`ADR 0062`: `credits`).
const CREDITS_BASE: i32 = 10;
/// Credits per kill point (`ADR 0062`: `credits`).
const CREDITS_PER_KILL_POINT: i32 = 2;
/// Credits a winner adds (`ADR 0062`: `credits`).
const CREDITS_WIN_BONUS: i32 = 20;
/// Denominator of the decay table: factors are whole quarters.
const DECAY_DENOMINATOR: i32 = 4;

/// Why a match awards nothing (`ADR 0062` section 1).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ineligible {
    /// The sim never reached its verdict (`checkGameState`); a quit awards nothing.
    NoVerdict,
    /// The match began with fewer than two clients.
    TooFewClients,
    /// A CPU seat played; CPU matches award nothing.
    CpuSeat,
    /// Round 2 was not reached, or a human seat never fired.
    NotPlayed,
    /// The directory, accounts or validator could not be reached.
    ServicesUnreachable,
    /// The submitted replays disagree on who dropped; the match is void.
    ReplaysDisagree,
}

/// Match-level facts for the eligibility check (`ADR 0062` section 1).
// spec: docs/adr/0062-ranked-points-and-progression.md#1-eligibility
#[expect(
    clippy::struct_excessive_bools,
    reason = "one flag per ADR 0062 section 1 condition, read by `eligibility`"
)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MatchFacts {
    /// The sim reached its verdict.
    pub verdict_reached: bool,
    /// Clients at the start of the match.
    pub client_count: u32,
    /// A CPU seat took part.
    pub has_cpu_seat: bool,
    /// Round 2 was reached.
    pub reached_round_two: bool,
    /// Every human seat fired at least once (read from the re-simulated state).
    pub every_human_fired: bool,
    /// The directory, accounts and validator were all reachable.
    pub services_reachable: bool,
    /// The replays submitted for the match disagree on who dropped.
    pub replays_disagree_on_dropped: bool,
}

/// Checks `ADR 0062` section 1; `Ok(())` means the match awards values.
///
/// # Errors
/// Returns the first failing condition as [`Ineligible`].
// spec: docs/adr/0062-ranked-points-and-progression.md#1-eligibility
pub const fn eligibility(facts: &MatchFacts) -> Result<(), Ineligible> {
    if !facts.verdict_reached {
        Err(Ineligible::NoVerdict)
    } else if facts.client_count < 2 {
        Err(Ineligible::TooFewClients)
    } else if facts.has_cpu_seat {
        Err(Ineligible::CpuSeat)
    } else if !facts.reached_round_two || !facts.every_human_fired {
        Err(Ineligible::NotPlayed)
    } else if !facts.services_reachable {
        Err(Ineligible::ServicesUnreachable)
    } else if facts.replays_disagree_on_dropped {
        Err(Ineligible::ReplaysDisagree)
    } else {
        Ok(())
    }
}

/// One human seat's re-simulated facts (`ADR 0062` section 2).
// spec: docs/adr/0062-ranked-points-and-progression.md#2-per-seat-values-from-the-re-simulation-only
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SeatFacts {
    /// Seat index in the match; echoed in [`SeatAward::seat`].
    pub seat: u32,
    /// Team number; seats with another team are the opposing seats.
    pub team: u32,
    /// The seat belongs to a logged-in account. Guests play but receive nothing.
    pub has_account: bool,
    /// The seat's committed level (1 to 3) from the signed match header; a guest joined as 1.
    pub level: u8,
    /// Enemy bots killed; team and self kills are never counted.
    pub kills: u32,
    /// Own bots alive at the end.
    pub alive: u32,
    /// The seat left before the verdict.
    pub dropped: bool,
    /// The seat's team won.
    pub won: bool,
    /// Earlier gains by the identical account set in the last 24 hours, supplied by the caller.
    pub decay_index: u32,
}

/// One account's award for a match (`ADR 0062` section 3).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SeatAward {
    /// Seat index in the match.
    pub seat: u32,
    /// Points added (negative for a loss); the account's points have no floor.
    pub bonus: i32,
    /// Credits earned; never negative.
    pub credits: i32,
}

/// `killPts = min(8, floor(8 * kills / botsPerClient))`; `0` when `bots_per_client` is `0`.
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
#[must_use]
pub fn kill_points(kills: u32, bots_per_client: u32) -> i32 {
    scaled(KILL_POINTS_MAX, kills, bots_per_client).min(KILL_POINTS_MAX)
}

/// `floor(scale * count / bots)` clamped into `i32`; `0` when `bots` is `0`.
fn scaled(scale: i32, count: u32, bots: u32) -> i32 {
    if bots == 0 {
        return 0;
    }
    let value = i64::from(scale) * i64::from(count) / i64::from(bots);
    i32::try_from(value).unwrap_or(i32::MAX)
}

/// Gain multiplier `min(room, max(1, floor(mean committed level of the opposing seats)))`.
///
/// `opposing_levels` holds the committed level of every opposing seat; an empty slice counts as level 1.
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
#[must_use]
pub fn gain_multiplier(room: u8, opposing_levels: &[u8]) -> i32 {
    let count = i64::try_from(opposing_levels.len()).unwrap_or(i64::MAX);
    let mean = if count == 0 {
        1
    } else {
        opposing_levels.iter().map(|l| i64::from(*l)).sum::<i64>() / count
    };
    i32::try_from(mean.max(1).min(i64::from(room))).unwrap_or(1)
}

/// Loss multiplier `min(room, own level)`.
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
#[must_use]
pub fn loss_multiplier(room: u8, own_level: u8) -> i32 {
    i32::from(room.min(own_level))
}

/// Decay factor of a gain as quarters: 1st 4, 2nd 4, 3rd 2, 4th 1, then 0 (`ADR 0062`: decay `1, 1, 0.5, 0.25, 0`).
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
#[must_use]
pub const fn decay_quarters(decay_index: u32) -> i32 {
    match decay_index {
        0 | 1 => DECAY_DENOMINATOR,
        2 => 2,
        3 => 1,
        _ => 0,
    }
}

/// Awards every account seat of an eligible match (`ADR 0062` section 3).
///
/// Returns nothing when [`eligibility`] fails. Guests get no award. `room` is the room's channel level
/// (1, 2 or 3) and `bots_per_client` the match's team size from the signed header.
///
/// - `base`: dropped `-12`; won `10 + killPts + alivePts`; lost `min(0, -8 + killPts)`.
/// - `bonus = base * mult * decay`, rounded toward zero. Decay applies to gains only, so a zero or negative
///   `base` keeps its full multiplier. A loser or dropper uses the loss multiplier.
/// - `credits = (10 + 2 * killPts + (won ? 20 : 0)) * gainMult * decay`, `0` when dropped. The ADR writes decay
///   into this formula without a gains-only limit, so a loser's credits decay too (`HYPOTHESIS`: reading of the ADR).
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
#[must_use]
pub fn award(
    facts: &MatchFacts,
    room: u8,
    bots_per_client: u32,
    seats: &[SeatFacts],
) -> Vec<SeatAward> {
    if eligibility(facts).is_err() {
        return Vec::new();
    }
    seats
        .iter()
        .filter(|seat| seat.has_account)
        .map(|seat| seat_award(room, bots_per_client, seat, seats))
        .collect()
}

/// Computes one seat's award against the full seat list.
fn seat_award(room: u8, bots_per_client: u32, seat: &SeatFacts, seats: &[SeatFacts]) -> SeatAward {
    let kill_pts = kill_points(seat.kills, bots_per_client);
    let alive_pts = if seat.won && !seat.dropped {
        scaled(ALIVE_POINTS_SCALE, seat.alive, bots_per_client)
    } else {
        0
    };
    let gain = !seat.dropped && seat.won;
    let base = if seat.dropped {
        DROP_BASE
    } else if seat.won {
        WIN_BASE + kill_pts + alive_pts
    } else {
        (LOSS_BASE + kill_pts).min(0)
    };

    let opposing: Vec<u8> = seats
        .iter()
        .filter(|other| other.team != seat.team)
        .map(|other| other.level)
        .collect();
    let gain_mult = gain_multiplier(room, &opposing);
    let mult = if gain {
        gain_mult
    } else {
        loss_multiplier(room, seat.level.max(1))
    };
    let decay = decay_quarters(seat.decay_index);

    let bonus = if gain {
        base.saturating_mul(mult).saturating_mul(decay) / DECAY_DENOMINATOR
    } else {
        base.saturating_mul(mult)
    };
    let credits = if seat.dropped {
        0
    } else {
        let wins = if seat.won { CREDITS_WIN_BONUS } else { 0 };
        (CREDITS_BASE + CREDITS_PER_KILL_POINT * kill_pts + wins)
            .saturating_mul(gain_mult)
            .saturating_mul(decay)
            / DECAY_DENOMINATOR
    };
    SeatAward {
        seat: seat.seat,
        bonus,
        credits,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A match that passes every eligibility check.
    const OK: MatchFacts = MatchFacts {
        verdict_reached: true,
        client_count: 2,
        has_cpu_seat: false,
        reached_round_two: true,
        every_human_fired: true,
        services_reachable: true,
        replays_disagree_on_dropped: false,
    };

    /// A 1v1 seat with the given outcome.
    const fn seat(seat: u32, team: u32, level: u8, kills: u32, alive: u32, won: bool) -> SeatFacts {
        SeatFacts {
            seat,
            team,
            has_account: true,
            level,
            kills,
            alive,
            dropped: false,
            won,
            decay_index: 0,
        }
    }

    /// Each eligibility rule refuses alone.
    // spec: docs/adr/0062-ranked-points-and-progression.md#1-eligibility
    #[test]
    fn eligibility_refuses_each_condition() {
        assert_eq!(eligibility(&OK), Ok(()));
        let cases = [
            (
                MatchFacts {
                    verdict_reached: false,
                    ..OK
                },
                Ineligible::NoVerdict,
            ),
            (
                MatchFacts {
                    client_count: 1,
                    ..OK
                },
                Ineligible::TooFewClients,
            ),
            (
                MatchFacts {
                    has_cpu_seat: true,
                    ..OK
                },
                Ineligible::CpuSeat,
            ),
            (
                MatchFacts {
                    reached_round_two: false,
                    ..OK
                },
                Ineligible::NotPlayed,
            ),
            (
                MatchFacts {
                    every_human_fired: false,
                    ..OK
                },
                Ineligible::NotPlayed,
            ),
            (
                MatchFacts {
                    services_reachable: false,
                    ..OK
                },
                Ineligible::ServicesUnreachable,
            ),
            (
                MatchFacts {
                    replays_disagree_on_dropped: true,
                    ..OK
                },
                Ineligible::ReplaysDisagree,
            ),
        ];
        for (facts, expected) in cases {
            assert_eq!(eligibility(&facts), Err(expected));
            let seats = [seat(0, 0, 1, 3, 3, true), seat(1, 1, 1, 0, 0, false)];
            assert_eq!(award(&facts, 1, 3, &seats), Vec::<SeatAward>::new());
        }
    }

    /// `killPts` band edges and the clamp at 8.
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    #[test]
    fn kill_points_floor_and_cap() {
        assert_eq!(kill_points(0, 3), 0);
        assert_eq!(kill_points(1, 3), 2);
        assert_eq!(kill_points(2, 3), 5);
        assert_eq!(kill_points(3, 3), 8);
        assert_eq!(kill_points(9, 3), 8);
        assert_eq!(kill_points(5, 0), 0);
        assert_eq!(kill_points(1, 4), 2);
    }

    /// Decay table: 1, 1, 0.5, 0.25, then 0.
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    #[test]
    fn decay_table() {
        let quarters: Vec<i32> = (0..6).map(decay_quarters).collect();
        assert_eq!(quarters, [4, 4, 2, 1, 0, 0]);
    }

    /// Gain multiplier floors the mean, clamps to `[1, room]`; the loss multiplier is `min(room, level)`.
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    #[test]
    fn multipliers() {
        assert_eq!(gain_multiplier(3, &[1, 2]), 1);
        assert_eq!(gain_multiplier(3, &[2, 3]), 2);
        assert_eq!(gain_multiplier(3, &[3, 3]), 3);
        assert_eq!(gain_multiplier(1, &[3, 3]), 1);
        assert_eq!(gain_multiplier(2, &[3]), 2);
        assert_eq!(gain_multiplier(3, &[]), 1);
        assert_eq!(loss_multiplier(3, 2), 2);
        assert_eq!(loss_multiplier(1, 3), 1);
        assert_eq!(loss_multiplier(3, 3), 3);
    }

    /// A 1v1 with 3 bots each: the winner's and loser's bonus and credits (`ADR 0062`).
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    #[test]
    fn one_v_one_win_and_loss() {
        // Winner: 3 kills (8), 2 alive (floor(8/3) = 2): base 20. Loser: 1 kill (2): min(0, -6) = -6.
        let seats = [seat(0, 0, 1, 3, 2, true), seat(1, 1, 1, 1, 0, false)];
        let awards = award(&OK, 1, 3, &seats);
        assert_eq!(
            awards,
            [
                SeatAward {
                    seat: 0,
                    bonus: 20,
                    credits: 10 + 16 + 20
                },
                SeatAward {
                    seat: 1,
                    bonus: -6,
                    credits: 10 + 4
                },
            ]
        );
    }

    /// A loser with enough kills drops to zero, never positive.
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    #[test]
    fn loss_base_caps_at_zero() {
        let seats = [seat(0, 0, 1, 0, 3, true), seat(1, 1, 1, 3, 0, false)];
        let loser = award(&OK, 1, 3, &seats)[1];
        assert_eq!(loser.bonus, 0);
    }

    /// Stalling pays nobody: a win with no kills is 10 plus alive points; a loss with no kills is -8.
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    #[test]
    fn stall_pays_the_winner_only_the_base() {
        let seats = [seat(0, 0, 1, 0, 3, true), seat(1, 1, 1, 0, 3, false)];
        let awards = award(&OK, 1, 3, &seats);
        assert_eq!(awards[0].bonus, 10 + 4);
        assert_eq!(awards[1].bonus, -8);
    }

    /// A dropper loses 12 times the loss multiplier and earns no credits.
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    #[test]
    fn dropped_seat() {
        let mut dropper = seat(0, 0, 2, 3, 3, false);
        dropper.dropped = true;
        let seats = [dropper, seat(1, 1, 2, 0, 3, true)];
        let awards = award(&OK, 3, 3, &seats);
        assert_eq!(
            awards[0],
            SeatAward {
                seat: 0,
                bonus: -24,
                credits: 0
            }
        );
        // The winner's opponent has level 2: multiplier 2, 10 + 4 alive = 14, times 2.
        assert_eq!(awards[1].bonus, 28);
    }

    /// Loss uses the loser's own level (clamped to the room); gain uses the opposing mean level.
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    #[test]
    fn level_weighted() {
        let seats = [seat(0, 0, 3, 0, 3, true), seat(1, 1, 1, 0, 0, false)];
        let awards = award(&OK, 3, 3, &seats);
        // Winner faces level 1: x1. Loser has level 1: x1.
        assert_eq!(awards[0].bonus, 14);
        assert_eq!(awards[1].bonus, -8);
        let seats = [seat(0, 0, 1, 0, 3, true), seat(1, 1, 3, 0, 0, false)];
        let awards = award(&OK, 3, 3, &seats);
        assert_eq!(awards[0].bonus, 14 * 3);
        assert_eq!(awards[1].bonus, -8 * 3);
    }

    /// Decay scales gains only and rounds toward zero; losses keep the full multiplier.
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    #[test]
    fn decay_applies_to_gains_only() {
        for (index, bonus, credits) in [(0, 14, 30), (1, 14, 30), (2, 7, 15), (3, 3, 7), (4, 0, 0)]
        {
            let mut winner = seat(0, 0, 1, 0, 3, true);
            winner.decay_index = index;
            let mut loser = seat(1, 1, 1, 0, 0, false);
            loser.decay_index = index;
            let awards = award(&OK, 1, 3, &[winner, loser]);
            assert_eq!(awards[0].bonus, bonus, "decay index {index}");
            assert_eq!(awards[0].credits, credits, "decay index {index}");
            assert_eq!(
                awards[1].bonus, -8,
                "loss keeps its multiplier at index {index}"
            );
        }
    }

    /// Negative products round toward zero, not down.
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    #[test]
    fn rounding_is_toward_zero() {
        // 3 kills of 3 bots wins 10 + 8 = 18; index 3 is a quarter: 18 / 4 = 4 (4.5 truncated).
        let mut winner = seat(0, 0, 1, 3, 0, true);
        winner.decay_index = 3;
        let awards = award(&OK, 1, 3, &[winner, seat(1, 1, 1, 0, 0, false)]);
        assert_eq!(awards[0].bonus, 4);
    }

    /// Guests receive nothing and do not stop the account seats being awarded.
    // spec: docs/adr/0062-ranked-points-and-progression.md#1-eligibility
    #[test]
    fn guests_receive_nothing() {
        let mut guest = seat(1, 1, 1, 0, 0, false);
        guest.has_account = false;
        let awards = award(&OK, 1, 3, &[seat(0, 0, 1, 0, 3, true), guest]);
        assert_eq!(awards.len(), 1);
        assert_eq!(awards[0].seat, 0);
    }
}
