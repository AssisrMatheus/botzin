//! T-048 oracle: `TerrainWorld` over the original `world_1.ter` reproduces the impact points of the three
//! shots in `work/traces/t-042-golden-1a/` (golden-1a, `trace-capture verify` PASS; caveats in
//! `docs/research/physics.md`, "Golden traces").
//!
//! Replay: the last recorded `tick` of a shot holds the position and velocity the projectile had when its
//! final tick began. `bin:0x4b5a90` integrates one ballistic step from there (`botzin-ballistics-ref`, which
//! the trace's own consecutive ticks reproduce to `f32` rounding) and casts the segment old -> new with mask
//! `0x801400d` (`bin:0x4b5f45`). The dispatched impact point is the cast's hit point moved by `0.1` along the
//! hit normal (`bin:0x4b5fbf..0x4b5feb`: `hit + normal * double[0x71c838]`, `0x3fb999999999a000`).
//!
//! The test reads original data from `work/` (git-ignored, spec: docs/architecture/reverse-engineering.md#safety), as `packages/terrain/tests`
//! does, and so runs on the host only and is `#[ignore]`d in a clean checkout (the rust-gate negative copy has no
//! `work/`). Run it with `cargo test -p botzin-sim --test terrain_golden -- --ignored --nocapture`.
#![cfg(not(target_arch = "wasm32"))]

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use botzin_ballistics_ref::{ProjectileState, TickEnvironment, ballistic_tick};
use botzin_game_schema::content::ContentPack;
use botzin_sim::terrain_world::TerrainWorld;

/// The MVP content pack, whose `maps.world_1` carries the terrain placement.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");

/// Result of a fallible test step.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// A `0x...` word as an `f32`.
fn float(word: &str) -> Check<f32> {
    Ok(f32::from_bits(u32::from_str_radix(
        word.trim_start_matches("0x"),
        16,
    )?))
}

/// The three floats at `words[at..at + 3]`.
fn vec3(words: &[&str], at: usize) -> Check<[f32; 3]> {
    let word = |i: usize| words.get(i).copied().ok_or("short trace record");

    Ok([
        float(word(at)?)?,
        float(word(at + 1)?)?,
        float(word(at + 2)?)?,
    ])
}

/// One shot's replay inputs and the recorded impact.
struct Shot {
    /// Position and velocity of the last recorded tick.
    last: ProjectileState,
    /// The dispatched impact point.
    impact: [f32; 3],
    /// The dispatched impact normal.
    normal: [f32; 3],
    /// The tick environment recorded for the run.
    environment: TickEnvironment,
    /// Every recorded tick position, in order.
    flight: Vec<[f32; 3]>,
}

/// Parses `shot-<n>.txt` (`tick`, `impact`, `wind` and `field` records).
fn shot(n: u32) -> Check<Shot> {
    let path = root().join(format!("work/traces/t-042-golden-1a/shot-{n}.txt"));
    let text = fs::read_to_string(&path).map_err(|error| format!("{}: {error}", path.display()))?;
    let mut last = None;
    let mut flight = Vec::new();
    let mut impact = None;
    let mut wind = [0.0; 3];
    let mut fields = HashMap::new();

    for line in text.lines() {
        let words: Vec<&str> = line.split_whitespace().collect();
        match words.first().copied() {
            Some("tick") => {
                flight.push(vec3(&words, 3)?);
                last = Some(ProjectileState {
                    position: vec3(&words, 3)?,
                    velocity: vec3(&words, 6)?,
                });
            }
            Some("impact") => impact = Some((vec3(&words, 3)?, vec3(&words, 6)?)),
            Some("wind") => wind = vec3(&words, 1)?,
            Some("field") => {
                let name = words.get(1).ok_or("field without a name")?;
                let value = float(words.get(2).ok_or("field without a value")?)?;
                let _ = fields.insert((*name).to_owned(), value);
            }
            _ => {}
        }
    }
    let (impact, normal) = impact.ok_or("no impact record")?;
    let field = |name: &str| fields.get(name).copied().ok_or(format!("no field {name}"));
    // Field names and offsets: `docs/research/physics.md` "Golden traces" (`+0x68c` drag, `+0x690`, `+0x6ac`,
    // datablock `+0x358` windMod, `+0x364` gravityMod).
    let environment = TickEnvironment {
        gravity_modifier: field("gravityMod")?,
        gravity_scale: field("param6ac")?,
        gravity_reduction: field("param690")?,
        wind_modifier: field("windMod")?,
        wind,
        drag: field("drag")?,
    };

    Ok(Shot {
        last: last.ok_or("no tick record")?,
        impact,
        normal,
        environment,
        flight,
    })
}

/// `world_1`'s terrain, placed from the content pack alone (`maps.world_1.terrain` and `missionArea` of
/// `content.mvp.json`, which `content-import` reads from `world_1.mis:65`, `:66` and `:71`).
fn world_1() -> Check<TerrainWorld> {
    let bytes = fs::read(root().join("work/assets/data/missions/world_1.ter"))?;
    let terrain = botzin_terrain::parse(&bytes)?;
    let content: ContentPack = serde_json::from_str(CONTENT)?;
    let map = content.maps.get("world_1").ok_or("no world_1 in content")?;

    Ok(TerrainWorld::from_content(&terrain, map)?)
}

/// Euclidean distance.
fn distance(a: [f32; 3], b: [f32; 3]) -> f32 {
    a.iter()
        .zip(b)
        .map(|(p, q)| (p - q) * (p - q))
        .sum::<f32>()
        .sqrt()
}

/// `point + normal * 0.1`, the dispatched position (`bin:0x4b5fbf`).
fn offset(point: [f32; 3], normal: [f32; 3]) -> [f32; 3] {
    let moved = |i: usize| {
        point.get(i).copied().unwrap_or_default() + normal.get(i).copied().unwrap_or_default() * 0.1
    };

    [moved(0), moved(1), moved(2)]
}

/// The segment the original casts on a shot's final tick: last recorded position to the integrated next one.
fn final_segment(shot: &Shot) -> ([f32; 3], [f32; 3]) {
    (
        shot.last.position,
        ballistic_tick(shot.last, shot.environment).position,
    )
}

#[test]
#[ignore = "requires locally extracted, non-redistributable game assets and the golden trace under work/"]
/// T-048 oracle: every shot's impact is reproduced within 0.5 world units, and the hit normal matches the
/// dispatched one. The printed per-shot errors go into the task log.
#[expect(
    clippy::print_stderr,
    reason = "the per-shot errors are the oracle's measurement; `cargo test -- --nocapture` shows them"
)]
fn golden_impact_points_replay_within_half_a_unit() {
    let world = world_1().unwrap();

    for n in 1..=3 {
        let shot = shot(n).unwrap();
        let (from, to) = final_segment(&shot);
        let hit = world
            .cast_ray(from, to)
            .unwrap_or_else(|| panic!("shot {n}: no hit"));
        let raw_error = distance(hit.point, shot.impact);
        let offset_error = distance(offset(hit.point, hit.normal), shot.impact);
        let normal_error = distance(hit.normal, shot.normal);

        eprintln!(
            "shot {n}: t={:.4} hit={:?} impact={:?} raw error {raw_error:.5}, with 0.1 normal offset \
             {offset_error:.5}, normal error {normal_error:.6}",
            hit.t, hit.point, shot.impact
        );
        assert!(raw_error <= 0.5, "shot {n}: {raw_error}");
        assert!(
            offset_error <= 0.01,
            "shot {n} with the 0.1 normal offset: {offset_error}"
        );
        assert!(normal_error <= 0.01, "shot {n} normal: {normal_error}");
    }
}

#[test]
#[ignore = "requires locally extracted, non-redistributable game assets and the golden trace under work/"]
/// The impact points lie on the surface the module builds: the ground height under each hit point equals the hit
/// point's `z`. This is the data check of the square split rule, which is not in the binary (`terrain_world`
/// module docs); with the opposite parity the first shot does not hit at all.
fn golden_hits_lie_on_the_ground() {
    let world = world_1().unwrap();

    for n in 1..=3 {
        let (from, to) = final_segment(&shot(n).unwrap());
        let hit = world
            .cast_ray(from, to)
            .unwrap_or_else(|| panic!("shot {n}: no hit"));
        let ground = world.ground_height(hit.point[0], hit.point[1]).unwrap();

        assert!(
            (ground - hit.point[2]).abs() <= 0.01,
            "shot {n}: {ground} vs {}",
            hit.point[2]
        );
    }
}

#[test]
#[ignore = "requires locally extracted, non-redistributable game assets and the golden trace under work/"]
/// No false hits: the segments between consecutive recorded ticks of each shot (which the original's tick cast
/// without a collision) all miss, so the cast reports a hit only on the tick that the original reported one.
fn golden_flight_segments_before_the_impact_miss() {
    let world = world_1().unwrap();

    for n in 1..=3 {
        let shot = shot(n).unwrap();

        assert!(
            shot.flight.len() >= 3,
            "shot {n}: {} ticks",
            shot.flight.len()
        );
        for (index, pair) in shot.flight.windows(2).enumerate() {
            if let [from, to] = pair {
                assert!(
                    world.cast_ray(*from, *to).is_none(),
                    "shot {n}: segment {index} hit"
                );
            }
        }
    }
}
