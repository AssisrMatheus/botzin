//! Match eligibility and per-seat awards (`ADR 0062` sections 1 to 3).
//!
//! Inputs are the facts the validator re-simulation produced, never a client claim (`INV-NET-006`).
//! The wire format retains its historical room, level and decay fields for compatibility.
//! spec: docs/adr/0062-ranked-points-and-progression.md#3-table

use alloc::vec::Vec;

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
    /// Points earned from enemy kills and victory.
    pub bonus: i32,
    /// Credits earned; never negative.
    pub credits: i32,
}

/// Earned experience points, one per 10,000 committed points (original website FAQ §6.3).
#[must_use]
pub const fn earned_xp(points: i64) -> i64 {
    if points > 0 { points / 10_000 } else { 0 }
}

/// Awards 200 points per enemy kill and 300 for victory, with one credit per point.
/// Source: `originals/website/br_faq.html` and `en_faq.html`, §6.1.
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
#[must_use]
pub fn award(
    facts: &MatchFacts,
    _room: u8,
    _bots_per_client: u32,
    seats: &[SeatFacts],
) -> Vec<SeatAward> {
    if eligibility(facts).is_err() {
        return Vec::new();
    }
    seats
        .iter()
        .filter(|seat| seat.has_account)
        .map(|seat| {
            let kills = i32::try_from(seat.kills).unwrap_or(i32::MAX);
            let victory = if seat.won && !seat.dropped { 300 } else { 0 };
            let points = kills.saturating_mul(200).saturating_add(victory);
            SeatAward {
                seat: seat.seat,
                bonus: points,
                credits: points,
            }
        })
        .collect()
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

    /// All three examples from FAQ §6.1 and XP threshold boundaries from §6.3.
    #[test]
    fn website_examples() {
        for (kills, won, expected) in [(3, true, 900), (0, true, 300), (1, false, 200)] {
            let awards = award(&OK, 2, 3, &[seat(0, 0, 2, kills, 0, won)]);
            assert_eq!((awards[0].bonus, awards[0].credits), (expected, expected));
        }
        for (points, xp) in [(9_999, 0), (10_000, 1), (20_100, 2)] {
            assert_eq!(earned_xp(points), xp);
        }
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
