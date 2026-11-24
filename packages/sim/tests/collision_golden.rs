//! T-081 replay of every player tick in a trace-moves capture, in recorded process order.
//! The trace must first pass `trace-moves verify --scenario work/t-081/scenario.txt`, including provenance.
//! State is initialized once per player after the scenario marker; every later
//! `ptick`, including null moves, is compared within 0.5 units. Placements do not reset velocity.

#![cfg(not(target_arch = "wasm32"))]

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use botzin_game_schema::common::Vec3;
use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::{Life, MatchState, Schedules};
use botzin_sim::player_move::step_player;
use botzin_sim::statics_world::{ShapeLibrary, StaticsWorld};
use botzin_sim::terrain_world::TerrainWorld;
use botzin_sim::tick::Ctx;

/// Input data that is deliberately not distributed with the repository.
const CONTENT: &str = include_str!("../../game-schema/fixtures/content.mvp.json");
/// A valid match state to put the recorded player into.
const STATE: &str = include_str!("../../game-schema/fixtures/state.mvp.json");
/// Position tolerance in world units (the T-081 oracle).
const POSITION_TOLERANCE: f32 = 0.5;
/// Velocity tolerance in world units per second (the same bound).
const VELOCITY_TOLERANCE: f32 = 0.5;
/// Result of reading a capture or setting up the simulation.
type Check<T> = Result<T, Box<dyn std::error::Error>>;

/// The repository root.
fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The directory of the capture: `BOTZIN_T081_TRACE`, else `work/traces/t-081-run2` (the complete capture; `t-081-run` is the interrupted first launch, 1 of 8 actions).
fn trace_dir() -> PathBuf {
    std::env::var_os("BOTZIN_T081_TRACE").map_or_else(
        || root().join("work/traces/t-081-run2"),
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
    /// A declared capture action.
    Action { index: u32 },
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
            "action" => out.push(Record::Action {
                index: tokens.get(3).ok_or("no action index")?.parse()?,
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

/// Euclidean position distance.
fn distance(a: Vec3, b: Vec3) -> f32 {
    botzin_sim::dmath::hypotf(
        botzin_sim::dmath::hypotf(a[0] - b[0], a[1] - b[1]),
        a[2] - b[2],
    )
}

/// Tests whether a static triangle's plane and bounds meet the player's box with a small contact margin.
fn static_face_near(poly: &botzin_sim::world::CollisionPoly, pos: Vec3) -> bool {
    if !poly.is_static {
        return false;
    }
    let low = [pos[0] - 0.518, pos[1] - 0.378, pos[2] - 0.05];
    let high = [pos[0] + 0.518, pos[1] + 0.378, pos[2] + 1.582];
    for axis in 0..3 {
        let values = poly.vertices.iter().filter_map(|p| p.get(axis).copied());
        let min = values.clone().fold(f32::INFINITY, f32::min);
        let max = values.fold(f32::NEG_INFINITY, f32::max);
        if low.get(axis).is_some_and(|x| *x > max) || high.get(axis).is_some_and(|x| *x < min) {
            return false;
        }
    }
    let centre = [pos[0], pos[1], pos[2] + 0.766];
    let distance = poly
        .normal
        .iter()
        .zip(centre)
        .fold(poly.d, |sum, (n, c)| sum + n * c)
        .abs();
    let radius = poly
        .normal
        .iter()
        .zip([0.518, 0.378, 0.816])
        .map(|(n, h)| n.abs() * h)
        .sum::<f32>();
    distance <= radius
}

/// Whether a recorded player tick can witness a stopped forward walk in the requested phase.
fn witness_tick(locked: bool, phase: u32, expected: u32, axes: Vec3, velocity: Vec3) -> bool {
    !locked && phase == expected && axes[1] > 0.5 && velocity[1].abs() < 0.15
}

/// Whether a recorded tick can witness an oblique contact: a purely forward move (+Y at yaw 0, the placed
/// rotation) with a recorded sideways velocity above 0.5 units per second, which only a collision plane gives.
/// Freeze review round 3: the original slides along the tree instead of stopping (`t-081-run2`, phase 4).
fn deflected_tick(locked: bool, phase: u32, expected: u32, axes: Vec3, velocity: Vec3) -> bool {
    !locked && phase == expected && axes[1] > 0.5 && axes[0].abs() < 0.01 && velocity[0].abs() > 0.5
}

/// A bot witness compares the two recorded positions, never the simulated opponent's position.
fn bot_witness(player: Vec3, recorded_other: Option<Vec3>) -> bool {
    recorded_other.is_some_and(|other| distance(player, other) < 1.1)
}

/// Replays both players in the recorder's order, including null-move ticks.
#[test]
#[ignore = "requires the frozen T-081 capture and local original terrain and static meshes"]
#[expect(
    clippy::too_many_lines,
    reason = "the complete two-player trace is one replay"
)]
fn collision_replay() -> Check<()> {
    let dir = trace_dir();
    let path = dir.join("moves.txt");
    let trace =
        fs::read_to_string(&path).map_err(|error| format!("{}: {error}", path.display()))?;
    let records = parse_moves(&trace)?;
    let marker = records
        .iter()
        .position(|record| matches!(record, Record::Action { index: 3 }))
        .ok_or("no start marker")?;
    let controlled = records
        .iter()
        .skip(marker)
        .find_map(|record| match record {
            Record::Tick {
                player,
                mv: Some(_),
                ..
            } => Some(*player),
            _ => None,
        })
        .ok_or("no controlled player")?;
    let other = records
        .iter()
        .skip(marker)
        .find_map(|record| match record {
            Record::Tick { player, .. } if *player != controlled => Some(*player),
            _ => None,
        })
        .ok_or("no second player")?;
    let content: ContentPack = serde_json::from_str(CONTENT)?;
    let world = world(&content)?;
    let mut state: MatchState = serde_json::from_str(STATE)?;
    state.schedules = Schedules {
        start_turn: None,
        end_turn: None,
        misc: None,
        next_turn: None,
        wind_change: None,
        end_mission: None,
    };
    state.projectiles.clear();
    for bot in &mut state.bots {
        bot.life = Life::Parked;
    }
    let mut ids = BTreeMap::new();
    let mut counts = BTreeMap::<u32, usize>::new();
    let mut started = false;
    let mut phase = 0;
    let mut recorded_other = None;
    let (mut static_contact, mut bot_contact) = (false, false);
    let mut compared_after_action_8 = false;
    let mut last_tick = 0;
    for record in records {
        match record {
            Record::Action { index } => {
                if index == 7 && recorded_other.is_none() {
                    return Err("opponent has no recorded tick before phase 7".into());
                }
                phase = index;
                if index == 3 {
                    started = true;
                }
            }
            Record::Place { player, pos } if started => {
                if player == other {
                    recorded_other = None;
                }
                if let Some(index) = ids.get(&player).copied() {
                    let bot: &mut botzin_game_schema::state::BotState =
                        state.bots.get_mut(index).ok_or("player missing")?;
                    bot.position = pos;
                    bot.yaw = 0.0;
                }
            }
            Record::Tick {
                stick,
                player,
                locked,
                pos,
                vel,
                mv,
            } if started => {
                if player != controlled && player != other {
                    return Err(format!("third player {player:#x} ticked after the marker").into());
                }
                if player == other {
                    recorded_other = Some(pos);
                }
                if stick < last_tick {
                    return Err("player ticks are out of order".into());
                }
                last_tick = stick;
                let index = usize::from(player != controlled);
                if let std::collections::btree_map::Entry::Vacant(entry) = ids.entry(player) {
                    let _ = entry.insert(index);
                    let bot = state.bots.get_mut(index).ok_or("fixture needs two bots")?;
                    bot.life = Life::Alive;
                    bot.position = pos;
                    bot.velocity = vel;
                    bot.yaw = 0.0;
                }
                let bot = state.bots.get_mut(index).ok_or("player missing")?;
                let error = distance(bot.position, pos);
                let velocity_error = distance(bot.velocity, vel);
                if error > POSITION_TOLERANCE || velocity_error > VELOCITY_TOLERANCE {
                    return Err(format!("player {player:#x} tick {stick}: {error} units, simulated {:?}, recorded {pos:?}", bot.position).into());
                }
                *counts.entry(player).or_default() += 1;
                compared_after_action_8 |= player == controlled && phase >= 8;
                bot.move_locked = locked;
                let client = bot.client_id;
                let _move_id = mv.as_ref().map(|m| m.id);
                let (axes, angles, jump) =
                    mv.map_or(([0.0; 3], [0.0; 2], false), |m| (m.axes, m.angles, m.jump));
                if player == controlled
                    && (witness_tick(locked, phase, 4, axes, vel)
                        || deflected_tick(locked, phase, 4, axes, vel))
                {
                    use botzin_sim::world::WorldQuery;
                    let low = [pos[0] - 1.0, pos[1] - 1.0, pos[2] - 0.1];
                    let high = [pos[0] + 1.0, pos[1] + 1.0, pos[2] + 1.6];
                    static_contact |= world
                        .collision_polygons(low, high)
                        .is_some_and(|polys| polys.iter().any(|p| static_face_near(p, pos)));
                }
                if player == controlled && witness_tick(locked, phase, 7, axes, vel) {
                    bot_contact |= bot_witness(pos, recorded_other);
                }
                let inputs = TickInputs {
                    tick: state.tick + 1,
                    inputs: vec![ClientInput {
                        client_id: client,
                        axes,
                        yaw: angles[0],
                        pitch: angles[1],
                        fire: false,
                        jump,
                        first_person: false,
                        free_look: false,
                        equip_slot: None,
                    }],
                };
                let sim_id = state.bots.get(index).ok_or("player missing")?.id;
                let mut ctx = Ctx::new(&content, &world, state.tick);
                step_player(
                    &mut state,
                    &mut ctx,
                    &inputs,
                    u32::try_from(stick).unwrap_or(u32::MAX),
                    sim_id,
                )?;
            }
            _ => {}
        }
    }
    if counts.get(&controlled).copied().unwrap_or(0) < 100
        || counts.get(&other).copied().unwrap_or(0) < 100
    {
        return Err(format!("too few replayed player ticks: {counts:?}").into());
    }
    if !static_contact || !bot_contact {
        return Err(format!(
            "missing witnessed contact: static={static_contact}, bot={bot_contact}"
        )
        .into());
    }
    if !compared_after_action_8 {
        return Err("no controlled-player tick was compared after action 8".into());
    }
    Ok(())
}

#[test]
/// Locked, moving and wrong-phase records do not witness contact; proximity needs an opponent record.
fn witnesses_require_unlocked_recorded_contact() {
    let forward = [0.0, 1.0, 0.0];
    let stopped = [0.0; 3];
    assert!(witness_tick(false, 7, 7, forward, stopped));
    assert!(!witness_tick(true, 7, 7, forward, stopped));
    assert!(!witness_tick(false, 4, 7, forward, stopped));
    assert!(!witness_tick(false, 7, 7, forward, [0.0, 1.0, 0.0]));
    assert!(deflected_tick(false, 4, 4, forward, [-2.366, 1.324, 0.452]));
    assert!(!deflected_tick(true, 4, 4, forward, [-2.366, 1.324, 0.452]));
    assert!(!deflected_tick(false, 4, 4, forward, [0.097, 2.505, 0.799]));
    assert!(!deflected_tick(
        false,
        4,
        4,
        [1.0, 1.0, 0.0],
        [-2.366, 1.324, 0.452]
    ));
    assert!(!bot_witness([0.0; 3], None));
    assert!(!bot_witness([0.0; 3], Some([5.0, 0.0, 0.0])));
    assert!(bot_witness([0.0; 3], Some([1.0, 0.0, 0.0])));
}

#[test]
/// The replay recognizes null-move player ticks and the action marker.
fn parses_marker_and_null_move() {
    let text = "action 1 32 3 0x03000000 echo @script:base/server/game.cs:1375\n\
ptick 2 32 0x03000000 0x00000000 0x3f800000 0x40000000 0x40400000 \
0x00000000 0x00000000 0x00000000 0x0 0x0 0x1 0x0 0x3f800000 0x1 null @bin:0x4b0120\n";
    let rows = parse_moves(text).unwrap();
    assert!(matches!(rows.first(), Some(Record::Action { index: 3 })));
    assert!(matches!(
        rows.get(1),
        Some(Record::Tick {
            mv: None,
            pos: [1.0, 2.0, 3.0],
            ..
        })
    ));
}
