//! T-049 push replay: start from the first recorded post-impulse player tick and compare every following
//! position and the first stationary tick against the original. The trace and terrain are local game data.
#![cfg(not(target_arch = "wasm32"))]

mod tick_support;

use tick_support::tick_with;

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::TickInputs;
use botzin_game_schema::state::{MatchState, Schedules};
use botzin_sim::flight::BallisticFlight;
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;

/// Input data that is deliberately not distributed with the repository.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");
/// A valid match state to put the recorded bot into.
const STATE: &str = include_str!("../../game-schema/fixtures/state.mvp.json");
/// User-specified positional tolerance in world units.
const POSITION_TOLERANCE: f32 = 0.05;
/// Result of reading a capture or setting up the simulation.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// A motion sample read at the beginning of an original player tick.
#[derive(Clone, Copy)]
struct Sample {
    /// Tick since the impulse.
    tick: u32,
    /// Player position.
    position: Vec3,
    /// Player velocity.
    velocity: Vec3,
}

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// A captured hexadecimal word.
fn word(value: &str) -> Check<u32> {
    Ok(u32::from_str_radix(value.trim_start_matches("0x"), 16)?)
}

/// Three captured single-precision words.
fn vector(words: &[&str]) -> Check<Vec3> {
    let [x, y, z, ..] = words else {
        return Err("short motion vector".into());
    };
    Ok([
        f32::from_bits(word(x)?),
        f32::from_bits(word(y)?),
        f32::from_bits(word(z)?),
    ])
}

/// Read each bot's samples separately, including both bots in shot 1.
fn motions(shot: u32) -> Check<BTreeMap<u32, Vec<Sample>>> {
    let trace =
        fs::read_to_string(root().join(format!("work/traces/t-072-golden-3/shot-{shot}.txt")))?;
    let mut bots: BTreeMap<u32, Vec<Sample>> = BTreeMap::new();
    for line in trace.lines().filter(|line| line.starts_with("motion ")) {
        let words: Vec<_> = line.split_whitespace().collect();
        let [_, bot, tick, rest @ ..] = words.as_slice() else {
            return Err("short motion record".into());
        };
        let velocity_words = rest.get(3..).ok_or("short motion record")?;
        bots.entry(word(bot)?).or_default().push(Sample {
            tick: word(tick)?,
            position: vector(rest)?,
            velocity: vector(velocity_words)?,
        });
    }
    Ok(bots)
}

/// Build the actual terrain and static collision world from the same content as the match.
fn world(content: &ContentPack) -> Check<StaticsWorld> {
    let map = content.maps.get("world_1").ok_or("missing map")?;
    let bytes = fs::read(root().join("work/assets/data/missions/world_1.ter"))?;
    let terrain = TerrainWorld::from_content(&botzin_terrain::parse(&bytes)?, map)?;
    let mut keys: Vec<_> = map.statics.iter().map(|item| item.shape.as_str()).collect();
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
    let shapes = ShapeLibrary::parse(files.iter().map(|(key, bytes)| (*key, bytes.as_slice())))?;
    Ok(StaticsWorld::from_content(terrain, map, &shapes)?)
}

/// Distance between two recorded or simulated positions.
fn distance(a: Vec3, b: Vec3) -> f32 {
    botzin_sim::dmath::hypotf(
        botzin_sim::dmath::hypotf(a[0] - b[0], a[1] - b[1]),
        a[2] - b[2],
    )
}

/// Print one sequence result even when another sequence fails.
#[expect(
    clippy::print_stdout,
    reason = "the golden replay reports every captured sequence"
)]
fn report(
    shot: u32,
    address: u32,
    max_error: f32,
    actual_stop: Option<u32>,
    expected_stop: Option<u32>,
    passed: bool,
) {
    println!(
        "{} shot {shot} bot {address:#x}: max error {max_error:.6}, stop {actual_stop:?} expected {expected_stop:?}",
        if passed { "PASS" } else { "FAIL" }
    );
}

/// Replay all post-impulse samples without replacing the simulated state with later recorded samples.
#[test]
#[ignore = "requires the original local terrain, statics and T-072 golden-3 trace"]
fn golden_3_push_motion() -> Check<()> {
    let content: ContentPack = serde_json::from_str(CONTENT)?;
    let world = world(&content)?;
    let mut failures = Vec::new();
    let mut sequences = 0;
    for shot in [1, 3, 4, 5] {
        for (address, samples) in motions(shot)? {
            let first = samples.first().ok_or("empty motion sequence")?;
            if first.tick != 0 || samples.len() != 30 {
                return Err("incomplete motion sequence".into());
            }
            let mut state: MatchState = serde_json::from_str(STATE)?;
            state.tick = 0;
            state.schedules = Schedules {
                start_turn: None,
                end_turn: None,
                misc: None,
                next_turn: None,
                wind_change: None,
                end_mission: None,
            };
            state.projectiles.clear();
            let bot = state.bots.first_mut().ok_or("fixture has no bot")?;
            bot.position = first.position;
            bot.velocity = first.velocity;
            let bot_id = bot.id;
            let mut actual_prev = first.position;
            let mut expected_prev = first.position;
            let mut actual_stop = None;
            let mut expected_stop = None;
            let mut max_error = 0.0_f32;
            for sample in samples.iter().skip(1) {
                let inputs = TickInputs {
                    tick: state.tick + 1,
                    inputs: Vec::new(),
                };
                let _events = tick_with(&content, &mut state, &inputs, &world, &BallisticFlight)?;
                let actual = state
                    .bots
                    .iter()
                    .find(|bot| bot.id == bot_id)
                    .ok_or("bot removed")?
                    .position;
                max_error = max_error.max(distance(actual, sample.position));
                if actual_stop.is_none()
                    && actual.map(f32::to_bits) == actual_prev.map(f32::to_bits)
                {
                    actual_stop = Some(sample.tick);
                }
                if expected_stop.is_none()
                    && sample.position.map(f32::to_bits) == expected_prev.map(f32::to_bits)
                {
                    expected_stop = Some(sample.tick);
                }
                actual_prev = actual;
                expected_prev = sample.position;
            }
            let passed = max_error <= POSITION_TOLERANCE
                && actual_stop == expected_stop
                && expected_stop.is_some();
            report(shot, address, max_error, actual_stop, expected_stop, passed);
            if !passed {
                failures.push(format!("shot {shot} bot {address:#x}: error {max_error:.6}, stop {actual_stop:?} expected {expected_stop:?}"));
            }
            sequences += 1;
        }
    }
    if sequences != 5 {
        return Err(format!("expected five motion sequences, got {sequences}").into());
    }
    if failures.is_empty() {
        Ok(())
    } else {
        Err(format!("push movement diverges: {}", failures.join("; ")).into())
    }
}
