//! T-072 oracle: the reference functions reproduce the new records of `work/traces/t-072-golden-3/` (blocked and partial
//! coverage, a direct hit plus splash on one bot, the impulse and the pushed bot's 30 ticks). Record layout:
//! `tooling/index.md`, trace-capture (`coverage`, `push`, `motion`) and `docs/research/physics.md` "Explosion and damage".
//!
//! The tests read original data from `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety), so they are `#[ignore]`d in a clean
//! checkout. Run them with `cargo test -p botzin-damage-ref --test golden3 -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

use std::fs;
use std::path::{Path, PathBuf};

use botzin_damage_ref::{
    Armour, Explosion, Vec3, WorldBox, armour_step, explosion_coverage, radius_damage,
    search_order, velocity_after_impulse,
};
use botzin_game_schema::content::ContentPack;
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;

/// The MVP content pack, whose `maps.world_1` carries the terrain placement and the 34 statics.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");
/// `SingleCannonProjectile` values (`script:base/server/weapons/singlecannon.cs:86-89`): direct damage, radius damage, damage
/// radius, radius impulse (`18.0 * 80.0`).
const DIRECT: f64 = 15.0;
/// See [`DIRECT`].
const SPLASH: (f64, f64, f64) = (35.0, 20.0, 1440.0);
/// `Bot01Shape.boundingBox` (`script:base/server/player.cs:757`).
const BOUNDING_BOX: Vec3 = [0.935, 0.656, 1.532];
/// Mass of the player datablock (`script:base/server/player.cs:597`).
const MASS: f32 = 80.0;

/// Result of a fallible test step.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// One trace line: key and value tokens.
struct Rec {
    /// Record key.
    key: String,
    /// Value tokens.
    vals: Vec<String>,
}

impl Rec {
    /// Value `index` as the `f32` with that bit pattern.
    fn float(&self, index: usize) -> Check<f32> {
        Ok(f32::from_bits(self.word(index)?))
    }

    /// Value `index` as a hexadecimal word.
    fn word(&self, index: usize) -> Check<u32> {
        let token = self.vals.get(index).ok_or("short trace record")?;
        Ok(u32::from_str_radix(token.trim_start_matches("0x"), 16)?)
    }

    /// Values `at..at + 3` as a vector.
    fn vec3(&self, at: usize) -> Check<Vec3> {
        Ok([self.float(at)?, self.float(at + 1)?, self.float(at + 2)?])
    }
}

/// The records of `shot-<n>.txt` in the trace directory (`T072_TRACE` overrides the default for local re-checks).
fn shot(n: u32) -> Check<Vec<Rec>> {
    let dir = std::env::var("T072_TRACE").unwrap_or_else(|_| "work/traces/t-072-golden-3".into());
    let path = root().join(dir).join(format!("shot-{n}.txt"));
    let text = fs::read_to_string(&path).map_err(|error| format!("{}: {error}", path.display()))?;

    Ok(text
        .lines()
        .filter_map(|line| {
            let (body, _) = line.rsplit_once(" @")?;
            let mut tokens = body.split_whitespace();
            Some(Rec {
                key: tokens.next()?.to_owned(),
                vals: tokens.map(str::to_owned).collect(),
            })
        })
        .collect())
}

/// Every recorded shot, in order.
fn shots() -> Check<Vec<Vec<Rec>>> {
    let mut all = Vec::new();
    for n in 1.. {
        match shot(n) {
            Ok(records) => all.push(records),
            Err(_) if n > 1 => break,
            Err(error) => return Err(error),
        }
    }

    Ok(all)
}

/// The records of `key` in one shot.
fn of<'a>(shot: &'a [Rec], key: &str) -> Vec<&'a Rec> {
    shot.iter().filter(|rec| rec.key == key).collect()
}

/// `world_1` placed from the content pack: the terrain, and the terrain with the 34 statics.
fn worlds() -> Check<(TerrainWorld, StaticsWorld)> {
    let content: ContentPack = serde_json::from_str(CONTENT)?;
    let map = content.maps.get("world_1").ok_or("no world_1 in content")?;
    let bytes = fs::read(root().join("work/assets/data/missions/world_1.ter"))?;
    let terrain = botzin_terrain::parse(&bytes)?;
    let placed = TerrainWorld::from_content(&terrain, map)?;
    let mut keys: Vec<&str> = map.statics.iter().map(|s| s.shape.as_str()).collect();
    keys.sort_unstable();
    keys.dedup();
    let files = keys
        .iter()
        .map(|key| {
            Ok((
                *key,
                fs::read(root().join("work/assets/data/shapes").join(key))?,
            ))
        })
        .collect::<Check<Vec<_>>>()?;
    let library = ShapeLibrary::parse(files.iter().map(|(key, bytes)| (*key, bytes.as_slice())))?;
    let statics = StaticsWorld::from_content(placed.clone(), map, &library)?;

    Ok((placed, statics))
}

/// An `f64` as the `f32` the engine parses.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the engine parses the six-digit string into an f32"
)]
const fn narrow(value: f64) -> f32 {
    value as f32
}

/// Runs the simulation's radius damage model for one box.
fn splash(box_: &WorldBox, impact: Vec3) -> Option<botzin_damage_ref::Hit> {
    radius_damage(
        &Explosion {
            position: impact,
            damage: SPLASH.0,
            radius: SPLASH.1,
            impulse: SPLASH.2,
        },
        &[*box_],
        |_| 1.0,
    )
    .into_iter()
    .next()
}

/// One `coverage` record's engine answer: the explosion point (the dispatched impact), the target's centre and the recorded
/// path and result.
struct Covered {
    /// Target object word.
    target: u32,
    /// The box centre of a `Bot01Shape` at the recorded position.
    center: Vec3,
    /// Recorded path name.
    path: String,
    /// Recorded result.
    result: f32,
}

impl Covered {
    /// The `Bot01Shape` box at the recorded position (`center` is that box's centre).
    fn world_box(&self) -> WorldBox {
        WorldBox::player(
            [
                self.center[0],
                self.center[1],
                self.center[2] - BOUNDING_BOX[2] / 2.0,
            ],
            BOUNDING_BOX,
        )
    }
}

/// The `coverage` records of one shot whose target is one of its bots, as [`Covered`].
fn coverages(shot: &[Rec]) -> Check<Vec<Covered>> {
    let bots: Vec<u32> = of(shot, "bot")
        .iter()
        .filter_map(|rec| rec.word(0).ok())
        .collect();
    let mut out = Vec::new();
    for rec in of(shot, "coverage") {
        let target = rec.word(0)?;
        if !bots.contains(&target) {
            continue;
        }
        out.push(Covered {
            target,
            center: WorldBox::player(rec.vec3(1)?, BOUNDING_BOX).center(),
            path: rec.vals.get(4).ok_or("no path")?.clone(),
            result: rec.float(5)?,
        });
    }

    Ok(out)
}

/// The path a cast sequence took, from the number of casts `explosion_coverage` made and its result.
fn path_of(casts: usize, result: f32) -> &'static str {
    match (casts, result.to_bits() == 1.0_f32.to_bits()) {
        (1, _) => "clear",
        (2, _) => "up-blocked",
        (_, false) => "over-blocked",
        (_, true) => "over-clear",
    }
}

#[test]
#[ignore = "requires locally extracted, non-redistributable game assets and the golden traces under work/"]
/// Every coverage record of a bot is reproduced by the reference over the terrain alone: same result and same path. A static
/// between the explosion and the bot never changes it, which is the measurement of the `TSStatic` question (the coverage
/// mask has no `StaticObject`/`StaticTS` bit, `script:base/server/radiusDamage.cs:27`).
#[expect(
    clippy::print_stderr,
    reason = "the per-record comparison is the oracle's measurement; `cargo test -- --nocapture` shows it"
)]
fn coverage_records_follow_the_terrain_cast_and_statics_do_not_block() {
    let (terrain, statics) = worlds().unwrap();
    let mut seen = [0_usize; 4];
    let mut static_between = 0;

    for (index, shot) in shots().unwrap().iter().enumerate() {
        let Some(impact) = of(shot, "impact").first().map(|rec| rec.vec3(2).unwrap()) else {
            continue;
        };
        for covered in coverages(shot).unwrap() {
            let mut casts = 0;
            let result = explosion_coverage(impact, covered.center, |from, to| {
                casts += 1;
                terrain.cast_ray(from, to).is_some()
            });
            let path = path_of(casts, result);
            let blocked_by_static = statics.statics().iter().any(|object| {
                object.cast_ray(impact, covered.center).is_some()
                    && terrain.cast_ray(impact, covered.center).is_none()
            });
            eprintln!(
                "shot {}: target 0x{:08x} recorded {} {}, terrain-only {path} {result}, static on the segment: {blocked_by_static}",
                index + 1,
                covered.target,
                covered.path,
                covered.result,
            );
            assert_eq!(path, covered.path, "shot {}", index + 1);
            assert_eq!(result.to_bits(), covered.result.to_bits());
            if let Some(slot) = ["clear", "up-blocked", "over-blocked", "over-clear"]
                .iter()
                .position(|name| *name == path)
                && let Some(count) = seen.get_mut(slot)
            {
                *count += 1;
            }
            static_between += usize::from(blocked_by_static);
        }
    }
    eprintln!(
        "paths clear/up-blocked/over-blocked/over-clear: {seen:?}, statics between: {static_between}"
    );
    assert!(seen.get(2).copied().unwrap_or(0) > 0, "no blocked case");
    assert!(seen.get(3).copied().unwrap_or(0) > 0, "no partial case");
    assert!(
        static_between > 0,
        "no recorded bot has a static between it and the explosion"
    );
}

#[test]
#[ignore = "requires locally extracted, non-redistributable game assets and the golden traces under work/"]
/// The direct hit applies `directDamage` (15) and then the splash (35 at full falloff inside one unit); every other splash
/// amount is the reference's with `%dist` unrounded, bit for bit, and a bot whose coverage is 0 gets no damage record.
#[expect(
    clippy::print_stderr,
    reason = "the per-hit comparison is the oracle's measurement; `cargo test -- --nocapture` shows it"
)]
fn direct_and_splash_amounts_reproduce() {
    let mut direct_hits = 0;
    let mut compared = 0;

    for (index, shot) in shots().unwrap().iter().enumerate() {
        let (Some(impact), Some(hit)) = (
            of(shot, "impact").first().map(|rec| rec.vec3(2).unwrap()),
            of(shot, "impact").first().map(|rec| rec.word(8).unwrap()),
        ) else {
            continue;
        };
        let covered = coverages(shot).unwrap();
        let mut damages: Vec<(u32, f32)> = of(shot, "damage")
            .iter()
            .map(|rec| (rec.word(0).unwrap(), rec.float(4).unwrap()))
            .collect();
        if covered.iter().any(|c| c.target == hit) && damages.first().is_some_and(|d| d.0 == hit) {
            let amount = armour_step(DIRECT, false, Armour::NEUTRAL).unwrap();
            let (_, recorded) = damages.remove(0);
            eprintln!(
                "shot {}: direct hit 0x{hit:08x}: recorded {recorded}, reference {amount}",
                index + 1
            );
            assert_eq!(recorded.to_bits(), amount.to_bits());
            direct_hits += 1;
        }
        let boxes: Vec<WorldBox> = covered.iter().map(Covered::world_box).collect();
        let order = search_order(impact, narrow(SPLASH.1), &boxes);
        for index_in_boxes in order {
            let (Some(c), Some(b)) = (covered.get(index_in_boxes), boxes.get(index_in_boxes))
            else {
                continue;
            };
            let recorded = damages
                .iter()
                .find(|(bot, _)| *bot == c.target)
                .map(|d| d.1);
            if c.result == 0.0 {
                assert!(
                    recorded.is_none(),
                    "shot {}: blocked bot 0x{:08x} was damaged",
                    index + 1,
                    c.target
                );
                continue;
            }
            let amount = armour_step(
                splash(b, impact).unwrap().damage_argument,
                false,
                Armour::NEUTRAL,
            )
            .unwrap();
            let recorded = recorded.unwrap_or_else(|| {
                panic!(
                    "shot {}: no damage record for 0x{:08x}",
                    index + 1,
                    c.target
                )
            });
            eprintln!(
                "shot {}: splash 0x{:08x} dist {:.5}: recorded {recorded}, reference {amount}",
                index + 1,
                c.target,
                b.radius_dist(impact)
            );
            assert_eq!(recorded.to_bits(), amount.to_bits(), "shot {}", index + 1);
            compared += 1;
        }
    }
    eprintln!("{direct_hits} direct hit(s), {compared} splash amount(s) compared");
    assert!(direct_hits > 0, "no direct hit");
    assert!(compared > 0);
}

#[test]
#[ignore = "requires locally extracted, non-redistributable game assets and the golden traces under work/"]
/// Each recorded `applyImpulse` adds `impulse / mass` to the velocity (the reference formula, within one ulp of the x87 double
/// rounding), the impulse vector is the reference's with the box centre rounded to `%g` first (`getWorldBoxCenter()` is a
/// string), within 1e-3 of its length, and the pushed bot has 30 samples after the push.
#[expect(
    clippy::print_stderr,
    reason = "the per-push comparison is the oracle's measurement; `cargo test -- --nocapture` shows it"
)]
fn pushes_match_the_reference_and_the_bot_moves_for_30_ticks() {
    let mut windows = 0;

    for (index, shot) in shots().unwrap().iter().enumerate() {
        let Some(impact) = of(shot, "impact").first().map(|rec| rec.vec3(2).unwrap()) else {
            continue;
        };
        let covered = coverages(shot).unwrap();
        for push in of(shot, "push") {
            let bot = push.word(0).unwrap();
            let impulse = push.vec3(4).unwrap();
            assert_eq!(push.float(7).unwrap().to_bits(), MASS.to_bits());
            let (before, after) = (push.vec3(8).unwrap(), push.vec3(11).unwrap());
            let predicted = velocity_after_impulse(before, impulse, MASS);
            for axis in 0..3 {
                let (a, p) = (after[axis], predicted[axis]);
                assert!(
                    (a - p).abs() <= 2e-6 * p.abs().max(1.0),
                    "shot {} axis {axis}: {a} {p}",
                    index + 1
                );
            }
            let c = covered
                .iter()
                .find(|c| c.target == bot)
                .expect("pushed bot has a coverage record");
            let reference = splash(&c.world_box(), impact).unwrap().impulse.unwrap();
            let length =
                (reference[0].powi(2) + reference[1].powi(2) + reference[2].powi(2)).sqrt();
            for axis in 0..3 {
                assert!(
                    (impulse[axis] - reference[axis]).abs() <= 1e-3 * length,
                    "shot {} axis {axis}: recorded {} reference {}",
                    index + 1,
                    impulse[axis],
                    reference[axis]
                );
            }
            let motion: Vec<&Rec> = of(shot, "motion")
                .into_iter()
                .filter(|m| m.word(0).unwrap() == bot)
                .collect();
            assert_eq!(
                motion.len(),
                30,
                "shot {}: samples of 0x{bot:08x}",
                index + 1
            );
            let speed = |v: Vec3| (v[0] * v[0] + v[1] * v[1]).sqrt();
            let first = motion.first().unwrap().vec3(5).unwrap();
            let last = motion.last().unwrap().vec3(5).unwrap();
            eprintln!(
                "shot {}: push of 0x{bot:08x}: impulse {impulse:?}, velocity {before:?} -> {after:?}; sample 0 {first:?}, sample 29 {last:?}",
                index + 1
            );
            assert!(
                speed(first) <= speed(after) * 1.01 + 0.01,
                "the first sample is not faster than the velocity after the push"
            );
            windows += 1;
        }
    }
    assert!(windows > 0, "no push recorded");
}
