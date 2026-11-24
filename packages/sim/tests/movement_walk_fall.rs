//! T-049 walk and fall replay: a bot placed on `world_1`, held forward for two seconds, then dropped from 196 and
//! from 320 units, replayed through `tick_with` against the original's samples (`work/traces/t-049-walk`,
//! captured under Proton with `trace-capture capture` and the injected scripts listed in its `run.txt`; the
//! samples are `echo` lines of a `schedule(32)` `TorqueScript` sampler, `T049S` for the walk and the first drop,
//! `T049T` for the second drop). The terrain and statics are local game data.
//!
//! # How the samples map to ticks
//!
//! The sampler's events run in batches, one per rendered frame, and a frame advances the simulation by a whole
//! number of ticks *before* its events run. So every sample of a batch shows the same state: the state after the
//! ticks of its frame, and the ticks since a placement are the last sample index of the batch minus the last
//! sample index of the batch that holds the placement. The batches are read from the samples themselves (a
//! batch ends where the next different state begins), the placement is the first sample of the series (the
//! script places the bot in the same event as its first sample) or, for the first drop, the first sample that
//! jumps in height (the `schedule`d `setTransform` ran in the event phase of its frame).
//!
//! The move the original applied at tick `n` is the one the sampler read at sample `n - 3`: the forward global
//! changed after sample 20 (`T049FWD 1`) and the velocity first rose at tick 24, and it changed before sample 83
//! (`T049FWD 0`) while the last accelerating tick is 85. The same three-tick delay fits both edges; it is the
//! client move pipeline of the offline connection (`HYPOTHESIS`, not decompiled).

#![cfg(not(target_arch = "wasm32"))]

mod tick_support;

use tick_support::tick_with;

use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::{MatchState, Schedules};
use botzin_sim::damage_model::script_number;
use botzin_sim::flight::BallisticFlight;
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;

/// Input data that is deliberately not distributed with the repository.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");
/// A valid match state to put the recorded bot into.
const STATE: &str = include_str!("../../game-schema/fixtures/state.mvp.json");
/// Positional tolerance in world units (the task's oracle allows 0.5; the samples carry six digits).
const POSITION_TOLERANCE: f32 = 0.05;
/// Result of reading a capture or setting up the simulation.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// One sampler line.
#[derive(Clone, Debug)]
struct Sample {
    /// Sample number.
    index: usize,
    /// Position (`%g`, six digits).
    position: Vec3,
    /// Velocity (`%g`).
    velocity: Vec3,
    /// The forward move global the sampler read (0 in the `T049T` series, which has none).
    forward: f32,
    /// `getDamageLevel()`.
    damage: f64,
    /// The raw state text, to find where the state changes.
    key: String,
}

/// The number after `prefix` in `word`.
fn value(word: &str, prefix: &str) -> Check<f64> {
    Ok(word.strip_prefix(prefix).unwrap_or(word).parse()?)
}

/// Three consecutive numbers starting at the word that begins with `prefix`.
fn triple(words: &[&str], prefix: &str) -> Check<Vec3> {
    let at = words
        .iter()
        .position(|word| word.starts_with(prefix))
        .ok_or("missing field")?;
    let get = |offset: usize, prefix: &str| -> Check<f32> {
        let word = words.get(at + offset).ok_or("short field")?;

        #[expect(
            clippy::cast_possible_truncation,
            reason = "the game printed these as f32 values"
        )]
        let narrowed = value(word, prefix)? as f32;

        Ok(narrowed)
    };

    Ok([get(0, prefix)?, get(1, "")?, get(2, "")?])
}

/// The samples of the series `tag` (`T049S` or `T049T`), in order.
fn series(log: &str, tag: &str) -> Check<Vec<Sample>> {
    let mut samples = Vec::new();

    for line in log.lines().filter(|line| line.starts_with(tag)) {
        let words: Vec<&str> = line.split_whitespace().collect();
        let position = triple(&words, "p=")?;
        let velocity = triple(&words, "v=")?;
        let forward = words
            .iter()
            .position(|word| word.starts_with("mv="))
            .map(|at| words.get(at).map_or(Ok(0.0), |word| value(word, "mv=")))
            .transpose()?
            .unwrap_or(0.0);
        let damage = words
            .iter()
            .find(|word| word.starts_with("dmg="))
            .map_or(Ok(0.0), |word| value(word, "dmg="))?;
        let key = words
            .iter()
            .filter(|word| !word.starts_with("t=") && !word.starts_with("mv="))
            .skip(2)
            .copied()
            .collect::<Vec<_>>()
            .join(" ");

        #[expect(
            clippy::cast_possible_truncation,
            reason = "the game printed this as an f32 value"
        )]
        let forward = forward as f32;

        samples.push(Sample {
            index: words.get(1).ok_or("no index")?.parse()?,
            position,
            velocity,
            forward,
            damage,
            key,
        });
    }
    Ok(samples)
}

/// The batches of a series: `(first sample, last sample)` of each run of equal states.
fn batches(samples: &[Sample]) -> Vec<(usize, usize)> {
    let mut out: Vec<(usize, usize)> = Vec::new();
    let mut key: Option<&str> = None;

    for sample in samples {
        match out.last_mut() {
            Some(last) if key == Some(sample.key.as_str()) => last.1 = sample.index,
            _ => {
                out.push((sample.index, sample.index));
                key = Some(sample.key.as_str());
            }
        }
    }
    out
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

/// A match state holding the one bot that is replayed.
struct Replay<'a> {
    /// The content.
    content: &'a ContentPack,
    /// The world.
    world: &'a StaticsWorld,
    /// The state.
    state: MatchState,
    /// Entity id of the replayed bot.
    bot: u32,
    /// Client of the replayed bot.
    client: u8,
}

impl<'a> Replay<'a> {
    /// A state with no schedules and no projectiles.
    fn new(content: &'a ContentPack, world: &'a StaticsWorld) -> Check<Self> {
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

        // The capture's bot: undamaged, alive, unlocked (it is the active turn's bot) and at rest.
        bot.damage = 0.0;
        bot.move_locked = false;
        bot.velocity = [0.0; 3];
        let (id, client) = (bot.id, bot.client_id);

        Ok(Self {
            content,
            world,
            state,
            bot: id,
            client,
        })
    }

    /// `setTransform(x y z 0 0 1 0)`: the position as the script wrote it, heading 0.
    fn place(&mut self, position: Vec3) -> Check<()> {
        let bot = self
            .state
            .bots
            .iter_mut()
            .find(|bot| bot.id == self.bot)
            .ok_or("bot removed")?;

        bot.position = position;
        bot.yaw = 0.0;
        Ok(())
    }

    /// The bot's position, velocity and damage.
    fn read(&self) -> Check<(Vec3, Vec3, f32)> {
        let bot = self
            .state
            .bots
            .iter()
            .find(|bot| bot.id == self.bot)
            .ok_or("bot removed")?;

        Ok((bot.position, bot.velocity, bot.damage))
    }

    /// One tick holding `forward`.
    fn tick(&mut self, forward: f32) -> Check<()> {
        let inputs = TickInputs {
            tick: self.state.tick + 1,
            inputs: vec![ClientInput {
                client_id: self.client,
                axes: [0.0, forward, 0.0],
                yaw: 0.0,
                pitch: 0.0,
                fire: false,
                jump: false,
                first_person: false,
                free_look: false,
                equip_slot: None,
            }],
        };
        let _events = tick_with(
            self.content,
            &mut self.state,
            &inputs,
            self.world,
            &BallisticFlight,
        )?;

        Ok(())
    }
}

/// Distance between two vectors.
fn distance(a: Vec3, b: Vec3) -> f32 {
    botzin_sim::dmath::hypotf(
        botzin_sim::dmath::hypotf(a[0] - b[0], a[1] - b[1]),
        a[2] - b[2],
    )
}

/// `%g` of a coordinate, as the script's `getWord` reads it back.
#[expect(
    clippy::cast_possible_truncation,
    reason = "the engine parses the six-digit string into an f32"
)]
fn script_f32(value: f32) -> f32 {
    script_number(f64::from(value)) as f32
}

/// The numbers after `from=` on the first line that starts with `tag`.
fn from_of(log: &str, tag: &str) -> Check<Vec3> {
    let line = log
        .lines()
        .find(|line| line.starts_with(tag))
        .ok_or("missing drop line")?;
    let words: Vec<&str> = line.split_whitespace().collect();

    triple(&words, "from=")
}

/// What a replayed series produced.
struct Outcome {
    /// Largest position error against a batch, at the tick each batch matched.
    position: f32,
    /// Largest velocity error against a batch.
    velocity: f32,
    /// Largest damage error against a batch.
    damage: f64,
    /// Batches compared.
    compared: usize,
    /// Batches whose state the simulation did not reach within [`WINDOW`] ticks of the expected one.
    unmatched: Vec<String>,
    /// The largest distance, in ticks, between the tick a batch matched and the tick its sample index gives.
    offset: usize,
    /// Batches that matched at exactly the tick their sample index gives.
    exact: usize,
    /// The state of the simulation after each tick since the placement (index 0 is the placement itself).
    trajectory: Vec<MatchState>,
}

/// Ticks either side of the expected tick of a batch in which the recorded state is looked for (see the module
/// notes: the sampler's frames do not give an exact tick count).
const WINDOW: usize = 3;
/// A recorded state is reached when the position is within this distance (the samples carry six digits).
const MATCH_POSITION: f32 = 0.01;
/// ... and the velocity is within this distance.
const MATCH_VELOCITY: f32 = 0.05;

/// Runs the simulation from the bot's current state (the placement) and compares it with the batches of
/// `samples` after the first, which holds the placement. A batch is expected `last - placement_last` ticks after
/// the placement and matched at the first tick within [`WINDOW`] of that, not before the previous match.
/// `forward_at` is the move the sampler read at a sample index; the move of the tick that follows `n` ticks is
/// the one read at sample `placement_last + n - 2` (the three-tick delay of the module notes).
/// Only batches that start before `stop_before` are run.
fn run_series(
    replay: &mut Replay<'_>,
    samples: &[Sample],
    forward_at: &dyn Fn(usize) -> f32,
    stop_before: usize,
) -> Check<Outcome> {
    let all = batches(samples);
    let (_, placement_last) = *all.first().ok_or("no samples")?;
    let mut outcome = Outcome {
        position: 0.0,
        velocity: 0.0,
        damage: 0.0,
        compared: 0,
        unmatched: Vec::new(),
        offset: 0,
        exact: 0,
        trajectory: vec![replay.state.clone()],
    };
    let mut previous = 0_usize;

    for (first, last) in all
        .into_iter()
        .skip(1)
        .filter(|(first, _)| *first < stop_before)
    {
        let expected = last - placement_last;
        let sample = samples
            .iter()
            .find(|sample| sample.index == first)
            .ok_or("batch outside the series")?;

        while outcome.trajectory.len() <= expected + WINDOW {
            let ticks = outcome.trajectory.len();

            replay.tick(
                (placement_last + ticks)
                    .checked_sub(3)
                    .map_or(0.0, forward_at),
            )?;
            outcome.trajectory.push(replay.state.clone());
        }
        let mut found = None;

        for ticks in previous.max(expected.saturating_sub(WINDOW))..=expected + WINDOW {
            let state = outcome
                .trajectory
                .get(ticks)
                .ok_or("trajectory too short")?;
            let bot = state
                .bots
                .iter()
                .find(|bot| bot.id == replay.bot)
                .ok_or("bot removed")?;
            let (dp, dv) = (
                distance(bot.position, sample.position),
                distance(bot.velocity, sample.velocity),
            );

            if dp <= MATCH_POSITION && dv <= MATCH_VELOCITY {
                found = Some((ticks, dp, dv, bot.damage));
                break;
            }
        }
        if let Some((ticks, dp, dv, damage)) = found {
            outcome.position = outcome.position.max(dp);
            outcome.velocity = outcome.velocity.max(dv);
            outcome.damage = outcome
                .damage
                .max((f64::from(damage) - sample.damage).abs());
            outcome.compared += 1;
            outcome.offset = outcome.offset.max(ticks.abs_diff(expected));
            outcome.exact += usize::from(ticks == expected);
            previous = ticks;
        } else {
            outcome.unmatched.push(format!(
                "batch {first}..{last} (tick {expected}): recorded {:?} {:?}",
                sample.position, sample.velocity
            ));
        }
    }
    Ok(outcome)
}

/// Replay the walk, the first drop and the second drop without resetting the simulated state between them.
#[test]
#[ignore = "requires the original local terrain, statics and the T-049 walk and fall capture"]
#[expect(clippy::print_stdout, reason = "the golden replay reports every phase")]
#[expect(
    clippy::too_many_lines,
    reason = "one replay: three phases, each with its own placement and report"
)]
fn walk_and_fall_replay() -> Check<()> {
    let content: ContentPack = serde_json::from_str(CONTENT)?;
    let world = world(&content)?;
    let log = fs::read_to_string(root().join("work/traces/t-049-walk/console-t049.log"))?;
    let walk = series(&log, "T049S")?;
    let fall = series(&log, "T049T")?;
    let mut replay = Replay::new(&content, &world)?;
    let first = walk.first().ok_or("no walk samples")?;
    let forward_at = |index: usize| walk.get(index).map_or(0.0, |sample| sample.forward);

    // Phase 1: placement at sample 0, walk, rest.
    let teleport_at = walk
        .windows(2)
        .find_map(|pair| match pair {
            [before, after] if (after.position[2] - before.position[2]).abs() > 50.0 => {
                Some(after.index)
            }
            _ => None,
        })
        .ok_or("no drop in the walk series")?;
    let drop_batch = batches(&walk)
        .into_iter()
        .find(|(first, _)| *first == teleport_at)
        .ok_or("no batch at the drop")?;

    replay.place(first.position)?;
    let walking = run_series(&mut replay, &walk, &forward_at, teleport_at)?;
    // The scheduled `setTransform` ran in the event phase of its frame, after the frame's ticks: the walk's
    // state at the last sample of that batch, moved to where the script put it.
    let ticks_at_drop = drop_batch.1;
    let before_drop = walking
        .trajectory
        .get(ticks_at_drop)
        .ok_or("walk trajectory ends before the drop")?
        .clone();
    let drop_from = from_of(&log, "T049DROP ")?;

    replay.state = before_drop;
    replay.place([
        drop_from[0],
        drop_from[1],
        walk.get(teleport_at).ok_or("drop sample missing")?.position[2],
    ])?;
    let dropping = run_series(
        &mut replay,
        walk.get(teleport_at..).ok_or("no samples after the drop")?,
        &forward_at,
        usize::MAX,
    )?;

    // Phase 2: the second drop, from 320, placed where the bot lay.
    let (rest, _, _) = replay.read()?;
    let at = from_of(&log, "T049DROP2")?;
    let placement = [
        script_f32(rest[0]),
        script_f32(rest[1]),
        fall.first().ok_or("no fall samples")?.position[2],
    ];

    replay.place(placement)?;
    let landing = run_series(&mut replay, &fall, &|_| 0.0, usize::MAX)?;
    let final_damage = landing
        .trajectory
        .last()
        .and_then(|state| state.bots.iter().find(|bot| bot.id == replay.bot))
        .ok_or("no final state")?
        .damage;
    let recorded = fall.last().ok_or("no fall samples")?.damage;

    for (name, phase) in [
        ("walk", &walking),
        ("first drop", &dropping),
        ("second drop", &landing),
    ] {
        println!(
            "{name}: {} batches matched ({} at the tick the sample index gives), {} unmatched, max position \
             error {:.6}, velocity {:.6}, damage {:.6}, largest tick offset {}",
            phase.compared,
            phase.exact,
            phase.unmatched.len(),
            phase.position,
            phase.velocity,
            phase.damage,
            phase.offset
        );
        for line in &phase.unmatched {
            println!("UNMATCHED {line}");
        }
    }
    println!(
        "second drop placed at {placement:?}, the script read {at:?}; final damage {final_damage} \
         recorded {recorded}"
    );
    let mut failures = Vec::new();

    for (name, phase) in [
        ("walk", &walking),
        ("first drop", &dropping),
        ("second drop", &landing),
    ] {
        if phase.compared <= 15 {
            failures.push(format!("{name}: too few batches compared"));
        }
        if !phase.unmatched.is_empty() {
            failures.push(format!(
                "{name}: {} unmatched batches",
                phase.unmatched.len()
            ));
        }
        if phase.position > POSITION_TOLERANCE {
            failures.push(format!("{name}: position error {}", phase.position));
        }
        if phase.offset > WINDOW {
            failures.push(format!("{name}: tick offset {}", phase.offset));
        }
    }
    if walking.exact * 2 <= walking.compared {
        failures.push("walk: most batches should match at the expected tick".to_owned());
    }
    if (f64::from(final_damage) - recorded).abs() >= 0.01 {
        failures.push(format!("fall damage {final_damage} vs {recorded}"));
    }
    if (f64::from(final_damage).round() - recorded.round()).abs() > 0.0 {
        failures.push("fall damage differs at the nearest hit point".to_owned());
    }
    if failures.is_empty() {
        Ok(())
    } else {
        Err(failures.join("; ").into())
    }
}
