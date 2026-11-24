//! T-082 replay: the player move pipeline of the original against the simulation, with no tick window.
//!
//! The trace is `moves.txt` of `trace-moves capture` (`tooling/trace-capture/src/moves.rs` is the grammar and the
//! `bin:` address of every field), by default `work/traces/t-082-run2/moves.txt` (attempt 2; attempt 1's run has no controlled player), or the directory named by the
//! environment variable `BOTZIN_T082_TRACE`. It must have passed `trace-moves verify --scenario work/t-082/scenario.txt`
//! first: that is what makes the order of its `ptick` records the order the original consumed the moves (check
//! `queue_model`: each `getmoves` is followed by exactly `min(queue, credit)` player ticks, ids in queue order, all at one
//! server tick), and what makes a `place` the position the next tick starts from (check `places`).
//!
//! # What is replayed, and what is compared
//!
//! A server player is ticked once per consumed move (`bin:0x48de56..0x48de88`: `processTick` per move, then
//! `clearMoves`), so the replay needs no clock and no delay: it takes the `ptick` records of the controlled player in
//! file order and runs one simulation tick for each, with that record's move (axes, yaw and pitch deltas, trigger 2 as
//! the jump key) and its `disableMove` byte. A `place` record (`Player::setTransform`, `bin:0x4a5d90`) sets the bot's
//! position and heading 0 and leaves its velocity alone. Before each tick the simulated position and velocity are
//! compared with the recorded entry state of that `ptick` (`bin:0x4b0120`: position `+0xa8/+0xb8/+0xc8`, velocity
//! `+0x850..`) within 0.5 world units, which is the oracle's tolerance; there is no search for the tick at which a
//! sample matches. The first `place` of the controlled player sets its heading. The replay then starts from the recorded
//! entry position and velocity of the player's first tick with a move. Before control begins, the original ticks the
//! player with no move (the `processTick(0)` branch of an object its client does not control, `bin:0x48de9c`), and in
//! T-082's capture it settled from the spawn point by 0.7 units. That lead-in is not the move pipeline this test
//! checks (freeze review round 4).
//!
//! The replay must contain a taken jump: a `jump_gate` record with `canJump` true (`bin:0x4ad171`) for one of the replayed
//! moves, whose tick is run with the jump input set.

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
/// Position tolerance in world units (the T-082 oracle).
const POSITION_TOLERANCE: f32 = 0.5;
/// Velocity tolerance in world units per second (the same bound).
const VELOCITY_TOLERANCE: f32 = 0.5;
/// Result of reading a capture or setting up the simulation.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The directory of the capture: `BOTZIN_T082_TRACE`, else `work/traces/t-082-run2`.
fn trace_dir() -> PathBuf {
    std::env::var_os("BOTZIN_T082_TRACE").map_or_else(
        || root().join("work/traces/t-082-run2"),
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
                let (dp, dv) = (distance(sim_pos, *pos), distance(sim_vel, *vel));

                outcome.compared += 1;
                outcome.position = outcome.position.max(dp);
                outcome.velocity = outcome.velocity.max(dv);
                if (dp > POSITION_TOLERANCE || dv > VELOCITY_TOLERANCE)
                    && outcome.failures.len() < 20
                {
                    outcome.failures.push(format!(
                        "move {} at server tick {stick}: simulated {sim_pos:?} {sim_vel:?}, recorded {pos:?} {vel:?}",
                        mv.id
                    ));
                }
                outcome.jumps += usize::from(mv.jump && taken.contains(&mv.id));
                replay.tick(mv, *locked)?;
            }
            _ => {}
        }
    }
    Ok(outcome)
}

/// The capture is replayed tick for tick: every entry state within 0.5, a jump and a teleport included.
#[test]
#[ignore = "requires the T-082 capture (work/traces/t-082-run2 or BOTZIN_T082_TRACE) and the original local terrain and statics"]
#[expect(
    clippy::print_stdout,
    reason = "the golden replay reports its measurements"
)]
fn move_delay_replay() -> Check<()> {
    let dir = trace_dir();
    let text = fs::read_to_string(dir.join("moves.txt"))
        .map_err(|error| format!("{}: {error}", dir.join("moves.txt").display()))?;
    let records = parse_moves(&text)?;
    let content: ContentPack = serde_json::from_str(CONTENT)?;
    let world = world(&content)?;
    let mut replay = Replay::new(&content, &world)?;
    let outcome = replay_records(&mut replay, &records)?;

    println!(
        "{} ticks compared, max position error {:.4}, velocity {:.4}, {} teleport(s) after the start, {} taken jump tick(s), \
         largest burst {} move(s) at one server tick",
        outcome.compared,
        outcome.position,
        outcome.velocity,
        outcome.teleports,
        outcome.jumps,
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
    if outcome.teleports < 2 {
        failures.push(format!(
            "{} teleport(s) replayed, the scenario has at least two after the start",
            outcome.teleports
        ));
    }
    if outcome.jumps == 0 {
        failures.push("no taken jump was replayed".to_owned());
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
