//! The fifth check of `verify`, `scenario`: what a run must cover to serve a named capture goal (`--scenario`).
//!
//! `golden-2` (T-054) needs long arcs with real pitch, a second bot hit by another bot's shot, and a kill. A scenario
//! is a set of numbers, either the named preset or a file of `key value` lines (`min_flight_ticks`, `min_pitches`,
//! `pitch_tolerance`, `other_target_damage`, `kill`; `#` starts a comment), so a new capture goal needs no code.
//!
//! T-072 added four keys about the explosion records of [`crate::explosion`]: `blocked_coverage` (a `coverage` record whose
//! first container cast hit), `direct_hit` (an impact on a bot that is then damaged at least twice), `push_ticks <n>` (a
//! `push` followed by `n` `motion` samples of that bot) and `leaves_area` (a counter clamped after a sample outside the
//! `MissionArea`).
//!
//! T-005 adds the keys about the run-wide event stream `events.txt` ([`crate::events::EventGoals`]): `bots_min`,
//! `mounted_at_first_tick`, `equip_mounts <ticks>`, `shots_before_dry_fire`, `turn_unlocks`, `refill`, `locked_trigger_ignored`,
//! `frames_min`, `frame_order`, `tick_order`, `projectile_order`, `event_lifo`, `image_state_names <script>` and
//! `image_timeouts <seconds>...`. They are checked by the
//! `events` check of `verify` ([`crate::event_checks`]), not by [`Scenario::check`].

use crate::events::EventGoals;
use crate::trace::Rec;
use crate::verify::{Outcome, all, first};

/// What a scenario requires of the shots of a run.
#[derive(Clone, Debug, PartialEq)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "each flag is one `key yes|no` line of the scenario file grammar; a nested type would only rename them"
)]
pub struct Scenario {
    /// Some shot has at least this many `tick` records (0 = not required).
    pub min_flight_ticks: usize,
    /// At least this many distinct aim pitches over the shots (0 = not required).
    pub min_pitches: usize,
    /// Two pitches closer than this many radians are the same pitch.
    pub pitch_tolerance: f32,
    /// Some damage hits a bot other than that shot's shooter.
    pub other_target_damage: bool,
    /// Some damage leaves a bot at its maximum damage (dead).
    pub kill: bool,
    /// Some `coverage` record's first container cast hit (a path other than `clear`).
    pub blocked_coverage: bool,
    /// Some impact hit a bot that has at least two `damage` records in the shot.
    pub direct_hit: bool,
    /// Some `push` is followed by this many `motion` samples of the same bot (0 = not required).
    pub push_ticks: usize,
    /// Some shot's counter was clamped by the `MissionArea` rule.
    pub leaves_area: bool,
    /// What the run-wide event stream must show (T-005); checked by the `events` check.
    pub events: EventGoals,
}

/// Why a scenario file could not be read.
#[derive(Debug, Eq, PartialEq, thiserror::Error)]
pub enum ScenarioError {
    /// A line was not `key value`, or the key or value was not understood.
    #[error("scenario line {line}: {why}")]
    Line {
        /// One-based line number.
        line: usize,
        /// What was wrong.
        why: String,
    },
}

impl Scenario {
    /// The preset with this name, if there is one (`golden-2`).
    #[must_use]
    pub fn named(name: &str) -> Option<Self> {
        (name == "golden-2").then_some(Self {
            min_flight_ticks: 45,
            min_pitches: 3,
            pitch_tolerance: 0.01,
            other_target_damage: true,
            kill: true,
            blocked_coverage: false,
            direct_hit: false,
            push_ticks: 0,
            leaves_area: false,
            events: EventGoals::default(),
        })
    }

    /// Parses a scenario file; keys not given stay off.
    ///
    /// # Errors
    ///
    /// Returns [`ScenarioError::Line`] for an unknown key or an unreadable value.
    pub fn parse(text: &str) -> Result<Self, ScenarioError> {
        let mut scenario = Self {
            min_flight_ticks: 0,
            min_pitches: 0,
            pitch_tolerance: 0.01,
            other_target_damage: false,
            kill: false,
            blocked_coverage: false,
            direct_hit: false,
            push_ticks: 0,
            leaves_area: false,
            events: EventGoals::default(),
        };
        for (index, line) in text.lines().enumerate() {
            let line = line.split('#').next().unwrap_or_default().trim();
            if line.is_empty() {
                continue;
            }
            let bad = |why: &str| ScenarioError::Line {
                line: index + 1,
                why: why.to_owned(),
            };
            let (key, value) = line
                .split_once(char::is_whitespace)
                .ok_or_else(|| bad("expected `key value`"))?;
            let value = value.trim();
            let flag = || match value {
                "yes" | "true" => Ok(true),
                "no" | "false" => Ok(false),
                _ => Err(bad("expected yes or no")),
            };
            match key {
                "min_flight_ticks" => {
                    scenario.min_flight_ticks = value.parse().map_err(|_| bad("not an integer"))?;
                }
                "min_pitches" => {
                    scenario.min_pitches = value.parse().map_err(|_| bad("not an integer"))?;
                }
                "pitch_tolerance" => {
                    scenario.pitch_tolerance = value.parse().map_err(|_| bad("not a number"))?;
                }
                "other_target_damage" => scenario.other_target_damage = flag()?,
                "kill" => scenario.kill = flag()?,
                "blocked_coverage" => scenario.blocked_coverage = flag()?,
                "direct_hit" => scenario.direct_hit = flag()?,
                "push_ticks" => {
                    scenario.push_ticks = value.parse().map_err(|_| bad("not an integer"))?;
                }
                "leaves_area" => scenario.leaves_area = flag()?,
                other => match scenario.events.set(other, value) {
                    Some(Ok(())) => {}
                    Some(Err(why)) => return Err(bad(why)),
                    None => return Err(bad("unknown key")),
                },
            }
        }
        Ok(scenario)
    }

    /// Runs the check over all shots; every unmet requirement is named in one message.
    ///
    /// # Errors
    ///
    /// Returns the message listing each requirement the shots do not meet.
    pub fn check(&self, shots: &[Vec<Rec>]) -> Outcome {
        let mut missing = Vec::new();
        let longest = shots
            .iter()
            .map(|shot| shot.iter().filter(|rec| rec.key == "tick").count())
            .max()
            .unwrap_or(0);
        if longest < self.min_flight_ticks {
            missing.push(format!(
                "no flight of {} or more ticks (the longest has {longest})",
                self.min_flight_ticks
            ));
        }
        let pitches = distinct_pitches(shots, self.pitch_tolerance);
        if pitches < self.min_pitches {
            missing.push(format!(
                "only {pitches} distinct aim pitches within {} rad, need {}",
                self.pitch_tolerance, self.min_pitches
            ));
        }
        if self.other_target_damage && !shots.iter().any(|shot| hits_other(shot)) {
            missing.push("no damage to a bot other than that shot's shooter".to_owned());
        }
        if self.kill && !shots.iter().any(|shot| kills(shot)) {
            missing.push("no kill: no damage record leaves a bot at its maximum damage".to_owned());
        }
        if self.blocked_coverage && !crate::explosion::blocked_coverage(shots) {
            missing.push(
                "no coverage record whose first container cast hit (no blocked or partial coverage)"
                    .to_owned(),
            );
        }
        if self.direct_hit && !crate::explosion::direct_hit(shots) {
            missing.push(
                "no direct hit: no impact on a bot that is damaged at least twice in the shot"
                    .to_owned(),
            );
        }
        if self.push_ticks > 0 && !crate::explosion::push_window(shots, self.push_ticks) {
            missing.push(format!(
                "no push followed by {} motion samples of the pushed bot",
                self.push_ticks
            ));
        }
        if self.leaves_area && !crate::explosion::leaves_area(shots) {
            missing.push(
                "no shot leaves the MissionArea (no counter clamped after a sample outside it)"
                    .to_owned(),
            );
        }
        if missing.is_empty() {
            Ok(())
        } else {
            Err(missing.join("; "))
        }
    }
}

/// Counts distinct pitches (`asin(aim.z)`) over the shots; two within `tolerance` radians are one.
fn distinct_pitches(shots: &[Vec<Rec>], tolerance: f32) -> usize {
    let mut pitches: Vec<f32> = shots
        .iter()
        .filter_map(|shot| first(shot, "aim"))
        .filter_map(|aim| aim.float(2).ok())
        .filter(|z| z.is_finite())
        .map(|z| z.clamp(-1.0, 1.0).asin())
        .collect();
    pitches.sort_by(f32::total_cmp);
    let mut count = 0;
    let mut representative: Option<f32> = None;
    for pitch in pitches {
        if representative.is_none_or(|last| pitch - last > tolerance) {
            count += 1;
            representative = Some(pitch);
        }
    }
    count
}

/// True when some damage in the shot changed a bot that is not the shot's shooter.
fn hits_other(shot: &[Rec]) -> bool {
    let shooter = first(shot, "shooter").and_then(|rec| rec.word(0).ok());
    all(shot, "damage").iter().any(|rec| {
        rec.word(0).is_ok_and(|target| Some(target) != shooter) && rec.word(1) != rec.word(5)
    })
}

/// True when some damage in the shot leaves its bot at the maximum.
fn kills(shot: &[Rec]) -> bool {
    all(shot, "damage")
        .iter()
        .any(|rec| rec.word(2).is_ok_and(|max| max != 0) && rec.word(2) == rec.word(5))
}

#[cfg(test)]
/// Tests the scenario parser and the check on in-memory shots.
mod tests {
    use std::fmt::Write as _;

    use super::Scenario;
    use crate::trace::{Rec, parse};

    /// A shot with a pitch, ticks and damage.
    fn shot(aim_z: f32, ticks: usize, target: u32, after: f32) -> Vec<Rec> {
        let mut text = format!(
            "shooter 0x00000001 @bin:0x4c8130+esp4\naim 0x00000000 0x00000000 0x{:08x} @bin:0x4c53c9\n",
            aim_z.to_bits()
        );
        for _ in 0..ticks {
            text.push_str("tick 0x1 0x0 @bin:0x1\n");
        }
        let _ = writeln!(
            text,
            "damage 0x{target:08x} 0x00000000 0x42c80000 0x00000000 0x42c80000 0x{:08x} @bin:0x1",
            after.to_bits()
        );
        parse(&text).unwrap_or_default()
    }

    /// The preset needs everything and names what is missing.
    #[test]
    fn golden_2_names_each_gap() {
        let scenario = Scenario::named("golden-2").unwrap();
        let shots = vec![shot(0.3, 20, 1, 50.0), shot(0.3005, 20, 1, 60.0)];
        let why = scenario.check(&shots).unwrap_err();
        for word in ["flight", "pitch", "shooter", "kill"] {
            assert!(why.contains(word), "{why}");
        }
        let good = vec![
            shot(0.3, 45, 2, 50.0),
            shot(0.5, 20, 1, 60.0),
            shot(0.7, 20, 2, 100.0),
        ];
        assert_eq!(scenario.check(&good), Ok(()));
    }

    /// A file sets only the keys it names.
    #[test]
    fn file_format() {
        let scenario = Scenario::parse("# goal\nmin_flight_ticks 10\nkill yes\n").unwrap();
        assert_eq!(scenario.min_flight_ticks, 10);
        assert!(scenario.kill && !scenario.other_target_damage);
        assert!(Scenario::parse("nope 1\n").is_err());
        let t072 = Scenario::parse(
            "push_ticks 30\nblocked_coverage yes\ndirect_hit yes\nleaves_area yes\n",
        )
        .unwrap();
        assert!(
            t072.blocked_coverage && t072.direct_hit && t072.leaves_area && t072.push_ticks == 30
        );
        let why = t072.check(&[]).unwrap_err();
        for word in ["coverage", "direct hit", "30 motion", "MissionArea"] {
            assert!(why.contains(word), "{why}");
        }
        assert!(Scenario::named("other").is_none());
    }
    /// The event keys parse, `check` leaves them to the `events` check, and a bad value names its line.
    #[test]
    fn event_keys() {
        let scenario = Scenario::parse(
            "bots_min 2\nrefill no\nimage_timeouts 0.2 1.0 # seconds\nevent_lifo yes\n",
        )
        .unwrap();
        assert_eq!(scenario.events.bots_min, 2);
        assert_eq!(scenario.events.refill, Some(false));
        assert_eq!(scenario.events.image_timeouts, vec![0.2, 1.0]);
        assert!(scenario.events.event_lifo);
        assert_eq!(scenario.check(&[]), Ok(()));
        let error = Scenario::parse("kill yes\nrefill maybe\n").unwrap_err();
        assert!(error.to_string().contains("line 2"), "{error}");
    }

    /// The T-005 scenario file parses (`#[ignore]`d when `work/` is absent, as the asset tests are).
    #[test]
    #[ignore = "reads work/t-005/scenario.txt (git-ignored)"]
    #[cfg(not(target_arch = "wasm32"))]
    fn t005_scenario_file_parses() {
        let path =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../work/t-005/scenario.txt");
        let text = std::fs::read_to_string(path).unwrap();
        let scenario = Scenario::parse(&text).unwrap();
        assert!(scenario.events.active());
        assert_eq!(scenario.events.shots_before_dry_fire, 5);
        assert_eq!(scenario.events.image_timeouts.len(), 4);
        assert_eq!(scenario.min_flight_ticks, 0);
        assert!(scenario.events.equip_mounts);
        assert!(scenario.events.projectile_order);
        assert_eq!(
            scenario.events.image_state_names.as_deref(),
            Some("base/server/weapons/singlecannon.cs")
        );
    }
}
