//! Check 3 of `verify`: one server trajectory per shot, from a creation-path launch to the collision dispatch.
//!
//! Beyond the T-042 conditions this checks what the T-053 review found missing: every projectile object ticked in the
//! shot window is listed and classified (`object`, `ticked`), exactly one is the server instance, every sampled float
//! is finite, every tick cites the flags read, a flight has at least two ticks, and the launch velocity agrees with
//! the fire-path reads (aim, power) and the datablock values it does not share with them.
//!
//! A flight of one tick is allowed only as a first-tick impact (`one_tick_impact`).

use crate::addr;
use crate::trace::{MissionArea, Rec};
use crate::verify::{Outcome, all, bad, cites, first};

/// Seconds of one server tick (32 ms, `TickSec`), the factor of the cast `bin:0x4b5a90` makes to `pos + vel * TickSec`.
const TICK_SECONDS: f32 = 0.032;
/// Slack on the reach of one tick: the cast end uses the velocity after gravity, wind and drag, which differs a little
/// from the sampled one.
const REACH_SLACK: f32 = 1.05;
/// Relative tolerance of the launch-velocity cross-check, against the length of the expected vector.
const LAUNCH_TOLERANCE: f32 = 1e-3;

/// Check 3 over every shot.
pub(crate) fn trajectory(shots: &[Vec<Rec>], caveats: &mut Vec<String>) -> Outcome {
    for (index, shot) in shots.iter().enumerate() {
        shot_trajectory(index + 1, shot, caveats)?;
    }
    Ok(())
}

/// True when `rec` carries a citation item that starts with `needle` (case-insensitive).
fn cites_item(rec: &Rec, needle: &str) -> bool {
    cites(rec).iter().any(|item| {
        item.to_ascii_lowercase()
            .starts_with(&needle.to_ascii_lowercase())
    })
}

/// True when `rec` carries a citation item equal to `needle` (case-insensitive).
fn cites_exact(rec: &Rec, needle: &str) -> bool {
    cites(rec)
        .iter()
        .any(|item| item.eq_ignore_ascii_case(needle))
}

/// The counter rule of one shot: the lifetime and the `MissionArea` that decide where the tick clamps its counter.
struct Clamp {
    /// `field lifetimeTicks` of the shot (`L`).
    lifetime: u32,
    /// The area both `mission_area` reads agree on.
    area: MissionArea,
}

impl Clamp {
    /// `L - 32` modulo 2^32, the value the clamp stores (`bin:0x4b5bde`).
    fn target(&self) -> u32 {
        self.lifetime.wrapping_sub(addr::CLAMP_TICKS)
    }

    /// The counter the next record must carry after the tick sample `(counter, position)`.
    fn next(&self, counter: u32, position: [f32; 3]) -> u32 {
        let next = counter.wrapping_add(1);
        let target = self.target();
        if self.area.outside(position) && next < target {
            target
        } else {
            next
        }
    }
}

/// Position words of a tick sample.
fn position(rec: &Rec) -> Result<[f32; 3], String> {
    let mut out = [0.0_f32; 3];
    for (axis, slot) in out.iter_mut().enumerate() {
        *slot = rec.float(2 + axis).map_err(|e| bad(&e))?;
    }
    Ok(out)
}

/// Checks the two `mission_area` reads of a shot (read 1 before `launch`, read 2 before `impact`, equal, cited) and
/// builds the counter rule from them and `field lifetimeTicks`.
fn clamp_rule(n: usize, shot: &[Rec]) -> Result<Clamp, String> {
    let reads: Vec<(usize, &Rec)> = shot
        .iter()
        .enumerate()
        .filter(|(_, rec)| rec.key == "mission_area")
        .collect();
    let [(first_at, one), (second_at, two)] = reads.as_slice() else {
        return Err(format!(
            "shot {n} field mission_area: expected two reads (before launch, before impact), found {}",
            reads.len()
        ));
    };
    for (label, rec) in [("read 1", one), ("read 2", two)] {
        for (needle, what) in [
            (
                addr::MISSION_AREA_CITE_OBJECT,
                "the stop that read the object",
            ),
            (
                addr::MISSION_AREA_CITE_FIELDS,
                "the +0x68 bottom word included",
            ),
        ] {
            if !cites_exact(rec, needle) {
                return Err(format!(
                    "shot {n} field mission_area: {label} citation lacks {needle} ({what})"
                ));
            }
        }
    }
    let at = |key: &str| shot.iter().position(|rec| rec.key == key);
    if at("launch").is_some_and(|launch| *first_at > launch) {
        return Err(format!(
            "shot {n} field mission_area: read 1 comes after launch, it must be read before it"
        ));
    }
    if at("impact").is_some_and(|impact| *second_at > impact) {
        return Err(format!(
            "shot {n} field mission_area: read 2 comes after impact, it must be read before it"
        ));
    }
    if one.vals != two.vals {
        return Err(format!(
            "shot {n} field mission_area: the two reads disagree ({} against {})",
            one.vals.join(" "),
            two.vals.join(" ")
        ));
    }
    let area =
        MissionArea::from_rec(one).map_err(|e| format!("shot {n} field mission_area: {e}"))?;
    let lifetime = all(shot, "field")
        .into_iter()
        .find(|rec| rec.vals.first().map(String::as_str) == Some("lifetimeTicks"))
        .ok_or(format!("shot {n} field lifetimeTicks: missing"))?
        .word(1)
        .map_err(|e| bad(&e))?;
    Ok(Clamp { lifetime, area })
}

/// Fails when any of the float words `rec.vals[from..to]` is NaN or infinite.
fn finite(label: &str, rec: &Rec, from: usize, to: usize) -> Outcome {
    for slot in from..to {
        let value = rec.float(slot).map_err(|e| bad(&e))?;
        if !value.is_finite() {
            return Err(format!("{label} value {slot} is not finite ({value})"));
        }
    }
    Ok(())
}

/// Checks one shot's objects, tick samples, launch and impact.
fn shot_trajectory(n: usize, shot: &[Rec], caveats: &mut Vec<String>) -> Outcome {
    let ticks: Vec<(usize, &Rec)> = shot
        .iter()
        .enumerate()
        .filter(|(_, rec)| rec.key == "tick")
        .collect();
    let (Some((_, head)), Some((last_at, last))) = (ticks.first(), ticks.last()) else {
        return Err(format!("shot {n} field tick: no tick samples"));
    };
    let object = head.word(0).map_err(|e| bad(&e))?;
    objects(n, shot, object, ticks.len(), caveats)?;
    let clamp = clamp_rule(n, shot)?;
    let mut expected = head.word(1).map_err(|e| bad(&e))?;
    for (_, tick) in &ticks {
        let counter = tick.word(1).map_err(|e| bad(&e))?;
        if tick.word(0).map_err(|e| bad(&e))? != object {
            return Err(format!(
                "shot {n} tick {counter} field object: second projectile object in one shot"
            ));
        }
        if counter != expected {
            return Err(format!(
                "shot {n} tick {counter} field counter: expected {expected}, tick skipped or repeated"
            ));
        }
        if counter >= clamp.lifetime {
            return Err(format!(
                "shot {n} tick {counter} field counter: at or past lifetime {} (the server deletes the object at bin:0x4b5bfc before this tick)",
                clamp.lifetime
            ));
        }
        if tick.vals.len() != 9 {
            return Err(format!(
                "shot {n} tick {counter}: expected object, counter, position x3, velocity x3, flags"
            ));
        }
        if tick.word(8).map_err(|e| bad(&e))? >> 1 & 1 != 0 {
            return Err(format!(
                "shot {n} tick {counter} field flags: IsGhost bit set, not the server instance"
            ));
        }
        for (needle, name) in [
            ("bin:0x4b5a90+0x764", "position"),
            ("bin:0x4b5a90+0x40", "flags"),
        ] {
            if !cites_item(tick, needle) {
                return Err(format!(
                    "shot {n} tick {counter} field {name}: citation list lacks {needle} (the {name} read)"
                ));
            }
        }
        finite(&format!("shot {n} tick {counter}"), tick, 2, 8)
            .map_err(|why| format!("{why}: finite check failed"))?;
        expected = clamp.next(counter, position(tick)?);
    }
    launch_and_impact(n, shot, (head, (*last_at, last)), (object, &clamp), caveats)
}

/// How an object was classified.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Class {
    /// The server instance.
    Server,
    /// A client ghost.
    Ghost,
}

/// Checks the `ticked` and `object` records of one shot against the tick records.
fn objects(
    n: usize,
    shot: &[Rec],
    server: u32,
    ticks: usize,
    caveats: &mut Vec<String>,
) -> Outcome {
    let ticked = all(shot, "ticked");
    let records = all(shot, "object");
    if ticked.is_empty() {
        return Err(format!(
            "shot {n} object: no ticked records; every projectile object ticked in the shot window must be listed"
        ));
    }
    let mut servers = Vec::new();
    for entry in &ticked {
        let address = entry.word(0).map_err(|e| bad(&e))?;
        let count = entry.word(2).map_err(|e| bad(&e))?;
        let counter = entry.vals.get(1).map_or("<missing>", String::as_str);
        if counter != "-" && entry.word(1).is_err() {
            return Err(format!(
                "shot {n} object 0x{address:08x}: ticked first counter {counter:?} is not a word or -"
            ));
        }
        if !cites_item(entry, "bin:0x4b5a90") || entry.vals.len() != 3 {
            return Err(format!(
                "shot {n} object 0x{address:08x}: ticked needs address, first counter, count and a bin:0x4b5a90 citation"
            ));
        }
        let matching: Vec<&&Rec> = records
            .iter()
            .filter(|rec| rec.word(0).is_ok_and(|word| word == address))
            .collect();
        let [record] = matching.as_slice() else {
            return Err(format!(
                "shot {n} object 0x{address:08x}: ticked in the shot window but {} object records list it, expected exactly one",
                matching.len()
            ));
        };
        let class = classify(n, address, record, counter, caveats)?;
        if class == Class::Server {
            servers.push((address, count));
        }
    }
    if let Some(stray) = records
        .iter()
        .filter_map(|rec| rec.word(0).ok())
        .find(|address| !ticked.iter().any(|entry| entry.word(0) == Ok(*address)))
    {
        return Err(format!(
            "shot {n} object 0x{stray:08x}: classified but not listed as ticked in the window"
        ));
    }
    match servers.as_slice() {
        [(address, count)] if *address == server => {
            if *count as usize == ticks {
                Ok(())
            } else {
                Err(format!(
                    "shot {n} object 0x{address:08x}: server object ticked {count} times but {ticks} tick records exist"
                ))
            }
        }
        [(address, _)] => Err(format!(
            "shot {n} object 0x{address:08x}: the server object is not the object of the tick records (0x{server:08x})"
        )),
        other => Err(format!(
            "shot {n} object: {} objects classified server, expected exactly one",
            other.len()
        )),
    }
}

/// Reads one `object` record and checks its evidence; returns its class.
fn classify(
    n: usize,
    address: u32,
    rec: &Rec,
    counter: &str,
    caveats: &mut Vec<String>,
) -> Result<Class, String> {
    let class = match rec.vals.get(1).map(String::as_str) {
        Some("server") => Class::Server,
        Some("ghost") => Class::Ghost,
        other => {
            return Err(format!(
                "shot {n} object 0x{address:08x}: class {other:?} is neither server nor ghost"
            ));
        }
    };
    let value = rec.vals.get(3).map_or("<missing>", String::as_str);
    match rec.vals.get(2).map(String::as_str) {
        Some("flags") => {
            let flags = rec.word(3).map_err(|e| bad(&e))?;
            let ghost = flags >> 1 & 1 != 0;
            if !cites_item(rec, "bin:0x4b5a90+0x40") {
                return Err(format!(
                    "shot {n} object 0x{address:08x}: flags basis lacks the bin:0x4b5a90+0x40 citation"
                ));
            }
            if ghost != (class == Class::Ghost) {
                return Err(format!(
                    "shot {n} object 0x{address:08x}: class {class:?} contradicts its flags 0x{flags:08x} (IsGhost bit {})",
                    u8::from(ghost)
                ));
            }
            if counter == "-" {
                caveats.push(format!(
                    "shot {n} object 0x{address:08x}: first counter was not read"
                ));
            }
        }
        Some("stackframe") => {
            if class != Class::Ghost || rec.word(3).is_err() || !cites_item(rec, "bin:0x40b55f") {
                return Err(format!(
                    "shot {n} object 0x{address:08x}: stackframe basis is for a ghost, with the ESP word and a bin:0x40b55f citation (value {value})"
                ));
            }
            caveats.push(format!(
                "shot {n} object 0x{address:08x}: ghost by stack-frame match (ESP {value}), its own flags were not read (HYPOTHESIS)"
            ));
            if counter == "-" {
                caveats.push(format!(
                    "shot {n} object 0x{address:08x}: first counter was not read"
                ));
            }
        }
        _ => {
            return Err(format!(
                "shot {n} object 0x{address:08x}: no class evidence (basis none), cannot tell server from ghost"
            ));
        }
    }
    Ok(class)
}

/// Checks the launch record, the impact record and their order relative to the ticks.
fn launch_and_impact(
    n: usize,
    shot: &[Rec],
    (head, last): (&Rec, (usize, &Rec)),
    (object, clamp): (u32, &Clamp),
    caveats: &mut Vec<String>,
) -> Outcome {
    let launches = all(shot, "launch");
    let [launch] = launches.as_slice() else {
        return Err(format!(
            "shot {n} field launch: expected exactly one, found {}",
            launches.len()
        ));
    };
    if launch.vals != head.vals {
        return Err(format!(
            "shot {n} field launch: differs from the first tick sample"
        ));
    }
    if launch.cite.starts_with("bin:0x4b5a90") {
        return Err(format!(
            "shot {n} field launch: citation {:?} is the projectile tick, not a creation-path instruction",
            launch.cite
        ));
    }
    finite(&format!("shot {n} launch"), launch, 2, 8)?;
    for key in ["aim", "power"] {
        if first(shot, key).is_none() {
            return Err(format!("shot {n} field {key}: missing from the fire path"));
        }
    }
    launch_velocity(n, shot, launch, caveats)?;
    let impacts: Vec<(usize, &Rec)> = shot
        .iter()
        .enumerate()
        .filter(|(_, rec)| rec.key == "impact")
        .collect();
    let [(impact_at, impact)] = impacts.as_slice() else {
        return Err(format!(
            "shot {n} field impact: expected exactly one dispatch, found {}",
            impacts.len()
        ));
    };
    if !impact
        .cite
        .starts_with(&format!("bin:0x{:x}", addr::COLLISION_DISPATCH))
    {
        return Err(format!(
            "shot {n} field impact: not read at the dispatch bin:0x{:x}",
            addr::COLLISION_DISPATCH
        ));
    }
    if impact.vals.len() != 11 {
        return Err(format!(
            "shot {n} field impact: expected object, counter, point x3, normal x3, hit, hit_id, hit_vtable"
        ));
    }
    finite(&format!("shot {n} impact"), impact, 2, 8)?;
    let counter = impact.word(1).map_err(|e| bad(&e))?;
    let last_counter = last.1.word(1).map_err(|e| bad(&e))?;
    if impact.word(0).map_err(|e| bad(&e))? != object || impact.word(8).map_err(|e| bad(&e))? == 0 {
        return Err(format!(
            "shot {n} impact field object or hit: dispatch is not for the tracked projectile or has no hit object"
        ));
    }
    let expected = clamp.next(last_counter, position(last.1)?);
    if *impact_at < last.0 || counter != expected {
        return Err(format!(
            "shot {n} tick {last_counter} field impact: expected counter {expected}, got {counter}: sample after the dispatch or a gap before it"
        ));
    }
    if std::ptr::eq(head, last.1) {
        one_tick_impact(n, shot, head, impact)?;
    }
    Ok(())
}

/// Rule A, first-tick impact: a flight of one `tick` record is accepted only when the impact is in reach of that tick,
/// and the datablock is armed below the impact counter.
///
/// The projectile tick `bin:0x4b5a90` increments the counter (`+0x79c`) at entry, casts from the entry position to
/// `pos + vel * TickSec` (`0x5fbff0`) and, on a hit with `armingTicks` (datablock `+0x36c`, the `field armingTicks`
/// record) below the counter, calls the collision and explode handlers in the same tick, the dispatch `bin:0x4b2390`
/// that `impact` reads. So the object never reaches a second tick. The counter itself is checked by the caller
/// (`Clamp::next` on the only tick); this checks the other two conditions, with the impact point within
/// `1.05 * |v| * 0.032` of the tick position.
fn one_tick_impact(n: usize, shot: &[Rec], tick: &Rec, impact: &Rec) -> Outcome {
    let (counter, ticked) = (
        impact.word(1).map_err(|e| bad(&e))?,
        tick.word(1).map_err(|e| bad(&e))?,
    );
    let arming = all(shot, "field")
        .into_iter()
        .find(|rec| rec.vals.first().map(String::as_str) == Some("armingTicks"))
        .and_then(|rec| rec.word(1).ok())
        .ok_or(format!(
            "shot {n} tick {ticked}: flight of 1 tick needs field armingTicks (bin:0x4b5a90+0x36c) to show the impact was armed"
        ))?;
    if arming >= counter {
        return Err(format!(
            "shot {n} tick {ticked} field armingTicks: flight of 1 tick, armingTicks {arming} is not below the impact counter {counter} (bin:0x4b5a90 explodes only when +0x36c < counter)"
        ));
    }
    let (at, point) = (position(tick)?, position(impact)?);
    let mut speed_squared = 0.0_f64;
    let mut gap_squared = 0.0_f64;
    for axis in 0..3 {
        let velocity = f64::from(tick.float(5 + axis).map_err(|e| bad(&e))?);
        speed_squared += velocity * velocity;
        let delta = f64::from(point.get(axis).copied().unwrap_or(0.0))
            - f64::from(at.get(axis).copied().unwrap_or(0.0));
        gap_squared += delta * delta;
    }
    let reach = f64::from(REACH_SLACK) * speed_squared.sqrt() * f64::from(TICK_SECONDS);
    let gap = gap_squared.sqrt();
    if gap > reach {
        return Err(format!(
            "shot {n} tick {ticked} field impact: flight of 1 tick, the impact is {gap:.3} units from the tick position, beyond the reach of one tick ({reach:.3} = {REACH_SLACK} x |v| x {TICK_SECONDS}, bin:0x4b5a90 cast 0x5fbff0)"
        ));
    }
    Ok(())
}

/// Reads float word `slot` of `rec`, or the message for a shot.
fn float_at(n: usize, rec: &Rec, slot: usize, what: &str) -> Result<f32, String> {
    rec.float(slot)
        .map_err(|e| format!("shot {n} field {what}: {}", bad(&e)))
}

/// Checks launch velocity against `aim x muzzleVelocity x power + shooter velocity x velInheritFactor`.
fn launch_velocity(n: usize, shot: &[Rec], launch: &Rec, caveats: &mut Vec<String>) -> Outcome {
    let aim = first(shot, "aim").ok_or(format!("shot {n} field aim: missing"))?;
    let power = first(shot, "power").ok_or(format!("shot {n} field power: missing"))?;
    let power = float_at(n, power, 0, "power")?;
    if !(0.0..=1.0).contains(&power) {
        return Err(format!("shot {n} field power: {power} outside [0, 1]"));
    }
    let field = |name: &str| -> Result<f32, String> {
        let rec = all(shot, "field")
            .into_iter()
            .find(|rec| rec.vals.first().map(String::as_str) == Some(name))
            .ok_or(format!("shot {n} field {name}: missing"))?;
        let value = rec.float(1).map_err(|e| bad(&e))?;
        Ok(value)
    };
    let (muzzle, inherit) = (field("muzzleVelocity")?, field("velInheritFactor")?);
    let carried = first(shot, "shooter_velocity");
    if inherit != 0.0 && carried.is_none() {
        caveats.push(format!(
            "shot {n}: velInheritFactor is {inherit} and no shooter_velocity was read; the launch check assumes a shooter at rest (HYPOTHESIS)"
        ));
    }
    let mut expected = [0.0_f32; 3];
    for (axis, slot) in expected.iter_mut().enumerate() {
        let carried = match carried {
            Some(rec) => float_at(n, rec, axis, "shooter_velocity")?,
            None => 0.0,
        };
        *slot = float_at(n, aim, axis, "aim")? * muzzle * power + carried * inherit;
    }
    let length = expected.iter().map(|v| v * v).sum::<f32>().sqrt();
    let tolerance = LAUNCH_TOLERANCE * length + 1e-6;
    for (axis, name) in ["x", "y", "z"].iter().enumerate() {
        let got = float_at(n, launch, 5 + axis, "launch")?;
        let want = expected.get(axis).copied().unwrap_or(0.0);
        if (got - want).abs() > tolerance {
            return Err(format!(
                "shot {n} field launch: velocity {name} is {got} but aim x muzzleVelocity x power gives {want} (tolerance {tolerance})"
            ));
        }
    }
    Ok(())
}
