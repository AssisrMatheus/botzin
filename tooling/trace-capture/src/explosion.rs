//! The T-072 records of an explosion and the scenario questions that ask about them.
//!
//! `coverage <target> <x> <y> <z> <path> <result>` is one `calcExplosionCoverage` call (`bin:0x4ed6c0`) for a target of the
//! radius search; `push <bot> <position x3> <impulse x3> <mass> <velocity before x3> <velocity after x3>` is one
//! `Player::applyImpulse` call (`bin:0x4a1f30`); `motion <bot> <index> <position x3> <velocity x3>` is the pushed player's
//! state at one of its next ticks. Evidence for the addresses: `crate::addr`.

use std::collections::HashMap;

use crate::addr;
use crate::trace::{MissionArea, Rec, word_text};
use crate::verify::{Outcome, all, bad, first};

/// Largest relative difference between the recorded velocity after an impulse and `before + impulse / mass` computed in
/// `f32`. The engine divides and adds on the x87 stack and stores each result as an `f32`, so a double rounding can differ
/// from the `f32` computation by one unit in the last place.
const PUSH_TOLERANCE: f32 = 2.0e-6;

/// Words of a `push` record: bot, position, impulse, mass, velocity before, velocity after.
const PUSH_WORDS: usize = 14;
/// Words of a `motion` record: bot, index, position, velocity.
const MOTION_WORDS: usize = 8;

/// The bots recorded at the shot's start, as object words.
fn bots(shot: &[Rec]) -> Vec<u32> {
    all(shot, "bot")
        .iter()
        .filter_map(|rec| rec.word(0).ok())
        .collect()
}

/// Reads `rec` values `from..from + 3` as finite floats.
fn vec3(n: usize, rec: &Rec, from: usize) -> Result<[f32; 3], String> {
    let mut out = [0.0_f32; 3];
    for (axis, slot) in out.iter_mut().enumerate() {
        let value = rec.float(from + axis).map_err(|e| bad(&e))?;
        if !value.is_finite() {
            return Err(format!(
                "shot {n} field {} value {}: not finite",
                rec.key,
                from + axis
            ));
        }
        *slot = value;
    }
    Ok(out)
}

/// Syntax and sequence checks of the `coverage`, `push` and `motion` records of one shot (part of check 1).
pub(crate) fn check(n: usize, shot: &[Rec]) -> Outcome {
    let known = bots(shot);
    let mut next: HashMap<u32, u32> = HashMap::new();
    for rec in shot {
        match rec.key.as_str() {
            "coverage" => coverage(n, rec)?,
            "push" => {
                let bot = push(n, rec, &known)?;
                let _ = next.insert(bot, 0);
            }
            "motion" => motion(n, rec, &known, &mut next)?,
            _ => {}
        }
    }
    Ok(())
}

/// A bot word that must be one of the recorded bots.
fn member(n: usize, rec: &Rec, known: &[u32]) -> Result<u32, String> {
    let bot = rec.word(0).map_err(|e| bad(&e))?;
    if known.contains(&bot) {
        Ok(bot)
    } else {
        Err(format!(
            "shot {n} field {} target {}: not among the recorded bots",
            rec.key,
            word_text(bot)
        ))
    }
}

/// Checks one `coverage` record.
fn coverage(n: usize, rec: &Rec) -> Outcome {
    if rec.vals.len() != 6 {
        return Err(format!(
            "shot {n} field coverage: expected target, position x3, path, result (6 values), found {}",
            rec.vals.len()
        ));
    }
    let _ = rec.word(0).map_err(|e| bad(&e))?;
    let _ = vec3(n, rec, 1)?;
    let path = rec.vals.get(4).map_or("", String::as_str);
    let Some((_, expected)) = addr::COVERAGE_PATHS.iter().find(|(name, _)| *name == path) else {
        return Err(format!(
            "shot {n} field coverage path {path:?}: not one of clear, up-blocked, over-blocked, over-clear (the stops between bin:0x4ed7cf and the return do not match the decompiled paths)"
        ));
    };
    let result = rec.word(5).map_err(|e| bad(&e))?;
    let wanted = if *expected { 1.0_f32.to_bits() } else { 0 };
    if result != wanted {
        return Err(format!(
            "shot {n} field coverage result {}: path {path} returns {}",
            word_text(result),
            word_text(wanted)
        ));
    }
    if rec.cite != addr::COVERAGE_CITE {
        return Err(format!(
            "shot {n} field coverage: citation {:?}, expected {}",
            rec.cite,
            addr::COVERAGE_CITE
        ));
    }
    Ok(())
}

/// Checks one `push` record and returns its bot: the velocity after is the velocity before plus `impulse / mass`.
fn push(n: usize, rec: &Rec, known: &[u32]) -> Result<u32, String> {
    if rec.vals.len() != PUSH_WORDS {
        return Err(format!(
            "shot {n} field push: expected bot, position x3, impulse x3, mass, velocity before x3, velocity after x3 ({PUSH_WORDS} values), found {}",
            rec.vals.len()
        ));
    }
    let bot = member(n, rec, known)?;
    let _ = vec3(n, rec, 1)?;
    let impulse = vec3(n, rec, 4)?;
    let mass = rec.float(7).map_err(|e| bad(&e))?;
    let before = vec3(n, rec, 8)?;
    let after = vec3(n, rec, 11)?;
    if !mass.is_finite() || mass <= 0.0 {
        return Err(format!("shot {n} field push mass {mass}: not positive"));
    }
    for axis in 0..3 {
        let (Some(b), Some(i), Some(a)) = (before.get(axis), impulse.get(axis), after.get(axis))
        else {
            continue;
        };
        let expected = b + i / mass;
        if (a - expected).abs() > PUSH_TOLERANCE * expected.abs().max(1.0) {
            return Err(format!(
                "shot {n} field push velocity axis {axis}: after {a}, expected {expected} (before {b} + impulse {i} / mass {mass}, bin:0x4a1f30)"
            ));
        }
    }
    if rec.cite != addr::PUSH_CITE {
        return Err(format!(
            "shot {n} field push: citation {:?}, expected {}",
            rec.cite,
            addr::PUSH_CITE
        ));
    }
    Ok(bot)
}

/// Checks one `motion` record: a pushed bot, the next index of its window, finite numbers.
fn motion(n: usize, rec: &Rec, known: &[u32], next: &mut HashMap<u32, u32>) -> Outcome {
    if rec.vals.len() != MOTION_WORDS {
        return Err(format!(
            "shot {n} field motion: expected bot, index, position x3, velocity x3 ({MOTION_WORDS} values), found {}",
            rec.vals.len()
        ));
    }
    let bot = member(n, rec, known)?;
    let index = rec.word(1).map_err(|e| bad(&e))?;
    let _ = vec3(n, rec, 2)?;
    let _ = vec3(n, rec, 5)?;
    let Some(expected) = next.get_mut(&bot) else {
        return Err(format!(
            "shot {n} field motion: a sample of {} without a push before it",
            word_text(bot)
        ));
    };
    if index != *expected {
        return Err(format!(
            "shot {n} field motion {} index {index}: expected {expected}, a sample is missing or repeated",
            word_text(bot)
        ));
    }
    *expected += 1;
    if usize::try_from(*expected).is_ok_and(|count| count > addr::MOTION_TICKS) {
        return Err(format!(
            "shot {n} field motion {}: more than {} samples after one push",
            word_text(bot),
            addr::MOTION_TICKS
        ));
    }
    if rec.cite != addr::MOTION_CITE {
        return Err(format!(
            "shot {n} field motion: citation {:?}, expected {}",
            rec.cite,
            addr::MOTION_CITE
        ));
    }
    Ok(())
}

/// True when some shot has a `coverage` record whose first container cast hit (a path other than `clear`).
pub(crate) fn blocked_coverage(shots: &[Vec<Rec>]) -> bool {
    shots.iter().any(|shot| {
        all(shot, "coverage")
            .iter()
            .any(|rec| rec.vals.get(4).is_some_and(|path| path != "clear"))
    })
}

/// True when some shot's impact hit object is one of its bots and that bot has at least two `damage` records
/// (`directDamage` from `ProjectileData::onCollision`, then the splash).
pub(crate) fn direct_hit(shots: &[Vec<Rec>]) -> bool {
    shots.iter().any(|shot| {
        let Some(hit) = first(shot, "impact").and_then(|impact| impact.word(8).ok()) else {
            return false;
        };
        bots(shot).contains(&hit)
            && all(shot, "damage")
                .iter()
                .filter(|rec| rec.word(0) == Ok(hit))
                .count()
                >= 2
    })
}

/// True when some shot has a `push` followed by `ticks` samples of the same bot (indexes `0..ticks`).
pub(crate) fn push_window(shots: &[Vec<Rec>], ticks: usize) -> bool {
    shots.iter().any(|shot| {
        all(shot, "push").iter().any(|push| {
            let Ok(bot) = push.word(0) else {
                return false;
            };
            all(shot, "motion")
                .iter()
                .filter(|rec| rec.word(0) == Ok(bot))
                .count()
                >= ticks
        })
    })
}

/// True when some shot's counter was clamped by the `MissionArea` rule: a tick sample outside the area is followed by a
/// counter that is not `counter + 1` (`bin:0x4b5bde`).
pub(crate) fn leaves_area(shots: &[Vec<Rec>]) -> bool {
    shots.iter().any(|shot| {
        let Some(area) =
            first(shot, "mission_area").and_then(|rec| MissionArea::from_rec(rec).ok())
        else {
            return false;
        };
        let flight: Vec<&Rec> = shot
            .iter()
            .filter(|rec| rec.key == "tick" || rec.key == "impact")
            .collect();
        flight.windows(2).any(|pair| {
            let [now, then] = pair else {
                return false;
            };
            if now.key != "tick" {
                return false;
            }
            let (Ok(counter), Ok(after)) = (now.word(1), then.word(1)) else {
                return false;
            };
            let at = [2, 3, 4].map(|slot| now.float(slot).unwrap_or(f32::NAN));
            area.outside(at) && after != counter.wrapping_add(1)
        })
    })
}

#[cfg(test)]
/// Tests the record checks and the scenario questions on in-memory shots.
mod tests {
    use std::fmt::Write as _;

    use super::{blocked_coverage, check, direct_hit, leaves_area, push_window};
    use crate::addr;
    use crate::trace::{Rec, parse};

    /// A shot with two bots, an impact on bot 1 and two damage records for it.
    fn base() -> String {
        let mut text = String::from(
            "bot 0x00000001 0x00000000 0x00000000 0x00000000 0x00000001 0x00000000 0x42c80000 0x00000000 @bin:0x1\n\
             bot 0x00000002 0x00000000 0x00000000 0x00000000 0x00000001 0x00000000 0x42c80000 0x00000000 @bin:0x1\n\
             impact 0x9 0x1 0x0 0x0 0x0 0x0 0x0 0x0 0x00000001 0x1 0x1 @bin:0x1\n",
        );
        for amount in ["0x41700000", "0x420c0000"] {
            let _ = writeln!(
                text,
                "damage 0x00000001 0x00000000 0x42c80000 0x00000000 {amount} {amount} 0x0 0x0 0x0 @bin:0x1"
            );
        }
        text
    }

    /// Parses test text.
    fn shot(text: &str) -> Vec<Rec> {
        parse(text).unwrap_or_default()
    }

    /// A valid push followed by its window is accepted and found; a skipped index is named.
    #[test]
    fn push_and_motion() {
        let mut text = base();
        let _ = writeln!(
            text,
            "push 0x00000001 0x0 0x0 0x0 0x41200000 0x0 0x0 0x42a00000 0x0 0x0 0x0 0x3e000000 0x0 0x0 @{}",
            addr::PUSH_CITE
        );
        for index in 0..30 {
            let _ = writeln!(
                text,
                "motion 0x00000001 0x{index:08x} 0x0 0x0 0x0 0x0 0x0 0x0 @{}",
                addr::MOTION_CITE
            );
        }
        let ok = shot(&text);
        assert_eq!(check(1, &ok), Ok(()));
        assert!(push_window(std::slice::from_ref(&ok), 30));
        assert!(direct_hit(&[ok]));
        let bad = shot(&text.replace(
            "motion 0x00000001 0x00000003",
            "motion 0x00000001 0x00000004",
        ));
        assert!(check(1, &bad).is_err_and(|why| why.contains("index")));
        let wrong = shot(&text.replace("0x3e000000 0x0 0x0 @", "0x3e800000 0x0 0x0 @"));
        assert!(check(1, &wrong).is_err_and(|why| why.contains("push velocity")));
    }

    /// Coverage paths agree with their result and `clear` is not blocked.
    #[test]
    fn coverage_paths() {
        let line = |path: &str, result: &str| {
            format!(
                "{}coverage 0x00000002 0x0 0x0 0x0 {path} {result} @{}\n",
                base(),
                addr::COVERAGE_CITE
            )
        };
        assert_eq!(check(1, &shot(&line("clear", "0x3f800000"))), Ok(()));
        assert!(!blocked_coverage(&[shot(&line("clear", "0x3f800000"))]));
        assert!(blocked_coverage(&[shot(&line("up-blocked", "0x00000000"))]));
        assert_eq!(check(1, &shot(&line("over-clear", "0x3f800000"))), Ok(()));
        assert!(check(1, &shot(&line("clear", "0x00000000"))).is_err());
        assert!(check(1, &shot(&line("odd-1-0-1", "0x3f800000"))).is_err());
    }

    /// A counter that jumps after a sample outside the area is a clamp; a jump inside is not.
    #[test]
    fn area_exit() {
        let text = |y: &str| {
            format!(
                "mission_area 0x1 0xffffff18 0xfffffe20 0x00000180 0x00000180 0x41880000 @bin:0x1\n\
                 tick 0x9 0x00000000 0x0 {y} 0x42c80000 0x0 0x0 0x0 0x0 @bin:0x1\n\
                 tick 0x9 0x000001b4 0x0 {y} 0x42c80000 0x0 0x0 0x0 0x0 @bin:0x1\n"
            )
        };
        assert!(leaves_area(&[shot(&text("0xc2b00000"))]));
        assert!(!leaves_area(&[shot(&text("0xc2c80000"))]));
    }
}
