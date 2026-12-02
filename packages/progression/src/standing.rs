//! Patente, level, room gate, CPU badges and ranking order (`ADR 0062` section 3).
//! spec: docs/adr/0062-ranked-points-and-progression.md#3-table

use alloc::vec::Vec;
use core::cmp::Ordering;

/// Highest patente badge (`level_09.png`).
pub const MAX_PATENT: u8 = 9;
/// Committed points where level 2 starts.
const LEVEL_2_POINTS: i64 = 500;
/// Committed points where level 3 starts.
const LEVEL_3_POINTS: i64 = 2000;
/// Channel of the Generation-2 Championship room, outside the level gate (`main.cs:5`, `$G2_MissionType`).
const CHAMPIONSHIP_CHANNEL: u32 = 888;
/// Lowest committed points of patente 2 to 9, in order.
const PATENT_FLOORS: [i64; 8] = [100, 250, 500, 1000, 1500, 2000, 3500, 6000];

/// Patente badge 1 to 9 for the committed points; every total below 100 (and every negative one) is 1.
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
#[must_use]
pub fn patent(points: i64) -> u8 {
    let reached = PATENT_FLOORS
        .iter()
        .filter(|floor| points >= **floor)
        .count();
    u8::try_from(reached.saturating_add(1)).unwrap_or(MAX_PATENT)
}

/// The next patente badge above the committed points and the points where it starts; `None` at the top badge.
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
#[must_use]
pub fn next_patent(points: i64) -> Option<(u8, i64)> {
    let current = patent(points);
    let floor = PATENT_FLOORS.get(usize::from(current).checked_sub(1)?)?;
    Some((current.saturating_add(1), *floor))
}

/// Level (room tier) for the committed points: 1 below 500, 2 from 500, 3 from 2000, never below
/// `previous_level` (the highest ever reached; tanking cannot lower a level).
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
#[must_use]
pub const fn level_for(points: i64, previous_level: u8) -> u8 {
    let earned = if points >= LEVEL_3_POINTS {
        3
    } else if points >= LEVEL_2_POINTS {
        2
    } else {
        1
    };
    if previous_level > earned && previous_level <= 3 {
        previous_level
    } else {
        earned
    }
}

/// Whether an account of `level` may enter room `channel`.
///
/// Channels 1 to 3 are allowed iff `channel >= level` (`script:base/client/ui/mainMenuGui.gui:131-147`: a button
/// is active iff `allowedLevel >= level`; `packages/classic-menu` `open_server_list` refuses when
/// `level < profile.level`). Channel 888 is outside the level gate, so it returns `true` here: its own rules
/// (promo button, free shop, G2 bot) stay where they are. Any other channel is refused.
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
#[must_use]
pub const fn room_allowed(channel: u32, level: u8) -> bool {
    match channel {
        1..=3 => channel >= level as u32,
        CHAMPIONSHIP_CHANNEL => true,
        _ => false,
    }
}

/// CPU difficulty shown on a CPU card (`ADR 0062`: display only, CPUs have no account).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CpuDifficulty {
    /// Novice CPU.
    Novice,
    /// Advanced CPU.
    Advanced,
    /// Pro CPU.
    Pro,
}

/// Patente badge a CPU card shows: Novice 1, Advanced 5, Pro 9.
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
#[must_use]
pub const fn cpu_badge(difficulty: CpuDifficulty) -> u8 {
    match difficulty {
        CpuDifficulty::Novice => 1,
        CpuDifficulty::Advanced => 5,
        CpuDifficulty::Pro => 9,
    }
}

/// One ranked account's sort keys (`ADR 0062` ranking row).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RankEntry {
    /// Committed points.
    pub points: i64,
    /// End time of the match that first reached `points`.
    pub reached_at: i64,
    /// Account creation time.
    pub created_at: i64,
}

/// Ranking order: more points first; ties by earlier `reached_at`, then earlier `created_at`.
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
#[must_use]
pub fn rank_order(a: &RankEntry, b: &RankEntry) -> Ordering {
    b.points
        .cmp(&a.points)
        .then(a.reached_at.cmp(&b.reached_at))
        .then(a.created_at.cmp(&b.created_at))
}

/// Positions (starting at 1) for entries already sorted by [`rank_order`]: accounts with equal committed points
/// share the position of the first of them, and the next distinct total takes its row number (1, 1, 3).
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
#[must_use]
pub fn positions(sorted: &[RankEntry]) -> Vec<u32> {
    let mut out = Vec::with_capacity(sorted.len());
    let mut previous: Option<(i64, u32)> = None;
    for (index, entry) in sorted.iter().enumerate() {
        let row = u32::try_from(index).unwrap_or(u32::MAX).saturating_add(1);
        let position = match previous {
            Some((points, position)) if points == entry.points => position,
            _ => row,
        };
        previous = Some((entry.points, position));
        out.push(position);
    }
    out
}

/// Positions for one page of the ranking.
///
/// `offset` is the number of rows before the page and `first_position` the position of the page's first row
/// (one more than the accounts with strictly more points). Rows tied with the previous row share its position;
/// any other row takes its overall row number.
// spec: docs/adr/0062-ranked-points-and-progression.md#3-table
#[must_use]
pub fn page_positions(page: &[RankEntry], offset: u32, first_position: u32) -> Vec<u32> {
    let mut out = Vec::with_capacity(page.len());
    let mut previous: Option<(i64, u32)> = None;
    for (index, entry) in page.iter().enumerate() {
        let row = offset
            .saturating_add(u32::try_from(index).unwrap_or(u32::MAX))
            .saturating_add(1);
        let position = match previous {
            Some((points, position)) if points == entry.points => position,
            None => first_position,
            Some(_) => row,
        };
        previous = Some((entry.points, position));
        out.push(position);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every patente band edge, both sides.
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    #[test]
    fn patent_band_edges() {
        let cases = [
            (i64::MIN, 1),
            (-50, 1),
            (0, 1),
            (99, 1),
            (100, 2),
            (249, 2),
            (250, 3),
            (499, 3),
            (500, 4),
            (999, 4),
            (1000, 5),
            (1499, 5),
            (1500, 6),
            (1999, 6),
            (2000, 7),
            (3499, 7),
            (3500, 8),
            (5999, 8),
            (6000, 9),
            (i64::MAX, 9),
        ];
        for (points, badge) in cases {
            assert_eq!(patent(points), badge, "{points} points");
        }
    }

    /// Level edges and the never-lowered rule.
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    #[test]
    fn level_edges_and_never_lowered() {
        assert_eq!(level_for(499, 1), 1);
        assert_eq!(level_for(500, 1), 2);
        assert_eq!(level_for(1999, 1), 2);
        assert_eq!(level_for(2000, 1), 3);
        assert_eq!(level_for(-300, 1), 1);
        assert_eq!(level_for(10, 2), 2);
        assert_eq!(level_for(10, 3), 3);
        assert_eq!(level_for(600, 3), 3);
        assert_eq!(level_for(2500, 2), 3);
        assert_eq!(level_for(0, 0), 1);
    }

    /// Room gate: allowed iff `room >= level`; 888 stays separate; unknown channels are refused.
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    // spec: script:base/client/ui/mainMenuGui.gui:131-147
    #[test]
    fn room_gate() {
        for level in 1..=3u8 {
            for channel in 1..=3u32 {
                assert_eq!(room_allowed(channel, level), channel >= u32::from(level));
            }
            assert!(room_allowed(888, level));
        }
        assert!(!room_allowed(0, 1));
        assert!(!room_allowed(4, 1));
    }

    /// CPU badges.
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    #[test]
    fn cpu_badges() {
        assert_eq!(cpu_badge(CpuDifficulty::Novice), 1);
        assert_eq!(cpu_badge(CpuDifficulty::Advanced), 5);
        assert_eq!(cpu_badge(CpuDifficulty::Pro), 9);
    }

    /// Ranking order and shared positions.
    // spec: docs/adr/0062-ranked-points-and-progression.md#3-table
    #[test]
    fn ranking_order_and_positions() {
        let entry = |points, reached_at, created_at| RankEntry {
            points,
            reached_at,
            created_at,
        };
        let mut rows = [
            entry(100, 50, 1),
            entry(300, 90, 2),
            entry(100, 40, 9),
            entry(100, 40, 3),
            entry(-5, 1, 1),
        ];
        rows.sort_by(rank_order);
        assert_eq!(
            rows,
            [
                entry(300, 90, 2),
                entry(100, 40, 3),
                entry(100, 40, 9),
                entry(100, 50, 1),
                entry(-5, 1, 1)
            ]
        );
        assert_eq!(positions(&rows), [1, 2, 2, 2, 5]);
        assert_eq!(positions(&[]), Vec::<u32>::new());
        // A page starting inside a tie group keeps the group's position.
        assert_eq!(page_positions(&rows[2..], 2, 2), [2, 2, 5]);
        assert_eq!(page_positions(&rows[3..], 3, 2), [2, 5]);
        assert_eq!(page_positions(&rows[4..], 4, 5), [5]);
    }

    /// The next badge starts at the next floor and the top badge has none.
    #[test]
    fn next_patent_is_the_next_floor() {
        assert_eq!(next_patent(-10), Some((2, 100)));
        assert_eq!(next_patent(99), Some((2, 100)));
        assert_eq!(next_patent(100), Some((3, 250)));
        assert_eq!(next_patent(5999), Some((9, 6000)));
        assert_eq!(next_patent(6000), None);
    }
}
