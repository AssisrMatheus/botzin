//! T-174: the walk, the standing jump and the running jump of the original, replayed tick for tick against the
//! simulation with tight bounds (position within 0.05 world units, every velocity component within 1% of the recorded
//! speed with a floor of 1 u/s, the same landing tick).
//!
//! The trace is `moves.txt` of `trace-moves capture` (`tooling/trace-capture/src/moves.rs` is the grammar and the
//! `bin:` address of every field), by default `work/traces/t-174-run2` (T-174's capture), or the directory named by the
//! environment variable `BOTZIN_T174_TRACE`. Its scripts are `work/t-174/actions2` (a `setTransform`, `jump(1)` twice
//! as press and release, `$mvForwardAction`), driven through the T-082 harness: `work/t-174/run.sh`. The replay is that of
//! `move_delay_golden.rs` (T-082): one simulation tick per `ptick` record of the controlled player with that record's
//! move; the first tick's recorded entry position and velocity are the start state; before every tick the simulated
//! entry state is compared with the recorded one. The capture holds, in this order, a standing jump held down (it
//! repeats after the jump delay), a walk, and a running jump held down; the phases are told apart by the recorded
//! horizontal speed at each launch and every one must be present.

#![cfg(not(target_arch = "wasm32"))]

mod tick_support;

use tick_support::tick_with;

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::{MatchState, Schedules};
use botzin_sim::flight::BallisticFlight;
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;

/// Input data that is deliberately not distributed with the repository.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");
/// A valid match state to put the recorded player into.
const STATE: &str = include_str!("../../game-schema/fixtures/state.mvp.json");
/// Position tolerance in world units (the T-174 oracle, item 3).
const POSITION_TOLERANCE: f32 = 0.05;
/// Velocity tolerance: a fraction of the recorded speed (the T-174 oracle, item 3: 1%).
const VELOCITY_FRACTION: f32 = 0.01;
/// Speed below which the velocity bound is the fraction of this floor, so a bot at rest is held to 0.01 u/s.
const VELOCITY_FLOOR: f32 = 1.0;
/// Result of reading a capture or setting up the simulation.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The directory of the capture: `BOTZIN_T174_TRACE`, else `work/traces/t-174-run2`.
fn trace_dir() -> PathBuf {
    std::env::var_os("BOTZIN_T174_TRACE").map_or_else(
        || root().join("work/traces/t-174-run2"),
        |value| {
            let path = PathBuf::from(value);
            if path.is_relative() {
                root().join(path)
            } else {
                path
            }
        },
    )
}

/// The move of a `ptick` record.
#[derive(Clone, Copy, Debug, PartialEq)]
struct MoveRec {
    /// The move id.
    id: u32,
    /// `x y z` axes.
    axes: [f32; 3],
    /// Yaw and pitch deltas (roll is not used by a player).
    angles: [f32; 2],
    /// Trigger 2, the jump key (`bin:0x4ad153` reads `+0x3d`).
    jump: bool,
}

/// One record of the capture that the replay uses.
#[derive(Clone, Debug, PartialEq)]
enum Record {
    /// `Player::setTransform`.
    Place {
        /// The player object word.
        player: u32,
        /// The placed position.
        pos: Vec3,
    },
    /// `Player::processTick`.
    Tick {
        /// The server tick the record was read at.
        stick: u64,
        /// The player object word.
        player: u32,
        /// `disableMove`.
        locked: bool,
        /// Entry position.
        pos: Vec3,
        /// Entry velocity.
        vel: Vec3,
        /// The move, `None` for no move.
        mv: Option<MoveRec>,
    },
    /// `canJump` inside `updateMove`.
    Gate {
        /// The player object word.
        player: u32,
        /// The move id.
        id: u32,
        /// `canJump`'s result.
        can: bool,
    },
}

/// A `0x%08x` token as an `f32`.
fn float_word(token: &str) -> Check<f32> {
    let digits = token.strip_prefix("0x").ok_or("not a 0x word")?;
    Ok(f32::from_bits(u32::from_str_radix(digits, 16)?))
}

/// A `0x%08x` token.
fn word(token: &str) -> Check<u32> {
    let digits = token.strip_prefix("0x").ok_or("not a 0x word")?;
    Ok(u32::from_str_radix(digits, 16)?)
}

/// Three consecutive `f32` words from `at`.
fn vec3(tokens: &[&str], at: usize) -> Check<Vec3> {
    let get = |offset: usize| -> Check<f32> {
        float_word(tokens.get(at + offset).ok_or("short record")?)
    };
    Ok([get(0)?, get(1)?, get(2)?])
}

/// The move that starts at `at`: `null`, or the id and the 15 tokens of `trace_capture::events::Move`.
fn move_rec(tokens: &[&str], at: usize) -> Check<Option<MoveRec>> {
    let first = tokens.get(at).ok_or("no move field")?;
    if *first == "null" {
        return Ok(None);
    }
    let get = |offset: usize| -> Check<f32> {
        float_word(tokens.get(at + 1 + offset).ok_or("short move")?)
    };
    let trigger2 = tokens.get(at + 1 + 11).ok_or("short move")?;
    Ok(Some(MoveRec {
        id: first.parse()?,
        axes: [get(0)?, get(1)?, get(2)?],
        angles: [get(3)?, get(4)?],
        jump: *trigger2 == "1",
    }))
}

/// Reads `place`, `ptick` and `jump_gate` records of a `moves.txt`; the other kinds are not used by the replay.
fn parse_moves(text: &str) -> Check<Vec<Record>> {
    let mut out = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let body = line.rsplit_once(" @").map_or(line, |(body, _)| body);
        let tokens: Vec<&str> = body.split_whitespace().collect();
        let key = *tokens.first().ok_or("empty record")?;
        let stick: u64 = tokens.get(2).ok_or("no tick")?.parse()?;
        match key {
            "place" => out.push(Record::Place {
                player: word(tokens.get(3).ok_or("no player")?)?,
                pos: vec3(&tokens, 4)?,
            }),
            "ptick" => out.push(Record::Tick {
                stick,
                player: word(tokens.get(3).ok_or("no player")?)?,
                locked: word(tokens.get(4).ok_or("no disable word")?)? & 0xff != 0,
                pos: vec3(&tokens, 5)?,
                vel: vec3(&tokens, 8)?,
                mv: move_rec(&tokens, 17)?,
            }),
            "jump_gate" => out.push(Record::Gate {
                player: word(tokens.get(3).ok_or("no player")?)?,
                id: tokens.get(4).ok_or("no id")?.parse()?,
                can: *tokens.get(5).ok_or("no result")? == "1",
            }),
            _ => {}
        }
    }
    Ok(out)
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
    /// A state with no schedules and no projectiles, the bot undamaged, alive and at rest.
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

    /// The replayed bot, mutably.
    fn bot_mut(&mut self) -> Check<&mut botzin_game_schema::state::BotState> {
        let id = self.bot;

        Ok(self
            .state
            .bots
            .iter_mut()
            .find(|bot| bot.id == id)
            .ok_or("bot removed")?)
    }

    /// `setTransform(x y z 0 0 1 0)`: the position, heading 0, velocity untouched.
    fn place(&mut self, position: Vec3) -> Check<()> {
        let bot = self.bot_mut()?;

        bot.position = position;
        bot.yaw = 0.0;
        Ok(())
    }

    /// The start state: the recorded entry position and velocity of the first tick with a move.
    fn start_at(&mut self, position: Vec3, velocity: Vec3) -> Check<()> {
        let bot = self.bot_mut()?;

        bot.position = position;
        bot.velocity = velocity;
        Ok(())
    }

    /// The bot's position and velocity.
    fn read(&self) -> Check<(Vec3, Vec3)> {
        let bot = self
            .state
            .bots
            .iter()
            .find(|bot| bot.id == self.bot)
            .ok_or("bot removed")?;

        Ok((bot.position, bot.velocity))
    }

    /// One tick with `mv` and the lock byte of its record.
    fn tick(&mut self, mv: &MoveRec, locked: bool) -> Check<()> {
        self.bot_mut()?.move_locked = locked;
        let inputs = TickInputs {
            tick: self.state.tick + 1,
            inputs: vec![ClientInput {
                client_id: self.client,
                axes: mv.axes,
                yaw: mv.angles[0],
                pitch: mv.angles[1],
                fire: false,
                jump: mv.jump,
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

/// Largest velocity component error as a fraction of the recorded speed (floored at [`VELOCITY_FLOOR`]).
fn velocity_error(sim: Vec3, recorded: Vec3) -> f32 {
    let speed = botzin_sim::dmath::hypotf(
        botzin_sim::dmath::hypotf(recorded[0], recorded[1]),
        recorded[2],
    )
    .max(VELOCITY_FLOOR);

    sim.iter()
        .zip(&recorded)
        .map(|(simulated, recorded)| (simulated - recorded).abs() / speed)
        .fold(0.0, f32::max)
}

/// What a replay produced.
#[derive(Debug, Default)]
struct Outcome {
    /// Ticks compared.
    compared: usize,
    /// Largest position error.
    position: f32,
    /// Largest velocity error.
    velocity: f32,
    /// Ticks whose entry state was outside the tolerance, as messages.
    failures: Vec<String>,
    /// Replayed ticks of a move whose `canJump` was true, with the jump input set.
    jumps: usize,
    /// Teleports applied after the first.
    teleports: usize,
    /// Launches taken from standing (recorded horizontal speed under 0.5 u/s at the launch tick).
    standing_jumps: usize,
    /// Launches taken while running (over 3 u/s).
    running_jumps: usize,
    /// Ticks on the ground at a recorded horizontal speed over 3 u/s.
    walk_ticks: usize,
    /// Compared-tick indexes at which the recorded vertical speed stops falling (a landing).
    recorded_landings: Vec<usize>,
    /// The same for the simulated entry state.
    simulated_landings: Vec<usize>,
    /// Ticks run per server tick value, largest burst.
    burst: usize,
}

/// Replays the controlled player of a capture and compares every tick's entry state.
fn replay_records(replay: &mut Replay<'_>, records: &[Record]) -> Check<Outcome> {
    let player = records
        .iter()
        .find_map(|record| match record {
            Record::Tick {
                player,
                mv: Some(_),
                ..
            } => Some(*player),
            _ => None,
        })
        .ok_or("the capture has no tick with a move")?;
    let start = records
        .iter()
        .position(|record| matches!(record, Record::Place { player: p, .. } if *p == player))
        .ok_or("the controlled player was never placed")?;
    let taken: HashSet<u32> = records
        .iter()
        .filter_map(|record| match record {
            Record::Gate {
                player: p,
                id,
                can: true,
            } if *p == player => Some(*id),
            _ => None,
        })
        .collect();
    let mut outcome = Outcome::default();
    let (mut last_stick, mut run_length, mut placed, mut started) = (0_u64, 0_usize, false, false);
    let (mut previous_recorded, mut previous_simulated) = (0.0_f32, 0.0_f32);

    for record in records.iter().skip(start) {
        match record {
            Record::Place { player: p, pos } if *p == player => {
                replay.place(*pos)?;
                outcome.teleports += usize::from(placed);
                placed = true;
            }
            Record::Tick {
                stick,
                player: p,
                locked,
                pos,
                vel,
                mv: Some(mv),
            } if *p == player => {
                if *stick < last_stick {
                    return Err(format!("tick {stick} follows tick {last_stick}").into());
                }
                run_length = if *stick == last_stick {
                    run_length + 1
                } else {
                    1
                };
                last_stick = *stick;
                if !started {
                    replay.start_at(*pos, *vel)?;
                    started = true;
                }
                outcome.burst = outcome.burst.max(run_length);
                let (sim_pos, sim_vel) = replay.read()?;
                let (dp, dv) = (distance(sim_pos, *pos), velocity_error(sim_vel, *vel));

                outcome.compared += 1;
                outcome.position = outcome.position.max(dp);
                outcome.velocity = outcome.velocity.max(dv);
                if (dp > POSITION_TOLERANCE || dv > VELOCITY_FRACTION)
                    && outcome.failures.len() < 20
                {
                    outcome.failures.push(format!(
                        "move {} at server tick {stick}: simulated {sim_pos:?} {sim_vel:?}, recorded {pos:?} {vel:?}",
                        mv.id
                    ));
                }
                let horizontal = botzin_sim::dmath::hypotf(vel[0], vel[1]);

                if previous_recorded < -1.0 && vel[2] > -1.0 {
                    outcome.recorded_landings.push(outcome.compared);
                }
                if previous_simulated < -1.0 && sim_vel[2] > -1.0 {
                    outcome.simulated_landings.push(outcome.compared);
                }
                (previous_recorded, previous_simulated) = (vel[2], sim_vel[2]);
                if mv.jump && taken.contains(&mv.id) {
                    outcome.jumps += 1;
                    outcome.standing_jumps += usize::from(horizontal < 0.5);
                    outcome.running_jumps += usize::from(horizontal > 3.0);
                } else if horizontal > 3.0 && vel[2].abs() < 1.0 {
                    outcome.walk_ticks += 1;
                }
                replay.tick(mv, *locked)?;
            }
            _ => {}
        }
    }
    Ok(outcome)
}

/// The capture is replayed tick for tick: every entry state within 0.05 and 1%, the walk, standing jumps and running jumps included, with the same landing ticks.
#[test]
#[ignore = "requires the T-174 capture (work/traces/t-174-run2 or BOTZIN_T174_TRACE) and the original local terrain and statics"]
#[expect(
    clippy::print_stdout,
    reason = "the golden replay reports its measurements"
)]
fn jump_speed_replay() -> Check<()> {
    let dir = trace_dir();
    let text = fs::read_to_string(dir.join("moves.txt"))
        .map_err(|error| format!("{}: {error}", dir.join("moves.txt").display()))?;
    let records = parse_moves(&text)?;
    let content: ContentPack = serde_json::from_str(CONTENT)?;
    let world = world(&content)?;
    let mut replay = Replay::new(&content, &world)?;
    let outcome = replay_records(&mut replay, &records)?;

    println!(
        "{} ticks compared, max position error {:.4}, velocity error {:.4} of the speed, {} taken jump tick(s) ({} standing, {} running), \
         {} walking tick(s), landings at ticks {:?}, simulated {:?}, largest burst {} move(s) at one server tick",
        outcome.compared,
        outcome.position,
        outcome.velocity,
        outcome.jumps,
        outcome.standing_jumps,
        outcome.running_jumps,
        outcome.walk_ticks,
        outcome.recorded_landings,
        outcome.simulated_landings,
        outcome.burst
    );
    for line in &outcome.failures {
        println!("MISMATCH {line}");
    }
    let mut failures = Vec::new();

    if outcome.compared < 200 {
        failures.push(format!("only {} ticks compared", outcome.compared));
    }
    if !outcome.failures.is_empty() {
        failures.push(format!(
            "{} tick(s) outside the tolerance (first listed above)",
            outcome.failures.len()
        ));
    }
    if outcome.standing_jumps == 0 || outcome.running_jumps == 0 || outcome.walk_ticks < 20 {
        failures.push(format!(
            "the capture lacks a phase: {} standing jump(s), {} running jump(s), {} walking tick(s)",
            outcome.standing_jumps, outcome.running_jumps, outcome.walk_ticks
        ));
    }
    if outcome.recorded_landings != outcome.simulated_landings
        || outcome.recorded_landings.is_empty()
    {
        failures.push("the landing ticks differ".to_owned());
    }
    if failures.is_empty() {
        Ok(())
    } else {
        Err(failures.join("; ").into())
    }
}

/// A short capture parses into the records the replay uses; the other kinds are skipped.
#[test]
fn parses_a_capture() {
    let zero = "0x00000000";
    let one = "0x3f800000";
    let ptick = format!(
        "ptick 7 128 0x03000000 0x00000000 {one} {one} {one} {zero} {zero} {zero} 0x0 0x0 0x1 0x0 {one} 0x1 9 \
         {zero} {one} {zero} {zero} {zero} {zero} 0 0 0 0 0 1 0 0 0 @bin:0x4b0120"
    );
    let text = format!(
        "# a comment\nframe 1 0 128 0 128 @bin:0x48df70\n{ptick}\nplace 8 128 0x03000000 {one} {zero} {one} @bin:0x4a5d90\n\
         jump_gate 9 128 0x03000000 9 1 1 0x0 @bin:0x4ad171\nptick 10 160 0x03000000 0x00000001 {zero} {zero} {zero} {zero} {zero} {zero} \
         0x0 0x0 0x1 0x0 {one} 0x1 null @bin:0x4b0120\n"
    );
    let records = parse_moves(&text).unwrap();

    assert_eq!(records.len(), 4);
    assert!(matches!(
        records.first(),
        Some(Record::Tick {
            stick: 128,
            locked: false,
            mv: Some(MoveRec {
                id: 9,
                jump: true,
                ..
            }),
            ..
        })
    ));
    assert_eq!(
        records.get(1),
        Some(&Record::Place {
            player: 0x0300_0000,
            pos: [1.0, 0.0, 1.0]
        })
    );
    assert_eq!(
        records.get(2),
        Some(&Record::Gate {
            player: 0x0300_0000,
            id: 9,
            can: true
        })
    );
    assert!(matches!(
        records.get(3),
        Some(Record::Tick {
            locked: true,
            mv: None,
            ..
        })
    ));
    assert!(parse_moves("ptick 1 2 @bin:0x1\n").is_err());
}
