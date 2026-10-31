//! Replay original memory traces from the recorded launch, without resetting to sampled positions.
#![cfg(not(target_arch = "wasm32"))]

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use botzin_ballistics_ref::{
    FlightTick, MissionBounds, ProjectileState, TickEnvironment, flight_tick, launch_velocity,
};
use botzin_game_schema::content::ContentPack;
use botzin_sim::terrain_world::TerrainWorld;

/// Original mission content; assets themselves remain under work/.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");
/// Parsing errors for the local traces and terrain.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// Repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}
/// Decode one trace f32 word.
fn float(s: &str) -> Check<f32> {
    Ok(f32::from_bits(u32::from_str_radix(
        s.trim_start_matches("0x"),
        16,
    )?))
}
/// Decode one trace integer word.
fn word(s: &str) -> Check<u32> {
    Ok(u32::from_str_radix(s.trim_start_matches("0x"), 16)?)
}
/// Decode three f32 words.
fn vec3(words: &[&str], i: usize) -> Check<[f32; 3]> {
    Ok([
        float(words.get(i).ok_or("missing x")?)?,
        float(words.get(i + 1).ok_or("missing y")?)?,
        float(words.get(i + 2).ok_or("missing z")?)?,
    ])
}
/// Position and counter sampled immediately before a tick.
struct Sample {
    /// Original state.
    state: ProjectileState,
    /// Tick-entry counter.
    counter: u32,
}
/// The captured launch, environment and impact.
struct Shot {
    /// Samples in original order.
    ticks: Vec<Sample>,
    /// Recorded dispatch point.
    impact: [f32; 3],
    /// Recorded dispatch normal.
    normal: [f32; 3],
    /// Captured force parameters.
    environment: TickEnvironment,
    /// Lifetime and arming thresholds.
    lifetime: u32,
    /// Arming tick threshold.
    arming: u32,
    /// Optional captured `MissionArea`.
    area: Option<MissionBounds>,
    /// Muzzle direction.
    aim: [f32; 3],
    /// Released power.
    power: f32,
    /// Muzzle speed.
    muzzle: f32,
    /// Inherited source velocity factor.
    inheritance: f32,
}
/// Read the documented trace-capture line records.
fn shot(path: &Path) -> Check<Shot> {
    let mut fields = HashMap::new();
    let mut ticks = Vec::new();
    let mut impact = None;
    let mut wind = [0.0; 3];
    let mut aim = None;
    let mut power = None;
    let mut area = None;
    let text = fs::read_to_string(path)?;
    for line in text.lines() {
        let words: Vec<_> = line.split_whitespace().collect();
        match words.first().copied() {
            Some("tick") => ticks.push(Sample {
                counter: word(words.get(2).ok_or("missing counter")?)?,
                state: ProjectileState {
                    position: vec3(&words, 3)?,
                    velocity: vec3(&words, 6)?,
                },
            }),
            Some("impact") => impact = Some((vec3(&words, 3)?, vec3(&words, 6)?)),
            Some("wind") => wind = vec3(&words, 1)?,
            Some("aim") => aim = Some(vec3(&words, 1)?),
            Some("power") => power = Some(float(words.get(1).ok_or("missing power")?)?),
            Some("field") => {
                let _ = fields.insert(
                    *words.get(1).ok_or("missing field")?,
                    *words.get(2).ok_or("missing field value")?,
                );
            }
            Some("mission_area") if words.get(1) != Some(&"0x00000000") => {
                let signed = |i: usize| -> Check<i32> {
                    Ok(i32::from_ne_bytes(
                        word(words.get(i).ok_or("missing area")?)?.to_ne_bytes(),
                    ))
                };
                area = Some(MissionBounds {
                    rect: [signed(2)?, signed(3)?, signed(4)?, signed(5)?],
                    bottom: float(words.get(6).ok_or("missing bottom")?)?,
                });
            }
            _ => {}
        }
    }
    let field = |name| -> Check<&str> { Ok(*fields.get(name).ok_or("missing field")?) };
    let (impact, normal) = impact.ok_or("missing impact")?;
    Ok(Shot {
        ticks,
        impact,
        normal,
        environment: TickEnvironment {
            gravity_modifier: float(field("gravityMod")?)?,
            gravity_scale: float(field("param6ac")?)?,
            gravity_reduction: float(field("param690")?)?,
            wind_modifier: float(field("windMod")?)?,
            wind,
            drag: float(field("drag")?)?,
        },
        lifetime: word(field("lifetimeTicks")?)?,
        arming: word(field("armingTicks")?)?,
        area,
        aim: aim.ok_or("missing aim")?,
        power: power.ok_or("missing power")?,
        muzzle: float(field("muzzleVelocity")?)?,
        inheritance: float(field("velInheritFactor")?)?,
    })
}
/// Load the map's original terrain and its content-defined placement.
fn world() -> Check<TerrainWorld> {
    let terrain = botzin_terrain::parse(&fs::read(
        root().join("work/assets/data/missions/world_1.ter"),
    )?)?;
    let content: ContentPack = serde_json::from_str(CONTENT)?;
    Ok(TerrainWorld::from_content(
        &terrain,
        content.maps.get("world_1").ok_or("missing map")?,
    )?)
}
/// Euclidean position error.
fn distance(a: [f32; 3], b: [f32; 3]) -> f32 {
    a.iter()
        .zip(b)
        .map(|(x, y)| (x - y) * (x - y))
        .sum::<f32>()
        .sqrt()
}

/// The largest per-component difference.
fn point_max(a: [f32; 3], b: [f32; 3]) -> f32 {
    a.iter()
        .zip(b)
        .map(|(p, q)| (p - q).abs())
        .fold(0.0, f32::max)
}

/// Run all eight shots from their actual first samples; no intermediate trace values are fed back.
#[test]
#[ignore = "requires local original terrain and recorded traces under work/"]
#[expect(clippy::print_stderr, reason = "test reports the oracle measurements")]
fn replay_original_shots() {
    let world = world().unwrap();
    for (run, count) in [("t-042-golden-1a", 3), ("t-054-golden-2", 5)] {
        for number in 1..=count {
            let shot = shot(&root().join(format!("work/traces/{run}/shot-{number}.txt"))).unwrap();
            let first = shot.ticks.first().unwrap();
            // Shooter velocity was not recorded; compare the script formula under the explicit rest hypothesis.
            let expected = launch_velocity(
                shot.aim,
                shot.power,
                [0.0; 3],
                shot.muzzle,
                shot.inheritance,
            );
            assert!(
                distance(expected, first.state.velocity) < 0.01,
                "{run} shot {number}: launch mismatch"
            );
            let mut state = first.state;
            let mut counter = first.counter;
            let mut max_error: f32 = 0.0;
            let mut impact = None;
            for (index, sample) in shot.ticks.iter().enumerate() {
                let error = distance(state.position, sample.state.position);
                max_error = max_error.max(error);
                assert!(
                    error < 0.05,
                    "{run} shot {number} counter {counter}: position error {error}"
                );
                assert_eq!(counter, sample.counter, "{run} shot {number}: counter");
                match flight_tick(
                    &world,
                    state,
                    shot.environment,
                    counter,
                    shot.lifetime,
                    shot.arming,
                    shot.area,
                ) {
                    FlightTick::Flying {
                        state: next,
                        counter: next_counter,
                    } => {
                        state = next;
                        counter = next_counter;
                    }
                    FlightTick::Impact { point, normal, .. } => {
                        assert_eq!(
                            index + 1,
                            shot.ticks.len(),
                            "{run} shot {number}: premature impact"
                        );
                        impact = Some((point, normal));
                        break;
                    }
                    result => panic!("{run} shot {number}: unexpected {result:?}"),
                }
            }
            let (point, normal) = impact.unwrap();
            let impact_error = distance(point, shot.impact);
            let normal_error = point_max(normal, shot.normal);
            eprintln!(
                "{run} shot {number}: impact {impact_error:.6}, normal {normal_error:.7}, max position {max_error:.6}, {} ticks",
                shot.ticks.len()
            );
            // T-071: the dispatched position is `hit + 0.1 * normal` (`bin:0x4b5fbf`), within 0.001 units.
            assert!(
                impact_error <= 0.001,
                "{run} shot {number}: impact error {impact_error}"
            );
            assert!(
                normal_error <= 1e-4,
                "{run} shot {number}: normal error {normal_error}"
            );
        }
    }
}
