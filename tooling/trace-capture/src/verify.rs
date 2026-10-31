//! `trace-capture verify`: the mechanical checks of the T-042 oracle (hardened by T-053), run on a stored run directory.
//!
//! Four checks mirror the numbered conditions of the oracle line in `docs/tasks/blocked/T-042-wine-trace-capture.md`:
//! provenance, shots, one server trajectory per shot, and damage at the damage call. A fifth, `scenario`, runs only with
//! `--scenario` ([`crate::scenario`]). A failure names the shot, the tick and the field that broke the check. A run may
//! still PASS with limits that the format cannot yet remove; each one is printed as a `caveat` line, never hidden.
//! The record syntax is specified in `tooling/trace-capture/tests/fixtures/review/MANIFEST.md`.

use std::fmt::Write as _;

use crate::addr;
use crate::event_checks::{self, Scripts};
use crate::events::EventGoals;
use crate::flight;
use crate::scenario::Scenario;
use crate::trace::{Rec, TraceError};

/// Result of one check: `Ok` or the message naming the first shot, tick and field that failed.
pub type Outcome = Result<(), String>;

/// The check results in oracle order, and the limits the run still has.
#[derive(Debug)]
pub struct Report {
    /// `(name, outcome)` for each check that ran.
    pub checks: Vec<(&'static str, Outcome)>,
    /// Limits of the evidence that `verify` accepts, printed as `caveat` lines.
    pub caveats: Vec<String>,
    /// What the checks measured (T-005 `events` check), printed as `finding` lines.
    pub findings: Vec<String>,
}

impl Report {
    /// True when every check passed.
    #[must_use]
    pub fn passed(&self) -> bool {
        self.checks.iter().all(|(_, outcome)| outcome.is_ok())
    }

    /// Renders one line per check, one `caveat` line per limit, then a final `PASS` or `FAIL` line.
    #[must_use]
    pub fn render(&self) -> String {
        let mut out = String::new();
        for (number, (name, outcome)) in self.checks.iter().enumerate() {
            match outcome {
                Ok(()) => {
                    let _ = writeln!(out, "PASS {} {name}", number + 1);
                }
                Err(why) => {
                    let _ = writeln!(out, "FAIL {} {name}: {why}", number + 1);
                }
            }
        }
        for caveat in &self.caveats {
            let _ = writeln!(out, "caveat {caveat}");
        }
        for finding in &self.findings {
            let _ = writeln!(out, "finding {finding}");
        }
        out.push_str(if self.passed() { "PASS\n" } else { "FAIL\n" });
        out
    }
}

/// Turns a number-parsing error into a check message.
pub(crate) fn bad(error: &TraceError) -> String {
    error.to_string()
}

/// Returns the first record with `key`.
pub(crate) fn first<'a>(records: &'a [Rec], key: &str) -> Option<&'a Rec> {
    records.iter().find(|rec| rec.key == key)
}

/// Returns every record with `key`.
pub(crate) fn all<'a>(records: &'a [Rec], key: &str) -> Vec<&'a Rec> {
    records.iter().filter(|rec| rec.key == key).collect()
}

/// True when `token` is exactly `len` hexadecimal digits.
fn is_hex(token: &str, len: usize) -> bool {
    token.len() == len && token.chars().all(|c| c.is_ascii_hexdigit())
}

/// Splits a citation list into its comma-separated items.
pub(crate) fn cites(rec: &Rec) -> Vec<&str> {
    rec.cite.split(',').collect()
}

/// Runs the four checks on the provenance records and the per-shot records.
#[must_use]
pub fn verify(run: &[Rec], shots: &[Vec<Rec>]) -> Report {
    verify_with(run, shots, None)
}

/// Runs the four checks and, when a scenario is given, the fifth (`scenario`).
#[must_use]
pub fn verify_with(run: &[Rec], shots: &[Vec<Rec>], scenario: Option<&Scenario>) -> Report {
    verify_events(run, shots, None, scenario, &no_scripts)
}

/// The script reader of a run that has none: any read fails.
fn no_scripts(path: &str) -> Result<String, String> {
    Err(format!("no scripts directory given, cannot read {path}"))
}

/// Runs the checks with the run-wide event stream `events.txt` (T-005), when the run has one.
///
/// The `events` check runs when `events` is given (syntax, order, actions linked to `run.txt`, and the goals of the
/// scenario) or when the scenario sets an event goal (then a missing stream fails). `scripts` reads a script of the
/// original by its path under the decompiled scripts, for the `image_state_names` goal.
#[must_use]
pub fn verify_events(
    run: &[Rec],
    shots: &[Vec<Rec>],
    events: Option<&[Rec]>,
    scenario: Option<&Scenario>,
    scripts: &Scripts<'_>,
) -> Report {
    let mut caveats = Vec::new();
    let mut findings = Vec::new();
    let mut checks = vec![
        ("provenance", provenance(run, shots, &mut caveats)),
        ("shots", shot_set(run, shots)),
        ("trajectory", flight::trajectory(shots, &mut caveats)),
        ("damage", damage(shots)),
    ];
    if let Some(scenario) = scenario {
        checks.push(("scenario", scenario.check(shots)));
    }
    let goals = scenario.map(|scenario| &scenario.events);
    match (events, goals) {
        (Some(events), goals) => {
            let default = EventGoals::default();
            let outcome = event_checks::check(
                goals.unwrap_or(&default),
                run,
                events,
                scripts,
                &mut findings,
            );
            checks.push(("events", outcome));
        }
        (None, Some(goals)) if goals.active() => checks.push((
            "events",
            Err("the scenario sets event goals but the run has no events.txt".to_owned()),
        )),
        (None, _) => {}
    }
    Report {
        checks,
        caveats,
        findings,
    }
}

/// Check 1: run provenance and the initial conditions of every shot, each tagged with a `bin:0x` address.
fn provenance(run: &[Rec], shots: &[Vec<Rec>], caveats: &mut Vec<String>) -> Outcome {
    let hash = first(run, "exe_sha256")
        .and_then(|rec| rec.vals.first())
        .filter(|hash| is_hex(hash, 64))
        .ok_or("run.txt: exe_sha256 is missing or not 64 hex digits")?;
    exe_origin(run, hash, caveats)?;
    for key in ["command", "proton", "input_notes", "writes"] {
        if first(run, key).is_none_or(|rec| rec.vals.is_empty()) {
            return Err(format!("run.txt: {key} is missing or empty"));
        }
    }
    let declared = first(run, "writes")
        .and_then(|rec| rec.vals.first())
        .and_then(|count| count.parse::<usize>().ok())
        .ok_or("run.txt: writes count is not a number")?;
    let writes = all(run, "write");
    if writes.len() != declared {
        return Err(format!(
            "run.txt: writes says {declared} but {} write records are listed",
            writes.len()
        ));
    }
    for (index, write) in writes.iter().enumerate() {
        write_record(index + 1, write)?;
    }
    effects(run, &writes)?;
    for caveat in all(run, "caveat") {
        caveats.push(format!("run.txt: {}", caveat.vals.join(" ")));
    }
    for (index, shot) in shots.iter().enumerate() {
        initial_conditions(index + 1, shot, caveats)?;
    }
    Ok(())
}

/// A hash that is not a retail file needs an `exe_origin` record naming the retail file it derives from and how.
fn exe_origin(run: &[Rec], hash: &str, caveats: &mut Vec<String>) -> Outcome {
    let retail = addr::RETAIL_SHA256
        .iter()
        .any(|known| known.eq_ignore_ascii_case(hash));
    let origin = first(run, "exe_origin");
    if retail {
        return Ok(());
    }
    let Some(origin) = origin else {
        return Err(format!(
            "run.txt: exe_sha256 {hash} is not a retail hash and there is no exe_origin record (retail_sha256 derivation...)"
        ));
    };
    let source = origin.vals.first().filter(|source| is_hex(source, 64));
    if source.is_none() || origin.vals.len() < 2 {
        return Err("run.txt: exe_origin needs a 64-hex retail_sha256 and a derivation".into());
    }
    caveats.push(format!(
        "run.txt: executable {hash} is not a retail file; exe_origin says it derives from {}: {}",
        source.map_or("?", String::as_str),
        origin.vals.get(1..).unwrap_or_default().join(" ")
    ));
    Ok(())
}

/// Checks one `write` record: address, bytes, a decimal server tick and a reason.
fn write_record(n: usize, rec: &Rec) -> Outcome {
    if rec.word(0).is_err() {
        return Err(format!(
            "run.txt: write {n} field address: missing or not a 0x word"
        ));
    }
    let bytes = rec.vals.get(1);
    if !bytes.is_some_and(|bytes| {
        !bytes.is_empty() && bytes.len() % 2 == 0 && is_hex(bytes, bytes.len())
    }) {
        return Err(format!(
            "run.txt: write {n} field bytes: missing or not even-length hex"
        ));
    }
    match rec.vals.get(2) {
        None => return Err(format!("run.txt: write {n} field tick: missing")),
        Some(tick) if tick.parse::<u64>().is_err() => {
            return Err(format!(
                "run.txt: write {n} field tick: {tick:?} is not a decimal integer (the server tick the write ran at)"
            ));
        }
        Some(_) => {}
    }
    if rec.vals.get(3).is_none() {
        return Err(format!("run.txt: write {n} field reason: missing"));
    }
    Ok(())
}

/// Checks the `effect` records and that every `Con::evaluate` write has some.
fn effects(run: &[Rec], writes: &[&Rec]) -> Outcome {
    let mut covered = vec![false; writes.len()];
    for (index, effect) in all(run, "effect").iter().enumerate() {
        let number = index + 1;
        let target = effect
            .vals
            .first()
            .and_then(|value| value.parse::<usize>().ok())
            .filter(|target| *target >= 1 && *target <= writes.len())
            .ok_or(format!(
                "run.txt: effect {number} references a write that does not exist (write indexes are 1-based)"
            ))?;
        if effect.word(1).is_err() || effect.vals.len() < 3 || !effect.cite.starts_with("script:") {
            return Err(format!(
                "run.txt: effect {number} needs a player object, a call and a script: citation"
            ));
        }
        if let Some(slot) = covered.get_mut(target - 1) {
            *slot = true;
        }
    }
    for (index, write) in writes.iter().enumerate() {
        let evaluate = write
            .vals
            .get(3)
            .is_some_and(|word| word.starts_with("Con::evaluate"));
        if evaluate && !covered.get(index).copied().unwrap_or(false) {
            return Err(format!(
                "run.txt: write {} (Con::evaluate) has no effect records: the state change of the injected script is not listed",
                index + 1
            ));
        }
    }
    Ok(())
}

/// Checks the initial-condition records of one shot (number `n`, one-based).
fn initial_conditions(n: usize, shot: &[Rec], caveats: &mut Vec<String>) -> Outcome {
    if let Some(rec) = shot.iter().find(|rec| !rec.cite.starts_with("bin:0x")) {
        return Err(format!(
            "shot {n} field {}: citation {:?} is not bin:0x...",
            rec.key, rec.cite
        ));
    }
    let shooters = all(shot, "shooter");
    let [shooter] = shooters.as_slice() else {
        return Err(format!(
            "shot {n} field shooter: expected exactly one, found {}",
            shooters.len()
        ));
    };
    if shooter.word(0).is_err() {
        return Err(format!("shot {n} field shooter: not an object word"));
    }
    let wind = first(shot, "wind").ok_or(format!("shot {n} field wind: missing"))?;
    if wind.vals.len() != 3 {
        return Err(format!("shot {n} field wind: expected 3 words"));
    }
    let fields = all(shot, "field");
    for name in addr::TICK_FIELD_NAMES
        .iter()
        .chain(addr::LAUNCH_FIELD_NAMES.iter())
    {
        if !fields
            .iter()
            .any(|rec| rec.vals.first().map(String::as_str) == Some(*name))
        {
            return Err(format!("shot {n} field {name}: input field missing"));
        }
    }
    let bots = all(shot, "bot");
    if bots.is_empty() {
        return Err(format!(
            "shot {n} field bot: no bot position, team and HP recorded"
        ));
    }
    for bot in bots {
        if bot.vals.len() != 8 {
            return Err(format!(
                "shot {n} field bot: expected obj, position x3, team, damage, max, disabled (8 words), found {}",
                bot.vals.len()
            ));
        }
        disabled_width(n, "bot", bot)?;
    }
    crate::explosion::check(n, shot)?;
    match first(shot, "bots_read").and_then(|rec| rec.vals.first()) {
        Some(basis) if basis == "turn-start" => {}
        Some(basis) => caveats.push(format!(
            "shot {n}: bots read at {basis}, not at the turn start"
        )),
        None => caveats.push(format!(
            "shot {n}: the moment the bots were read is not recorded"
        )),
    }
    Ok(())
}

/// The citation of the `0x308` field (the damage-disabled flag) must carry its width, `:u8` or `:u32`.
pub(crate) fn disabled_width(n: usize, key: &str, rec: &Rec) -> Outcome {
    let item = cites(rec).into_iter().find(|item| item.contains("0x308"));
    match item {
        Some(item) if item.ends_with(":u8") || item.ends_with(":u32") => Ok(()),
        Some(item) => Err(format!(
            "shot {n} field {key} disabled: citation {item:?} has no width suffix (:u8 or :u32)"
        )),
        None => Err(format!(
            "shot {n} field {key} disabled: no citation of the 0x308 field with a width suffix (:u8 or :u32)"
        )),
    }
}

/// Check 2: at least three shots of the required weapon, at least one damaging a bot.
fn shot_set(run: &[Rec], shots: &[Vec<Rec>]) -> Outcome {
    if shots.len() < 3 {
        return Err(format!(
            "{} shots recorded, at least 3 required",
            shots.len()
        ));
    }
    let fallback = first(run, "weapon_fallback")
        .and_then(|rec| rec.vals.first())
        .is_some_and(|reason| reason != "none");
    for (index, shot) in shots.iter().enumerate() {
        let weapon = first(shot, "weapon")
            .and_then(|rec| rec.vals.first())
            .map_or("<none>", String::as_str);
        if weapon != addr::CANNON_PROJECTILE && !fallback {
            return Err(format!(
                "shot {} field weapon: {weapon}, expected {} (or a stated weapon_fallback in run.txt)",
                index + 1,
                addr::CANNON_PROJECTILE
            ));
        }
    }
    if shots.iter().any(|shot| shot_damages(shot)) {
        Ok(())
    } else {
        Err("no shot damages a bot (no damage record with after != before)".into())
    }
}

/// True when the shot has a damage record that changed a bot's damage level.
fn shot_damages(shot: &[Rec]) -> bool {
    all(shot, "damage")
        .iter()
        .any(|rec| matches!((rec.word(1), rec.word(5)), (Ok(before), Ok(after)) if before != after))
}

/// Units a target must move between its last recorded position and a respawn-reset `damage` record (Rule B).
const RESET_MIN_MOVE: f64 = 1.0;

/// What check 4 knows about one bot: its last recorded damage level (an `f32` bit pattern) and position.
struct Known {
    /// The bot object.
    bot: u32,
    /// Last recorded damage level, as bits.
    damage: u32,
    /// Last recorded position.
    at: [f32; 3],
}

/// Check 4: every damage record chains from the bot's last recorded level and follows the engine's clamp, except a
/// respawn reset ([`reset_allowed`]).
fn damage(shots: &[Vec<Rec>]) -> Outcome {
    for (index, shot) in shots.iter().enumerate() {
        let n = index + 1;
        let mut levels: Vec<Known> = Vec::new();
        for bot in all(shot, "bot") {
            let mut at = [0.0_f32; 3];
            for (axis, slot) in at.iter_mut().enumerate() {
                *slot = bot.float(1 + axis).map_err(|e| bad(&e))?;
            }
            levels.push(Known {
                bot: bot.word(0).map_err(|e| bad(&e))?,
                damage: bot.word(5).map_err(|e| bad(&e))?,
                at,
            });
        }
        for rec in all(shot, "damage") {
            damage_record(n, rec, &mut levels)?;
        }
    }
    Ok(())
}

/// Rule B, respawn reset: a `damage` record whose `before` differs from the bot's last recorded level is accepted only
/// when `before` is 0.0, the last level equals the record's `max` (the bot was killed), and the record's position is more
/// than 1 unit from the bot's last recorded position (moved to a spawn point). `Player::reset` (`bin:0x4a2ec0`, script
/// handler `bin:0x4a8920` registered at `bin:0x708a5e`) calls `setDamageLevel` (`bin:0x4c29e0`) with 0.0, and
/// `GameConnection::addPlayer` then moves the object (`base/server/game.cs:660-664` reset, `:701-702` `setTransform`).
fn reset_allowed(before: u32, max: u32, last: &Known, at: [f32; 3]) -> bool {
    let moved = last
        .at
        .iter()
        .zip(at)
        .map(|(old, new)| (f64::from(new) - f64::from(*old)).powi(2))
        .sum::<f64>()
        .sqrt();
    f32::from_bits(before) == 0.0 && last.damage == max && moved > RESET_MIN_MOVE
}

/// Checks one damage record against the running levels and updates them.
fn damage_record(n: usize, rec: &Rec, levels: &mut [Known]) -> Outcome {
    let word = |slot| rec.word(slot).map_err(|e| bad(&e));
    let target = word(0)?;
    let (before, max, disabled) = (f32::from_bits(word(1)?), f32::from_bits(word(2)?), word(3)?);
    let (amount, after) = (f32::from_bits(word(4)?), f32::from_bits(word(5)?));
    let mut at = [0.0_f32; 3];
    for (axis, slot) in at.iter_mut().enumerate() {
        *slot = rec.float(6 + axis).map_err(|e| bad(&e))?;
    }
    disabled_width(n, "damage", rec)?;
    let Some(level) = levels.iter_mut().find(|known| known.bot == target) else {
        return Err(format!(
            "shot {n} damage field target 0x{target:08x}: not among the recorded bots"
        ));
    };
    if level.damage != word(1)? && !reset_allowed(word(1)?, word(2)?, level, at) {
        return Err(format!(
            "shot {n} damage target 0x{target:08x} field before: {before} but the bot's last recorded level is {}; a respawn reset to 0 needs the last level at max {max} and a move of more than {RESET_MIN_MOVE} unit (bin:0x4a2ec0, bin:0x4c29e0)",
            f32::from_bits(level.damage)
        ));
    }
    let expected = engine_damage(before, amount, max, disabled);
    if expected.to_bits() != after.to_bits() {
        let clamp = if max < before + amount {
            ", clamped at max"
        } else {
            ""
        };
        return Err(format!(
            "shot {n} damage target 0x{target:08x} field after: expected {expected}, got {after} (before {before}, amount {amount}, max {max}{clamp})"
        ));
    }
    level.damage = after.to_bits();
    level.at = at;
    Ok(())
}

/// The engine's damage level after `applyDamage(amount)`: `bin:0x4c2ec0` adds a positive amount to `before`,
/// `bin:0x4c29e0` clamps to `[0, max]` and does nothing when the datablock's disabled flag (a byte, `cmp byte [eax+0x308]`
/// at `bin:0x4c29f7`) is set.
#[must_use]
pub fn engine_damage(before: f32, amount: f32, max: f32, disabled: u32) -> f32 {
    if disabled & 0xff != 0 || amount <= 0.0 {
        return before;
    }
    let mut level = amount + before;
    if max < level {
        level = max;
    }
    if level <= 0.0 {
        level = 0.0;
    }
    level
}

#[cfg(test)]
/// Tests the clamp; the fixture-driven tests are in `tests/review_fixtures.rs`.
mod tests {
    use super::engine_damage;

    /// The clamp matches `bin:0x4c29e0`.
    #[test]
    fn clamp() {
        assert!((engine_damage(90.0, 35.0, 100.0, 0) - 100.0).abs() < f32::EPSILON);
        assert!((engine_damage(10.0, 5.0, 100.0, 1) - 10.0).abs() < f32::EPSILON);
        assert!((engine_damage(10.0, 5.0, 100.0, 0x0100_0000) - 15.0).abs() < f32::EPSILON);
    }
}
