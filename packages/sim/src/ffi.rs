//! C-ABI exports of the simulation, read by the TypeScript shell (`apps/game/src/scenes/match/sim/sim-wasm.ts`).
//!
//! The shell hands the module three byte buffers (made with [`botzin_sim_alloc`]): the content pack as JSON, the
//! terrain as a `.ter` file and the match setup as JSON. [`botzin_sim_create`] returns an opaque session handle
//! that is never null; ask [`botzin_sim_error`] whether it is usable. Then, on the fixed tick, the shell calls
//! [`botzin_sim_step`] with one `MessagePack` `TickInputs` (`botzin-input-codec`; length 0 means neutral inputs),
//! and each frame [`botzin_sim_snapshot`] with the tick fraction `alpha` it measured, and reads the snapshot bytes
//! (`botzin-snapshot`, layout v3) at [`botzin_sim_snapshot_ptr`]. Every export is a plain `extern "C"` function
//! with scalar arguments (ADR 0007). The module holds the whole match: no rule, tick count or random number lives
//! in the caller (INV-STRUCTURE-005), and WebAssembly never renders (INV-PLATFORM-003).
//!
//! A session made with [`botzin_net_create`] is a rollback session (T-066, ADR 0006, ADR 0010): the shell calls
//! [`botzin_net_step`] once per tick it wants to run (with the local player's input), [`botzin_net_receive`] with
//! every message the other peer sent, and [`botzin_net_outgoing`] to get the message to send; the module decides
//! the rest (prediction, rollback, delay, confirmed hashes). The snapshot and tick exports work on both kinds.
//!
//! Projectiles are [`BallisticFlight`] (T-047): a shot launches from the muzzle, flies under gravity, wind and drag
//! over the terrain and statics, explodes on impact and deals radius damage and push.

use core::ffi::c_void;

pub mod recovery;
pub mod replay;

use botzin_game_schema::content::ContentPack;
use botzin_game_schema::input::TickInputs;
use botzin_game_schema::state::{MatchSettings, MatchState};
use botzin_game_schema::validate::validate_content;
use botzin_input_codec::decode_tick_inputs;
use botzin_log::Value;
use botzin_snapshot::{ContentIndex, TailMode, write};
use botzin_terrain::parse;
use serde::Deserialize;

use crate::events::TickEventKind;
use crate::flight::BallisticFlight;
use crate::hash::state_hash;
use crate::net::message::{NetMessage, decode_message, encode_message};
use crate::net::replay::{ReplayHeader, ReplayLimits};
use crate::net::solo::SoloHistory;
use crate::net::{Env, NetError, NetSession, StepOutcome};
use crate::render::{View, event_view, render_snapshot_for_client};
use crate::setup::{ClientSetup, MatchConfig, start_match_named};
use crate::state_copy::StateCopier;
use crate::statics_world::{ShapeLibrary, StaticsWorld};
use crate::terrain_world::TerrainWorld;
use crate::tick::{TickBuffers, tick_with};

/// Error code: the content pack is not JSON of the `ContentPack` shape.
const CONTENT_JSON: u32 = 1;
/// Error code: the content pack parses but fails its own validation.
const CONTENT_INVALID: u32 = 2;
/// Error code: the terrain is not a valid `.ter`, or does not fit the map's placement.
const TERRAIN: u32 = 3;
/// Error code: the setup is not JSON of the `Setup` shape.
const SETUP_JSON: u32 = 4;
/// Error code: the setup breaks a lobby rule (`start_match` refused it).
const SETUP_RULE: u32 = 5;
/// Error code: the inputs do not decode.
const INPUTS: u32 = 6;
/// Error code: a tick failed (wrong tick number, or an inconsistent state).
const TICK: u32 = 7;
/// Error code: the snapshot could not be written.
const SNAPSHOT: u32 = 8;
/// Error code: the session never started, so it cannot step.
const NO_SESSION: u32 = 9;
/// Not an error: the rollback session cannot advance yet (the window is full, or the tick limit was reached).
const STALLED: u32 = 10;
/// Error code: the peer's message did not parse; it was dropped.
const NET_MESSAGE: u32 = 11;
/// Error code: the call is for the other kind of session (a local match or a rollback session).
const WRONG_KIND: u32 = 12;
/// Error code: the setup cannot run a rollback session (two clients, one of them the local id).
const NET_SETUP: u32 = 13;
/// Error code: the shape files are not a map of names to DTS bytes, one does not parse, or a static of the map
/// has no shape or a transform that cannot be placed (T-064).
const STATICS: u32 = 14;
/// Error code: a mutating debug call reached a session whose setup is not a sandbox (`"type": "sandbox"`).
const NOT_SANDBOX: u32 = 15;
// Code 16 (a rollback session refused a sandbox setup) is retired: a sandbox setup now starts a sandbox rollback
// session, whose commands both peers apply on the same tick.
/// Error code: a networked sandbox could not queue the command (too many waiting, or too large to send).
const COMMAND_QUEUE: u32 = 17;
/// Error code: a client's attributes are not a valid allocation (`Attributes::is_valid_allocation`), so the match
/// does not start (INV-NET-008).
// spec: docs/specs/game/player-attributes.md#validation
const ATTRIBUTES: u32 = 18;

/// What a session is for, fixed by the setup document's optional `type` field at startup and never changed after.
/// Absent means [`SessionType::Normal`]. Only a [`SessionType::Sandbox`] match accepts mutating debug calls through
/// [`botzin_sim_debug`]: a local one applies them after its next tick, a rollback one shares them with the peer
/// ([`NetSession::new_sandbox`]).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SessionType {
    /// A match played by the rules: no debug mutation.
    #[default]
    Normal,
    /// A dev match, local or between two peers, whose state the debug commands may change. Never ranked: it records
    /// no replay and the validator refuses its setup.
    Sandbox,
}

/// One client of the setup document.
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct ClientDocument {
    /// Client id.
    id: u8,
    /// Team, 1 or 2.
    team: u8,
    /// The client that started the match.
    is_admin: bool,
    /// Bot definition key. A CPU seat may leave it out: its loadout is rolled.
    #[serde(default)]
    bot_def: String,
    /// Item keys. A CPU seat may leave them out: its loadout is rolled.
    #[serde(default)]
    items: Vec<String>,
    /// A CPU seat's difficulty (`"novice"`, `"advanced"` or `"pro"`, ADR 0061). Absent: a person.
    // spec: docs/specs/game/cpu-players.md#seat
    #[serde(default)]
    cpu: Option<botzin_game_schema::state::CpuDifficulty>,
    /// The player's own attributes (`{"st","dx","iq","ht"}`). Absent: the default allocation.
    #[serde(default)]
    attributes: botzin_game_schema::common::Attributes,
    /// The room's nickname for this client. Absent: the offline `Player` ([`crate::setup::DEFAULT_PLAYER_NAME`]).
    /// Every client names itself or none does.
    #[serde(default)]
    name: Option<String>,
}

/// The match setup document: what the lobby decided (`MatchConfig` plus the clients).
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Setup {
    /// Map key.
    map_id: String,
    /// Match seed.
    seed: [u32; 2],
    /// Lobby options.
    settings: MatchSettings,
    /// The clients, in connection order.
    clients: Vec<ClientDocument>,
    /// A dev scenario (T-164): overrides of the starting state. Absent: the ported start.
    #[serde(default)]
    scenario: Option<crate::scenario::Scenario>,
    /// The session type (`"normal"` or `"sandbox"`), read at startup only. Absent: normal.
    #[serde(default, rename = "type")]
    session_type: SessionType,
}

/// Room for the game events of one snapshot tail; it grows only when more wait (ticks run without a frame).
const PENDING_EVENTS: usize = 64;

/// A running match and everything the exports hand out.
struct Run {
    /// The content pack.
    content: ContentPack,
    /// The static world: the terrain and the mission's statics.
    world: StaticsWorld,
    /// The shapes every client's `fxShapeReplicator`s create ([`crate::replicator::flatten`], T-230): computed once at
    /// the start, empty for a map without a replicator or a session without shape files.
    replicas: Vec<f32>,
    /// The content key positions the snapshot writer needs.
    index: ContentIndex,
    /// The latest state.
    state: MatchState,
    /// The state one tick earlier.
    prev: MatchState,
    /// Where a local match's tick runs: a copy of [`Run::state`] made before each tick, so a failed tick leaves the
    /// state as it was. After a tick the three states rotate (previous, latest, scratch) instead of being copied again.
    next: MatchState,
    /// The spares of the copies into [`Run::next`], [`Run::state`] and [`Run::prev`].
    copier: StateCopier,
    /// Reusable tick scratch and events.
    tick_buffers: TickBuffers,
    /// Events produced since the last snapshot with a tail.
    pending: Vec<botzin_game_schema::snapshot::EventView>,
    /// The storage of the events of the last written tail, emptied (their text went back to the tick's pool) and
    /// waiting to become [`Run::pending`] again.
    pending_spare: Vec<botzin_game_schema::snapshot::EventView>,
    /// The next event id.
    next_event_id: u32,
    /// The tick of the last snapshot whose tail was written.
    tail_tick: Option<u32>,
    /// A rollback changed the latest state after its tail was written, so the tail must be written again.
    tail_stale: bool,
    /// The last snapshot bytes.
    snapshot: Vec<u8>,
    /// The last frame bytes ([`crate::frame`], T-165): kept between frames so their address stays put.
    frame: Vec<u8>,
    /// The frame tail's string pool, kept like [`Run::frame`].
    frame_pool: Vec<u8>,
    /// The rollback session, for a match played against another peer.
    net: Option<Box<NetSession>>,
    /// The last message [`botzin_net_outgoing`] wrote (empty when there was nothing to send).
    outgoing: Vec<u8>,
    /// The counters as `u32` words, written by [`botzin_net_stats`].
    stats_words: Vec<u32>,
    /// `(tick, hash low, hash high)` words, written by [`botzin_net_hashes`].
    hash_words: Vec<u32>,
    /// `(client, last tick)` words of the agreed departures, written by [`botzin_net_departures`].
    departure_words: Vec<u32>,
    /// The trajectory aid's samples, written by [`botzin_sim_trajectory`] (`crate::trajectory`).
    path: Vec<f32>,
    /// The end record of the last trajectory trace, written by [`botzin_sim_trajectory`] (`crate::trajectory::END_FLOATS`).
    path_end: [f32; crate::trajectory::END_FLOATS],
    /// The ray block of [`botzin_sim_cast_ray_into`]: the segment (6 floats) the shell writes, then `t` and the normal (4
    /// floats) the cast writes. It lives in the boxed run, so its address is stable.
    cast_block: [f32; CAST_BLOCK_FLOATS],
    /// The tick fraction cell of [`botzin_sim_frame_at`]: the shell writes the fraction as an `f64` here, so no double
    /// crosses the call (T-400). It lives in the boxed run, so its address is stable.
    frame_alpha: [f64; 1],
    /// The session type the setup chose at startup; it never changes.
    session_type: SessionType,
    /// Debug commands queued for the next tick (T-183): a local sandbox match only.
    debug_pending: Vec<botzin_game_schema::input::DebugCommand>,
    /// Every debug command applied, with the tick it followed: the log a replay re-applies (T-183).
    debug_log: Vec<(u32, botzin_game_schema::input::DebugCommand)>,
    /// UTF-8 refusal from the most recently processed sandbox command. Empty means it succeeded.
    debug_refusal: String,
    /// The input block the shell writes one tick's records into ([`crate::input_block`], ADR 0029): sized once, so its
    /// address stays the same for the session's life.
    input_block: Box<[u8]>,
    /// The decoded inputs of the block, reused every tick: its capacity is reserved at creation, and a step takes it
    /// out and puts it back.
    input_scratch: TickInputs,
    /// What the run played, as the data a rollback match exchanges, for an observer ([`crate::net::solo`]).
    history: Option<SoloHistory>,
    /// The CPU seats' rolled loadouts as JSON ([`crate::cpu::loadout::Loadout`] list), written once at the start for
    /// the shell's warm-up stage ([`botzin_sim_cpu_loadouts_ptr`]).
    cpu_loadouts: Vec<u8>,
}

/// Floats in the ray block: the segment `x0, y0, z0, x1, y1, z1`, then `t, nx, ny, nz` ([`botzin_sim_cast_ray_into`]).
pub const CAST_BLOCK_FLOATS: usize = 10;

/// The handle the shell holds: a failure code, and the match when it started.
pub struct Session {
    /// 0 when the session is usable, else the creation failure.
    error: u32,
    /// The match.
    run: Option<Box<Run>>,
}

/// Logs a failure at `warn` in scope `sim.ffi`.
fn warn(title: &str, detail: &str) {
    botzin_log::logger::warn("sim.ffi", title, &[Value::from(detail)]);
}

/// The static world of `map` over optional `terrain`, and the shapes every client's replicators create
/// ([`Run::replicas`]). `shapes` is the optional blob of original DTS files ([`ShapeLibrary::from_blob`]): empty means
/// no statics, interiors or replicas.
fn static_world(
    terrain: Option<TerrainWorld>,
    map: &botzin_game_schema::content::MapDef,
    shapes: &[u8],
    drawn: bool,
) -> Result<(StaticsWorld, Vec<f32>), u32> {
    if shapes.is_empty() {
        let mut world = terrain.map_or_else(
            || StaticsWorld::empty(map.mission_area),
            StaticsWorld::terrain_only,
        );
        world.preload_volumes(map);
        return Ok((world, Vec::new()));
    }
    let library = ShapeLibrary::from_blob(shapes).map_err(|error| {
        warn("shape files rejected", &error.to_string());
        STATICS
    })?;
    let world = StaticsWorld::from_content_optional(terrain, map, &library).map_err(|error| {
        warn("statics rejected", &error.to_string());
        STATICS
    })?;
    if !drawn {
        return Ok((world, Vec::new()));
    }
    let replicas = crate::replicator::flatten(&crate::replicator::client_replicas(
        map,
        world.terrain(),
        world
            .statics()
            .get(..map.statics.len())
            .unwrap_or_else(|| world.statics()),
        world.interiors(),
        &library,
    ));

    Ok((world, replicas))
}

/// Parses and places the map's terrain when the map declares one, or enforces that the terrain buffer is empty for
/// an interior-only map (T-239).
fn build_terrain(
    terrain: &[u8],
    map: &botzin_game_schema::content::MapDef,
) -> Result<Option<TerrainWorld>, u32> {
    if map.terrain.is_some() {
        if terrain.is_empty() {
            warn("terrain rejected", "empty terrain bytes for terrain map");
            return Err(TERRAIN);
        }
        let parsed = parse(terrain).map_err(|error| {
            warn("terrain rejected", &error.to_string());
            TERRAIN
        })?;
        let world = TerrainWorld::from_content(&parsed, map).map_err(|error| {
            warn("terrain does not fit the map", &error.to_string());
            TERRAIN
        })?;
        Ok(Some(world))
    } else if terrain.is_empty() {
        Ok(None)
    } else {
        warn(
            "terrain rejected",
            "unexpected terrain bytes for interior-only map",
        );
        Err(TERRAIN)
    }
}

/// The setup document's clients as the sim takes them, and the room names they carry (in connection order; a client
/// without one is left out, so a partly named setup is refused by [`start_match_named`]). When the people are named, a
/// CPU seat without a name is named after its difficulty ([`cpu_name`]).
fn client_setups(documents: Vec<ClientDocument>) -> (Vec<ClientSetup>, Vec<String>) {
    let any_named = documents.iter().any(|client| client.name.is_some());
    let mut names = Vec::new();
    let clients = documents
        .into_iter()
        .map(|client| {
            let name = match (client.name, client.cpu) {
                (None, Some(difficulty)) if any_named => Some(cpu_name(difficulty).to_owned()),
                (name, _) => name,
            };

            names.extend(name);
            ClientSetup {
                id: client.id,
                team: client.team,
                is_admin: client.is_admin,
                base_attributes: client.attributes,
                bot_def: client.bot_def,
                items: client.items,
                cpu: client.cpu,
            }
        })
        .collect();

    (clients, names)
}

/// The name of an unnamed CPU seat in a named room: its difficulty (spec, "Rooms": a CPU row is named after it).
// spec: docs/specs/game/cpu-players.md#rooms
const fn cpu_name(difficulty: botzin_game_schema::state::CpuDifficulty) -> &'static str {
    match difficulty {
        botzin_game_schema::state::CpuDifficulty::Novice => "CPU Novice",
        botzin_game_schema::state::CpuDifficulty::Advanced => "CPU Advanced",
        botzin_game_schema::state::CpuDifficulty::Pro => "CPU Pro",
    }
}

/// Startup products depend on who will advance the match.
#[derive(Clone, Copy, PartialEq, Eq)]
enum RunKind {
    /// The local player keeps input history for a spectator handover.
    Local,
    /// The rollback session owns its checkpoints and input history.
    Rollback,
    /// A validation replay needs neither spectator history nor drawable replicas.
    Replay,
}

/// Builds the match from the documents; the failure is the code to report. `shapes` is the optional blob of
/// original DTS files ([`ShapeLibrary::from_blob`]): empty means the map's statics are not collided with.
fn build(
    content: &[u8],
    terrain: &[u8],
    setup: &[u8],
    shapes: &[u8],
    kind: RunKind,
) -> Result<Run, u32> {
    let pack: ContentPack = serde_json::from_slice(content).map_err(|error| {
        warn("content is not a ContentPack", &error.to_string());
        CONTENT_JSON
    })?;

    build_from_pack(pack, terrain, setup, shapes, kind)
}

/// [`build`] from a content pack already parsed (T-530: the validator decodes it from a binary image of the pack):
/// checks it and builds the match. For a replay the shapes every client's replicators create are left out: only
/// the shell draws them ([`Session::replicas`]), the simulation never reads them.
fn build_from_pack(
    pack: ContentPack,
    terrain: &[u8],
    setup: &[u8],
    shapes: &[u8],
    kind: RunKind,
) -> Result<Run, u32> {
    if let Err(errors) = validate_content(&pack) {
        warn(
            "content failed validation",
            &format!("{} errors", errors.len()),
        );
        return Err(CONTENT_INVALID);
    }
    let document: Setup = serde_json::from_slice(setup).map_err(|error| {
        warn("setup is not a Setup", &error.to_string());
        SETUP_JSON
    })?;
    if kind == RunKind::Rollback
        && document.session_type == SessionType::Normal
        && document.scenario.is_some()
    {
        return Err(SETUP_RULE);
    }
    let map = pack.maps.get(&document.map_id).ok_or_else(|| {
        warn("unknown map", &document.map_id);
        SETUP_RULE
    })?;
    let terrain_world = build_terrain(terrain, map)?;
    let (mut world, replicas) = static_world(terrain_world, map, shapes, kind != RunKind::Replay)?;
    world.preload_armors(&pack);
    let config = MatchConfig {
        map_id: document.map_id,
        settings: document.settings,
        seed: document.seed,
    };
    let (clients, names) = client_setups(document.clients);

    // spec: docs/specs/game/player-attributes.md#validation
    if clients
        .iter()
        .any(|client| !client.base_attributes.is_valid_allocation())
    {
        warn(
            "setup refused",
            "a client's attributes are not a valid allocation",
        );
        return Err(ATTRIBUTES);
    }
    let (state, events) = start_match_named(
        &pack,
        &world,
        &config,
        &clients,
        &names,
        document.scenario.as_ref(),
    )
    .map_err(|error| {
        warn("match did not start", &error.to_string());
        SETUP_RULE
    })?;
    let history = (kind == RunKind::Local).then(|| SoloHistory::new(&state));
    let cpu_loadouts =
        serde_json::to_vec(&crate::cpu::loadout::of_state(&state)).unwrap_or_default();
    let mut run = Run {
        index: ContentIndex::from_pack(&pack),
        prev: state.clone(),
        next: state.clone(),
        copier: StateCopier::new(),
        state,
        content: pack,
        world,
        replicas,
        tick_buffers: TickBuffers::new(256, 256, 256),
        pending: Vec::with_capacity(PENDING_EVENTS),
        pending_spare: Vec::with_capacity(PENDING_EVENTS),
        next_event_id: 1,
        tail_tick: None,
        tail_stale: false,
        snapshot: Vec::new(),
        frame: Vec::new(),
        frame_pool: Vec::new(),
        net: None,
        outgoing: Vec::new(),
        stats_words: Vec::new(),
        hash_words: Vec::new(),
        departure_words: Vec::new(),
        path: Vec::with_capacity(crate::trajectory::MAX_SAMPLES * crate::trajectory::SAMPLE_FLOATS),
        path_end: [0.0; crate::trajectory::END_FLOATS],
        cast_block: [0.0; CAST_BLOCK_FLOATS],
        frame_alpha: [0.0],
        session_type: document.session_type,
        debug_pending: Vec::new(),
        debug_log: Vec::new(),
        debug_refusal: String::new(),
        input_block: vec![0_u8; crate::input_block::BLOCK_BYTES].into_boxed_slice(),
        input_scratch: TickInputs {
            tick: 0,
            inputs: Vec::with_capacity(crate::input_block::MAX_CLIENTS),
        },
        history,
        cpu_loadouts,
    };

    for event in events {
        if let TickEventKind::Game(game) = event.kind {
            queue_event(&mut run.pending, &mut run.next_event_id, event.tick, game);
        }
    }
    Ok(run)
}

/// The `seat` of [`botzin_sim_spectator_receive`] that asks for the sender to be inferred from the frames' clients.
pub const ANY_SEAT: u8 = u8::MAX;

/// The clients whose inputs `message` carries, in order of first appearance.
fn frame_owners(message: &NetMessage) -> Vec<u8> {
    let mut owners: Vec<u8> = Vec::new();

    for frame in &message.frames {
        if let Some(input) = frame.inputs.first()
            && !owners.contains(&input.client_id)
        {
            owners.push(input.client_id);
        }
    }
    owners
}

/// Numbers a game event of `tick` and queues it for the next snapshot tail.
fn queue_event(
    pending: &mut Vec<botzin_game_schema::snapshot::EventView>,
    next_event_id: &mut u32,
    tick: u32,
    game: botzin_game_schema::snapshot::GameEvent,
) {
    let id = *next_event_id;

    *next_event_id = id.wrapping_add(1);
    pending.push(event_view(id, tick, game));
}

/// The largest `f32` below 1 (`0x3F7F_FFFF`, `1 - 2^-24`).
const ALPHA_MAX: f32 = f32::from_bits(0x3F7F_FFFF);

/// Limits the shell's tick fraction to `[0, 1)`. The frame's `alpha` contract excludes 1 (the loop's `left / tickMs`
/// is below 1), but the shell passes a double through an `f32` parameter, which rounds anything above `1 - 2^-25` to
/// exactly 1 before Rust sees it, so only a clamp here can restore the contract. NaN maps to 0. Presentation only;
/// never sim state (INV-PLATFORM-007).
// spec: docs/specs/game/shell.md#simulation-loop
// T-375
const fn clamp_alpha(alpha: f32) -> f32 {
    if alpha.is_nan() || alpha < 0.0 {
        0.0
    } else if alpha > ALPHA_MAX {
        ALPHA_MAX
    } else {
        alpha
    }
}

impl Run {
    /// Moves the game events of the local tick just run out of the tick's buffers into the next snapshot tail
    /// (their text returns to the pool once the tail is written, [`Run::recycle_tail`]).
    fn queue_tick_events(&mut self) {
        for event in self.tick_buffers.events.drain(..) {
            if let TickEventKind::Game(game) = event.kind {
                queue_event(&mut self.pending, &mut self.next_event_id, event.tick, game);
            }
        }
    }

    /// Copies the rollback session's state into what the snapshot writer reads, and takes the events of the
    /// ticks it confirmed since the last call (a speculative tick's events could still change).
    fn sync_net(&mut self) {
        let Some(net) = self.net.as_mut() else {
            return;
        };

        // A rollback can change the latest tick's state without moving the tick: the tail (HUD) is then stale.
        self.tail_stale |= self.state != *net.state();
        self.copier.copy(&mut self.state, net.state());
        self.copier.copy(&mut self.prev, net.prev());
        for event in net.drain_events() {
            if let TickEventKind::Game(game) = event.kind {
                queue_event(&mut self.pending, &mut self.next_event_id, event.tick, game);
            }
        }
    }

    /// Hands the text of a written tail's events back to the pool they came from, and keeps their storage for the
    /// next tail.
    fn recycle_tail(&mut self, mut events: Vec<botzin_game_schema::snapshot::EventView>) {
        for view in events.drain(..) {
            match self.net.as_mut() {
                Some(net) => net.recycle_event(view.event),
                None => self
                    .tick_buffers
                    .recycle_event(TickEventKind::Game(view.event)),
            }
        }
        if events.capacity() >= self.pending_spare.capacity() {
            self.pending_spare = events;
        }
    }

    /// The neutral input of the local client of the rollback session.
    fn neutral_input(local: u8) -> botzin_game_schema::input::ClientInput {
        botzin_game_schema::input::ClientInput {
            client_id: local,
            axes: [0.0; 3],
            yaw: 0.0,
            pitch: 0.0,
            fire: false,
            jump: false,
            first_person: false,
            free_look: false,
            equip_slot: None,
        }
    }

    /// One rollback step with the local player's encoded input (empty: neutral).
    fn net_step(&mut self, now_ms: u32, encoded: &[u8]) -> u32 {
        let Some(net) = self.net.as_ref() else {
            return WRONG_KIND;
        };
        let local = net.local();
        let neutral = Self::neutral_input(local);
        let sample = if encoded.is_empty() {
            neutral
        } else {
            match decode_tick_inputs(encoded) {
                // The tick label is the shell's guess; the session stamps its own (ADR 0010).
                Ok(decoded) => decoded
                    .inputs
                    .into_iter()
                    .find(|input| input.client_id == local)
                    .unwrap_or(neutral),
                Err(_) => return INPUTS,
            }
        };

        self.net_step_decoded(now_ms, sample)
    }

    /// One rollback step with the first `count` records of the input block (ADR 0029): the local client's record, or
    /// the neutral input when there is none, as [`Run::net_step`] does.
    fn net_step_inputs(&mut self, now_ms: u32, count: usize) -> u32 {
        let Some(net) = self.net.as_ref() else {
            return WRONG_KIND;
        };
        let local = net.local();
        let neutral = Self::neutral_input(local);
        let mut scratch = core::mem::replace(
            &mut self.input_scratch,
            TickInputs {
                tick: 0,
                inputs: Vec::new(),
            },
        );
        let decoded = crate::input_block::decode(&self.input_block, count, &mut scratch.inputs);
        let sample = scratch
            .inputs
            .iter()
            .find(|input| input.client_id == local)
            .copied()
            .unwrap_or(neutral);

        self.input_scratch = scratch;
        if decoded.is_err() {
            return INPUTS;
        }
        self.net_step_decoded(now_ms, sample)
    }

    /// The rollback step both input paths share: runs the session with the local client's decoded input.
    fn net_step_decoded(
        &mut self,
        now_ms: u32,
        sample: botzin_game_schema::input::ClientInput,
    ) -> u32 {
        let Some(net) = self.net.as_mut() else {
            return WRONG_KIND;
        };
        let stepper = BallisticFlight;
        let env = Env {
            content: &self.content,
            world: &self.world,
            projectiles: &stepper,
        };

        match net.step(&env, now_ms, sample) {
            Ok(StepOutcome::Advanced) => {
                self.sync_net();
                0
            }
            Ok(StepOutcome::Stalled(_)) => STALLED,
            Err(error) => {
                warn("net step failed", &error.to_string());
                TICK
            }
        }
    }

    /// Hands the peer's message to the rollback session.
    fn net_receive(&mut self, peer: Option<u8>, now_ms: u32, bytes: &[u8]) -> u32 {
        let Some(net) = self.net.as_mut() else {
            return WRONG_KIND;
        };
        let message = match decode_message(bytes) {
            Ok(message) => message,
            Err(error) => {
                warn("peer message rejected", &error.to_string());
                return NET_MESSAGE;
            }
        };
        let stepper = BallisticFlight;
        let env = Env {
            content: &self.content,
            world: &self.world,
            projectiles: &stepper,
        };

        match peer
            .map_or_else(|| net.only_peer(), Ok)
            .and_then(|slot| net.receive_from(&env, slot, now_ms, &message))
        {
            Ok(()) => {
                self.sync_net();
                0
            }
            Err(error) => {
                warn("net receive failed", &error.to_string());
                TICK
            }
        }
    }

    /// Writes the message to send now into [`Run::outgoing`] (empty when there is nothing to send).
    fn net_outgoing(&mut self, peer: Option<u8>, now_ms: u32) -> u32 {
        let Some(net) = self.net.as_mut() else {
            return WRONG_KIND;
        };

        self.outgoing = peer
            .or_else(|| net.only_peer().ok())
            .and_then(|slot| net.outgoing_to(slot, now_ms))
            .and_then(|message| encode_message(&message).ok())
            .unwrap_or_default();
        0
    }

    /// Advances one tick with the encoded inputs (empty: neutral).
    fn step(&mut self, encoded: &[u8]) -> u32 {
        if self.net.is_some() {
            return WRONG_KIND;
        }
        let inputs = if encoded.is_empty() {
            TickInputs {
                tick: self.state.tick.saturating_add(1),
                inputs: Vec::new(),
            }
        } else {
            match decode_tick_inputs(encoded) {
                Ok(decoded) => decoded,
                Err(_) => return INPUTS,
            }
        };

        self.step_decoded(&inputs)
    }

    /// Advances one tick with the first `count` records of the input block as the inputs of `tick` (ADR 0029).
    fn step_inputs(&mut self, tick: u32, count: usize) -> u32 {
        if self.net.is_some() {
            return WRONG_KIND;
        }
        let mut inputs = core::mem::replace(
            &mut self.input_scratch,
            TickInputs {
                tick: 0,
                inputs: Vec::new(),
            },
        );

        inputs.tick = tick;
        let code = match crate::input_block::decode(&self.input_block, count, &mut inputs.inputs) {
            Ok(()) => self.step_decoded(&inputs),
            Err(_) => INPUTS,
        };

        self.input_scratch = inputs;
        code
    }

    /// The local tick both input paths share: runs `inputs` on a copy of the latest state, then rotates the states.
    fn step_decoded(&mut self, inputs: &TickInputs) -> u32 {
        let stepper = BallisticFlight;

        self.copier.copy(&mut self.next, &self.state);
        match tick_with(
            &self.content,
            &mut self.next,
            inputs,
            &self.world,
            &stepper,
            &mut self.tick_buffers,
        ) {
            Ok(()) => {
                let commands = std::mem::take(&mut self.debug_pending);

                if let Some(history) = &mut self.history {
                    history.record(self.next.tick, &inputs.inputs, &commands);
                }
                if !commands.is_empty() {
                    // T-183: debug commands run after the tick, on the state it made, and their events follow the tick's.
                    self.queue_tick_events();
                    for command in commands {
                        self.debug_refusal.clear();
                        if let Err(error) = crate::tick::apply_debug_command(
                            &self.content,
                            &mut self.next,
                            &self.world,
                            &mut self.tick_buffers,
                            &command,
                        ) {
                            self.debug_refusal = error.to_string();
                            warn("debug command failed", &self.debug_refusal);
                        }
                        self.debug_log.push((self.next.tick, command));
                    }
                }
                // previous <- latest <- the tick's result; the old previous state becomes the next tick's scratch.
                core::mem::swap(&mut self.prev, &mut self.state);
                core::mem::swap(&mut self.state, &mut self.next);
                self.queue_tick_events();
                0
            }
            Err(error) => {
                warn("tick failed", &error.to_string());
                TICK
            }
        }
    }

    /// Queues a debug command (JSON of `DebugCommand`) for after the next tick (T-183, dev and debug only, a sandbox
    /// match only). A rollback sandbox hands it to the session, which shares it with the peer.
    fn queue_debug(&mut self, json: &[u8]) -> u32 {
        if self.session_type != SessionType::Sandbox {
            return if self.net.is_some() {
                WRONG_KIND
            } else {
                NOT_SANDBOX
            };
        }
        if self.session_type != SessionType::Sandbox {
            return NOT_SANDBOX;
        }

        match serde_json::from_slice::<botzin_game_schema::input::DebugCommand>(json) {
            Ok(command) => {
                let Some(net) = self.net.as_mut() else {
                    self.debug_pending.push(command);
                    return 0;
                };
                net.queue_command(&command).map_or_else(
                    |error| {
                        warn("sandbox command not queued", &error.to_string());
                        COMMAND_QUEUE
                    },
                    |()| 0,
                )
            }
            Err(error) => {
                warn("debug command refused", &error.to_string());
                INPUTS
            }
        }
    }

    /// Advances one tick in place with decoded inputs, for a re-simulation (T-135): no snapshot bookkeeping, no
    /// state copy and no event collection, so a tick allocates nothing once the buffers are warm. After an
    /// error the state is unspecified and the session must be dropped.
    fn replay_step(&mut self, inputs: &TickInputs) -> u32 {
        if self.net.is_some() {
            return WRONG_KIND;
        }
        let stepper = BallisticFlight;

        match tick_with(
            &self.content,
            &mut self.state,
            inputs,
            &self.world,
            &stepper,
            &mut self.tick_buffers,
        ) {
            Ok(()) => 0,
            Err(error) => {
                warn("tick failed", &error.to_string());
                TICK
            }
        }
    }

    /// Removes client `client_id` from the match in place right after a re-simulated tick, as a rollback session does
    /// for an agreed departure (`respawn::leave_client`, T-528): a replay's `departures` entry `(client, last)` runs it
    /// after tick `last + 1`. Same contract as [`Self::replay_step`].
    // ADR 0062
    fn replay_leave(&mut self, client_id: u8) -> u32 {
        if self.net.is_some() {
            return WRONG_KIND;
        }
        match crate::tick::apply_leave_client(
            &self.content,
            &mut self.state,
            &self.world,
            &mut self.tick_buffers,
            client_id,
        ) {
            Ok(()) => 0,
            Err(error) => {
                warn("leave failed", &error.to_string());
                TICK
            }
        }
    }

    /// Replaces the latest state of a re-simulation with `state` (T-530): a validator that persisted the state between
    /// steps resumes from it on a session created from the same documents and setup. The rollback state is
    /// [`MatchState`] and nothing else (ADR 0006), so stepping on from it gives what stepping on from the saved state
    /// gives. Same contract as [`Self::replay_step`].
    // ADR 0062
    fn replay_restore(&mut self, state: MatchState) -> u32 {
        if self.net.is_some() {
            return WRONG_KIND;
        }
        self.state = state;
        0
    }

    /// Whether the next snapshot or frame carries the tail (HUD and events), and the events it carries: once per tick,
    /// and again after a rollback changed the latest state or when events wait.
    fn take_tail(&mut self) -> (bool, Vec<botzin_game_schema::snapshot::EventView>) {
        let fresh =
            self.tail_stale || self.tail_tick != Some(self.state.tick) || !self.pending.is_empty();
        let events = if fresh {
            let spare = core::mem::take(&mut self.pending_spare);

            core::mem::replace(&mut self.pending, spare)
        } else {
            Vec::new()
        };

        (fresh, events)
    }

    /// Records that a tail was written for the latest state.
    const fn tail_written(&mut self) {
        self.tail_tick = Some(self.state.tick);
        self.tail_stale = false;
    }

    /// Projects the latest state with the tick fraction `alpha` (limited by [`clamp_alpha`]) and the events `events`.
    fn view(
        &self,
        alpha: f32,
        events: Vec<botzin_game_schema::snapshot::EventView>,
    ) -> botzin_game_schema::snapshot::RenderSnapshot {
        render_snapshot_for_client(
            View {
                content: &self.content,
                curr: &self.state,
                prev: &self.prev,
                alpha: clamp_alpha(alpha),
                events,
            },
            // An observer has no seat: its views are a local match's, from nobody's seat.
            self.net
                .as_deref()
                .filter(|net| !net.is_observer())
                .map(NetSession::local),
        )
    }

    /// Writes the frame for the current state ([`crate::frame`], T-165): the v5 header and entity table, and the tail
    /// as fixed records once per tick, under the same rule as [`Run::write_snapshot`]'s tail.
    fn write_frame(&mut self, alpha: f32) -> u32 {
        let (fresh, events) = self.take_tail();
        let snapshot = self.view(alpha, events);
        let written = write(&snapshot, &self.index, TailMode::Skip)
            .map_err(|error| warn("frame write failed", &error.to_string()))
            .and_then(|head| {
                crate::frame::write_frame(
                    &mut self.frame,
                    &mut self.frame_pool,
                    &head,
                    &snapshot,
                    fresh,
                )
                .map_err(|error| warn("frame write failed", error.0))
            });

        self.recycle_tail(snapshot.events);
        match written {
            Ok(()) => {
                if fresh {
                    self.tail_written();
                }
                0
            }
            Err(()) => SNAPSHOT,
        }
    }

    /// Writes the snapshot for the current state; the tail is written once per tick.
    fn write_snapshot(&mut self, alpha: f32) -> u32 {
        let (fresh, events) = self.take_tail();
        let snapshot = self.view(alpha, events);
        let mode = if fresh {
            TailMode::Include
        } else {
            TailMode::Skip
        };

        let written = write(&snapshot, &self.index, mode);

        self.recycle_tail(snapshot.events);
        match written {
            Ok(bytes) => {
                self.snapshot = bytes;
                if fresh {
                    self.tail_written();
                }
                0
            }
            Err(error) => {
                warn("snapshot write failed", &error.to_string());
                SNAPSHOT
            }
        }
    }
}

impl Session {
    /// Creates a session from the three documents, with no static shapes (the map's statics are not collided
    /// with; see [`Session::create_with_shapes`]).
    #[must_use]
    pub fn create(content: &[u8], terrain: &[u8], setup: &[u8]) -> Self {
        Self::create_with_shapes(content, terrain, setup, &[])
    }

    /// Creates a session from the three documents and the blob of the original DTS files of the map's statics
    /// ([`ShapeLibrary::from_blob`]); an empty blob leaves the statics out of the world.
    #[must_use]
    pub fn create_with_shapes(content: &[u8], terrain: &[u8], setup: &[u8], shapes: &[u8]) -> Self {
        Self::from_run(build(content, terrain, setup, shapes, RunKind::Local))
    }

    /// The session a re-simulation runs (T-530): [`Session::create_with_shapes`]'s checks and match from a content pack
    /// already parsed, without the replicated shapes only the shell draws ([`Session::replicas`] is empty; the
    /// simulation never reads them).
    #[must_use]
    pub fn create_replay(
        content: ContentPack,
        terrain: &[u8],
        setup: &[u8],
        shapes: &[u8],
    ) -> Self {
        Self::from_run(build_from_pack(
            content,
            terrain,
            setup,
            shapes,
            RunKind::Replay,
        ))
    }

    /// Wraps a startup result in the handle returned across the ABI.
    fn from_run(result: Result<Run, u32>) -> Self {
        match result {
            Ok(run) => Self {
                error: 0,
                run: Some(Box::new(run)),
            },
            Err(error) => Self { error, run: None },
        }
    }

    /// Creates a rollback session for `local` (see [`botzin_net_create`]).
    #[must_use]
    pub fn create_net(content: &[u8], terrain: &[u8], setup: &[u8], local: u8) -> Self {
        Self::create_net_with_shapes(content, terrain, setup, &[], local)
    }

    /// Creates a rollback session for `local` with the static shapes (see [`Session::create_with_shapes`]).
    /// Both peers must pass the same shapes: the world is part of what they agree on.
    #[must_use]
    pub fn create_net_with_shapes(
        content: &[u8],
        terrain: &[u8],
        setup: &[u8],
        shapes: &[u8],
        local: u8,
    ) -> Self {
        Self::from_run(
            build(content, terrain, setup, shapes, RunKind::Rollback).and_then(|mut run| {
                let create = if run.session_type == SessionType::Sandbox {
                    NetSession::new_sandbox
                } else {
                    NetSession::new
                };
                let net =
                    create(&run.state, local, run.content.ruleset.tick_ms).map_err(|error| {
                        warn("rollback session refused", &error.to_string());
                        NET_SETUP
                    })?;
                run.net = Some(Box::new(net));
                Ok(run)
            }),
        )
    }

    /// One rollback step with the local input (see [`botzin_net_step`]); 0, 10 (stalled) or an error code.
    pub fn net_step(&mut self, now_ms: u32, encoded: &[u8]) -> u32 {
        self.run
            .as_mut()
            .map_or(NO_SESSION, |run| run.net_step(now_ms, encoded))
    }

    /// Whether the next [`Self::net_step`] would run a tick (false: the window is full or the limit is reached). A
    /// full window is recorded as a stall for the delay controller.
    pub fn net_ready(&mut self) -> bool {
        self.run
            .as_mut()
            .and_then(|run| run.net.as_mut())
            .is_some_and(|net| net.poll_stall().is_none())
    }

    /// Hands over the peer's message (see [`botzin_net_receive`]); 0 or an error code.
    pub fn net_receive(&mut self, now_ms: u32, bytes: &[u8]) -> u32 {
        self.run
            .as_mut()
            .map_or(NO_SESSION, |run| run.net_receive(None, now_ms, bytes))
    }

    /// Prepares the message to send now (see [`botzin_net_outgoing`]); 0 or an error code.
    pub fn net_outgoing(&mut self, now_ms: u32) -> u32 {
        self.run
            .as_mut()
            .map_or(NO_SESSION, |run| run.net_outgoing(None, now_ms))
    }

    /// The bytes [`Self::net_outgoing`] prepared; empty when there is nothing to send.
    #[must_use]
    pub fn outgoing_bytes(&self) -> &[u8] {
        self.run.as_ref().map_or(&[], |run| run.outgoing.as_slice())
    }

    /// The rollback session, when this is one.
    #[must_use]
    pub fn net(&self) -> Option<&NetSession> {
        self.run.as_ref().and_then(|run| run.net.as_deref())
    }

    /// The rollback session, for tests that change its test-only settings (the native allocation counts).
    #[cfg(all(test, not(target_arch = "wasm32")))]
    pub(crate) fn net_mut(&mut self) -> Option<&mut NetSession> {
        self.run.as_mut().and_then(|run| run.net.as_deref_mut())
    }

    /// Fills and returns the counters as words: `tick`, `confirmedTick`, `delay`, `rollbacks`, `resimulated`,
    /// `maxDepth`, `stalls`, `predicted`, `received`, `rejected`, `delayChanges`, `maxDelay`, `desyncTick`
    /// (0 when none).
    pub fn net_stats(&mut self) -> &[u32] {
        let Some(run) = self.run.as_mut() else {
            return &[];
        };
        let Some(net) = run.net.as_ref() else {
            return &[];
        };
        let stats = net.stats();

        run.stats_words = vec![
            net.state().tick,
            net.confirmed_tick(),
            u32::from(net.delay()),
            stats.rollbacks,
            stats.resimulated,
            stats.max_depth,
            stats.stalls,
            stats.predicted,
            stats.received,
            stats.rejected,
            stats.delay_changes,
            u32::from(stats.max_delay),
            net.desync().map_or(0, |desync| desync.tick),
        ];
        run.stats_words.as_slice()
    }

    /// Fills and returns the confirmed hashes from `from_tick` on as words: `tick`, hash low, hash high.
    pub fn net_hashes(&mut self, from_tick: u32) -> &[u32] {
        let Some(run) = self.run.as_mut() else {
            return &[];
        };
        let Some(net) = run.net.as_ref() else {
            return &[];
        };

        run.hash_words = net
            .hashes()
            .iter()
            .filter(|(tick, _)| *tick >= from_tick)
            .flat_map(|(tick, hash)| {
                [
                    *tick,
                    u32::try_from(hash & 0xffff_ffff).unwrap_or(0),
                    u32::try_from(hash >> 32).unwrap_or(0),
                ]
            })
            .collect();
        run.hash_words.as_slice()
    }

    /// Stops the rollback session beyond `tick` (0 lifts the limit).
    pub fn net_set_limit(&mut self, tick: u32) -> u32 {
        match self.run.as_mut().and_then(|run| run.net.as_mut()) {
            Some(net) => {
                net.set_limit((tick != 0).then_some(tick));
                0
            }
            None => WRONG_KIND,
        }
    }

    /// Tells the rollback session the other peer left.
    pub fn net_peer_left(&mut self) -> u32 {
        self.net_departed(None)
    }

    /// Removes one assigned player from the rollback session.
    fn net_departed(&mut self, peer: Option<u8>) -> u32 {
        let Some(run) = self.run.as_mut() else {
            return NO_SESSION;
        };
        let Some(net) = run.net.as_mut() else {
            return WRONG_KIND;
        };
        let stepper = BallisticFlight;
        let env = Env {
            content: &run.content,
            world: &run.world,
            projectiles: &stepper,
        };

        match peer
            .map_or_else(|| net.only_peer(), Ok)
            .and_then(|slot| net.departed(&env, slot))
        {
            Ok(()) => {
                run.sync_net();
                0
            }
            Err(error) => {
                warn("peer departure failed", &error.to_string());
                TICK
            }
        }
    }

    /// Writes the hand-over for the other peer of a two-client match, whose page reloaded, into the outgoing buffer
    /// (see [`Self::net_export_resume_to`]).
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn net_export_resume(&mut self) -> u32 {
        self.net_export_resume_to(None)
    }

    /// Writes the hand-over for client `peer` (the only other one when `None`), which joined again, into the outgoing
    /// buffer (read it through [`botzin_net_outgoing_ptr`] and [`botzin_net_outgoing_len`]); see
    /// [`NetSession::export_resume_to`]. 0, or an error code.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn net_export_resume_to(&mut self, peer: Option<u8>) -> u32 {
        let Some(run) = self.run.as_mut() else {
            return NO_SESSION;
        };
        let Some(net) = run.net.as_mut() else {
            return WRONG_KIND;
        };
        let stepper = BallisticFlight;
        let env = Env {
            content: &run.content,
            world: &run.world,
            projectiles: &stepper,
        };

        match peer
            .map_or_else(|| net.only_peer(), Ok)
            .and_then(|slot| net.export_resume_to(&env, slot))
        {
            Ok(bytes) => {
                run.outgoing = bytes;
                run.sync_net();
                0
            }
            Err(error) => {
                warn("resume hand-over refused", &error.to_string());
                run.outgoing.clear();
                NET_SETUP
            }
        }
    }

    /// Makes this local run an observer when it is not one yet, so it can take the data of a match the players play
    /// ([`NetSession::new_observer`]); a run that already ticked, or that is a player's session, cannot be.
    fn attach_observer(&mut self) -> Result<(), u32> {
        let Some(run) = self.run.as_mut() else {
            return Err(NO_SESSION);
        };

        match run.net.as_deref() {
            Some(net) if net.is_observer() => return Ok(()),
            Some(_) => return Err(WRONG_KIND),
            None => {}
        }
        if Some(run.state.tick) != run.history.as_ref().map(SoloHistory::base_tick) {
            return Err(NET_SETUP);
        }
        let observer = NetSession::new_observer(
            &run.state,
            run.content.ruleset.tick_ms,
            run.session_type == SessionType::Sandbox,
        )
        .map_err(|error| {
            warn("observer refused", &error.to_string());
            NET_SETUP
        })?;

        run.tick_buffers.cpu_tuning = None;
        run.history = None;
        run.net = Some(Box::new(observer));
        Ok(())
    }

    /// Merges a hand-over (a player's `checkpoint`, or [`Self::spectator_export_resume`] of a local run) into an
    /// observer run, then simulates every tick it makes final. 0, or an error code (11 malformed, 13 refused, 7 a failed
    /// tick, 12 a run that is not an observer's).
    // spec: docs/specs/networking/classic-directory.md
    pub fn spectator_resume(&mut self, bytes: &[u8]) -> u32 {
        if let Err(code) = self.attach_observer() {
            return code;
        }

        self.with_net_env(|net, env| net.merge_resume(env, bytes).and_then(|()| net.observe(env)))
    }

    /// Hands an observer run the regular message player `seat` sent (the bytes of [`botzin_net_outgoing_to`], or of
    /// [`Self::spectator_export_frames`] for a local run), then simulates every tick it makes final. `now_ms` is the
    /// shell's monotonic clock. `seat` [`ANY_SEAT`] (255) infers the sender: each frame's own client owns it, so one
    /// authenticated source may play several clients, and a message without frames is ignored. 0, or an error code (11
    /// malformed, 13 an unknown seat, 7 a failed tick).
    // spec: docs/specs/networking/classic-directory.md
    pub fn spectator_receive(&mut self, seat: u8, now_ms: u32, bytes: &[u8]) -> u32 {
        if let Err(code) = self.attach_observer() {
            return code;
        }
        let Ok(message) = decode_message(bytes) else {
            return NET_MESSAGE;
        };

        if seat != ANY_SEAT {
            return self.with_net_env(|net, env| {
                net.receive_from(env, seat, now_ms, &message)
                    .and_then(|()| net.observe(env))
            });
        }
        // The sender is the client the frames belong to: a source that plays several clients (hot-seat) or whose slot is
        // not assigned sends them over one authenticated link. A message without frames (a heartbeat) carries nothing.
        for (position, owner) in frame_owners(&message).into_iter().enumerate() {
            let part = NetMessage {
                frames: message
                    .frames
                    .iter()
                    .filter(|frame| {
                        frame
                            .inputs
                            .first()
                            .is_some_and(|input| input.client_id == owner)
                    })
                    .cloned()
                    .collect(),
                hashes: if position == 0 {
                    message.hashes.clone()
                } else {
                    Vec::new()
                },
                commands: if position == 0 {
                    message.commands.clone()
                } else {
                    Vec::new()
                },
                ..message.clone()
            };
            let code = self.with_net_env(|net, env| {
                net.receive_from(env, owner, now_ms, &part)
                    .and_then(|()| net.observe(env))
            });

            if code != 0 {
                return code;
            }
        }
        0
    }

    /// Hands an observer run the departure bytes a seat that leaves on purpose sent ([`botzin_net_farewell`]), then
    /// simulates every tick it makes final. 0, or an error code (11 malformed, 13 refused, 7 a failed tick).
    // spec: docs/specs/networking/classic-directory.md
    pub fn spectator_departure(&mut self, bytes: &[u8]) -> u32 {
        if let Err(code) = self.attach_observer() {
            return code;
        }

        self.with_net_env(|net, env| {
            net.receive_departure(env, bytes)
                .and_then(|_| net.observe(env))
        })
    }

    /// Writes this run's hand-over into the outgoing buffer: a rollback session's own checkpoint, or a local run's
    /// history as the same record (every tick confirmed). 0, or an error code.
    // spec: docs/specs/networking/classic-directory.md
    pub fn spectator_export_resume(&mut self) -> u32 {
        let Some(run) = self.run.as_mut() else {
            return NO_SESSION;
        };

        if run.net.is_some() {
            return self.net_checkpoint();
        }
        let Some(history) = &run.history else {
            return WRONG_KIND;
        };
        match history.resume(&run.state, run.session_type == SessionType::Sandbox) {
            Ok(bytes) => {
                run.outgoing = bytes;
                0
            }
            Err(error) => {
                warn("hand-over refused", &error.to_string());
                run.outgoing.clear();
                NET_SETUP
            }
        }
    }

    /// Writes into the outgoing buffer the regular message seat `seat` of a local run would have sent for the ticks after
    /// `since` (at most 100); the buffer stays empty when nothing is newer. 0, or an error code (12 a rollback session,
    /// whose players send their own messages, 13 an unknown seat).
    // spec: docs/specs/networking/classic-directory.md
    pub fn spectator_export_frames(&mut self, seat: u8, since: u32) -> u32 {
        let Some(run) = self.run.as_mut() else {
            return NO_SESSION;
        };

        if run.net.is_some() {
            return WRONG_KIND;
        }
        run.outgoing.clear();
        let Some(history) = &run.history else {
            return WRONG_KIND;
        };
        match history.frames(seat, since, run.session_type == SessionType::Sandbox) {
            Ok(bytes) => {
                run.outgoing = bytes.unwrap_or_default();
                0
            }
            Err(error) => {
                warn("frames refused", &error.to_string());
                NET_SETUP
            }
        }
    }

    /// Writes this peer's durable checkpoint into the outgoing buffer (see [`NetSession::checkpoint`]). 0, or an
    /// error code.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn net_checkpoint(&mut self) -> u32 {
        let Some(run) = self.run.as_mut() else {
            return NO_SESSION;
        };
        let Some(net) = run.net.as_ref() else {
            return WRONG_KIND;
        };

        match net.checkpoint() {
            Ok(bytes) => {
                run.outgoing = bytes;
                0
            }
            Err(error) => {
                warn("checkpoint refused", &error.to_string());
                run.outgoing.clear();
                NET_SETUP
            }
        }
    }

    /// Writes this seat's departure into the outgoing buffer (see [`NetSession::farewell`]). 0, or an error code.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn net_farewell(&mut self) -> u32 {
        let Some(run) = self.run.as_mut() else {
            return NO_SESSION;
        };
        let Some(net) = run.net.as_ref() else {
            return WRONG_KIND;
        };

        match net.farewell() {
            Ok(bytes) => {
                run.outgoing = bytes;
                0
            }
            Err(error) => {
                warn("farewell refused", &error.to_string());
                run.outgoing.clear();
                NET_MESSAGE
            }
        }
    }

    /// Merges another seat's departure (see [`NetSession::receive_departure`]). 0, or 11 malformed bytes, 13 a
    /// departure that does not fit this session, 7 a failed tick.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn net_receive_departure(&mut self, bytes: &[u8]) -> u32 {
        self.with_net_env(|net, env| net.receive_departure(env, bytes).map(|_| ()))
    }

    /// Records that client `peer` left after its stamped tick `last` (see [`NetSession::depart_at`]). 0, or 13 a
    /// departure that does not fit this session, 7 a failed tick.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn net_depart_at(&mut self, peer: u8, last: u32) -> u32 {
        self.with_net_env(|net, env| net.depart_at(env, peer, last))
    }

    /// Fills and returns the agreed departures as words: client, last tick.
    pub fn net_departures(&mut self) -> &[u32] {
        let Some(run) = self.run.as_mut() else {
            return &[];
        };
        let Some(net) = run.net.as_ref() else {
            return &[];
        };

        run.departure_words = net
            .departures()
            .iter()
            .flat_map(|(client, last)| [u32::from(*client), *last])
            .collect();
        run.departure_words.as_slice()
    }

    /// Runs `change` on the rollback session with its environment, then refreshes what the snapshot reads; the error
    /// becomes its code (11 malformed bytes, 13 a refused change, 7 a failed tick).
    fn with_net_env(
        &mut self,
        change: impl FnOnce(&mut NetSession, &Env<'_>) -> Result<(), NetError>,
    ) -> u32 {
        let Some(run) = self.run.as_mut() else {
            return NO_SESSION;
        };
        let Some(net) = run.net.as_mut() else {
            return WRONG_KIND;
        };
        let stepper = BallisticFlight;
        let env = Env {
            content: &run.content,
            world: &run.world,
            projectiles: &stepper,
        };

        match change(net, &env) {
            Ok(()) => {
                run.sync_net();
                0
            }
            Err(error) => {
                warn("net change refused", &error.to_string());
                match error {
                    NetError::Message(_) => NET_MESSAGE,
                    NetError::Setup(_) => NET_SETUP,
                    NetError::Sim(_) => TICK,
                }
            }
        }
    }

    /// Merges a hand-over (the other peer's, or this peer's own checkpoint after a reload) into the rollback session
    /// (see [`NetSession::merge_resume`]). 0, or 11 a malformed hand-over, 13 a session that cannot resume or a
    /// hand-over that diverges, 7 a failed tick.
    // spec: docs/specs/game/scenes/match.md#reconnecting
    pub fn net_resume(&mut self, bytes: &[u8]) -> u32 {
        let Some(run) = self.run.as_mut() else {
            return NO_SESSION;
        };
        let Some(net) = run.net.as_mut() else {
            return WRONG_KIND;
        };
        let stepper = BallisticFlight;
        let env = Env {
            content: &run.content,
            world: &run.world,
            projectiles: &stepper,
        };

        match net.merge_resume(&env, bytes) {
            Ok(()) => {
                run.sync_net();
                0
            }
            Err(error) => {
                warn("resume refused", &error.to_string());
                match error {
                    NetError::Message(_) => NET_MESSAGE,
                    NetError::Setup(_) => NET_SETUP,
                    NetError::Sim(_) => TICK,
                }
            }
        }
    }

    /// Queues a debug command for after the next tick (see [`botzin_sim_debug`]); 0 or an error code.
    pub fn debug_command(&mut self, json: &[u8]) -> u32 {
        self.run
            .as_mut()
            .map_or(NO_SESSION, |run| run.queue_debug(json))
    }

    /// The debug commands applied so far, each with the tick it followed (T-183): what a replay re-applies.
    #[must_use]
    pub fn debug_log(&self) -> &[(u32, botzin_game_schema::input::DebugCommand)] {
        self.run
            .as_ref()
            .map_or(&[], |run| run.debug_log.as_slice())
    }

    /// Advances one tick (see [`botzin_sim_step`]); 0 or an error code.
    pub fn step(&mut self, encoded: &[u8]) -> u32 {
        self.run
            .as_mut()
            .map_or(NO_SESSION, |run| run.step(encoded))
    }

    /// Advances one tick with the first `count` records of the input block as the inputs of `tick` (see
    /// [`botzin_sim_step_inputs`]); 0 or an error code.
    pub fn step_inputs(&mut self, tick: u32, count: usize) -> u32 {
        self.run
            .as_mut()
            .map_or(NO_SESSION, |run| run.step_inputs(tick, count))
    }

    /// One rollback step with the first `count` records of the input block (see [`botzin_net_step_inputs`]); 0, 10
    /// (stalled) or an error code.
    pub fn net_step_inputs(&mut self, now_ms: u32, count: usize) -> u32 {
        self.run
            .as_mut()
            .map_or(NO_SESSION, |run| run.net_step_inputs(now_ms, count))
    }

    /// The session's input block, which the shell fills before a `*_step_inputs` call (empty without a session).
    pub fn input_block(&mut self) -> &mut [u8] {
        self.run
            .as_mut()
            .map_or(&mut [], |run| run.input_block.as_mut())
    }

    /// Writes the snapshot (see [`botzin_sim_snapshot`]); 0 or an error code.
    pub fn snapshot(&mut self, alpha: f32) -> u32 {
        self.run
            .as_mut()
            .map_or(NO_SESSION, |run| run.write_snapshot(alpha))
    }

    /// Writes the frame (see [`botzin_sim_frame`]); 0 or an error code.
    pub fn frame(&mut self, alpha: f32) -> u32 {
        self.run
            .as_mut()
            .map_or(NO_SESSION, |run| run.write_frame(alpha))
    }

    /// The address of the tick fraction cell ([`botzin_sim_frame_alpha_ptr`]), or null for a failed session.
    #[must_use]
    pub fn frame_alpha_ptr(&mut self) -> *mut f64 {
        self.run
            .as_mut()
            .map_or(core::ptr::null_mut(), |run| run.frame_alpha.as_mut_ptr())
    }

    /// Writes the frame with the fraction in the cell ([`botzin_sim_frame_at`]); the same bytes as [`Self::frame`] with
    /// that value rounded to `f32` (the rounding a double argument gets at the wasm call).
    pub fn frame_at_cell(&mut self) -> u32 {
        self.run.as_mut().map_or(NO_SESSION, |run| {
            #[expect(
                clippy::cast_possible_truncation,
                reason = "the cell holds a double the way the shell's number is; `as f32` rounds to nearest as the wasm call does"
            )]
            let alpha = run.frame_alpha[0] as f32;

            run.write_frame(alpha)
        })
    }

    /// The last frame bytes.
    #[must_use]
    pub fn frame_bytes(&self) -> &[u8] {
        self.run.as_ref().map_or(&[], |run| run.frame.as_slice())
    }

    /// Advances one tick in place from decoded inputs (see `Run::replay_step`); 0 or an error code. This is the
    /// re-simulator's step: it skips the codec, the state copy and the snapshot.
    pub fn replay_step(&mut self, inputs: &TickInputs) -> u32 {
        self.run
            .as_mut()
            .map_or(NO_SESSION, |run| run.replay_step(inputs))
    }

    /// Runs an agreed departure in place after a re-simulated tick (see `Run::replay_leave`); 0 or an error code.
    pub fn replay_leave(&mut self, client_id: u8) -> u32 {
        self.run
            .as_mut()
            .map_or(NO_SESSION, |run| run.replay_leave(client_id))
    }

    /// Replaces the latest state of a re-simulation (see `Run::replay_restore`); 0 or an error code.
    pub fn replay_restore(&mut self, state: MatchState) -> u32 {
        self.run
            .as_mut()
            .map_or(NO_SESSION, |run| run.replay_restore(state))
    }

    /// The desync hash of the latest state ([`state_hash`]); 0 for a failed session.
    #[must_use]
    pub fn state_hash(&self) -> u64 {
        self.run.as_ref().map_or(0, |run| state_hash(&run.state))
    }

    /// Starts recording a replay on a rollback session (see [`NetSession::start_recording`]); 0 or an error code.
    pub fn net_start_replay(&mut self, header: ReplayHeader, limits: ReplayLimits) -> u32 {
        let Some(net) = self.run.as_mut().and_then(|run| run.net.as_mut()) else {
            return WRONG_KIND;
        };

        match net.start_recording(header, limits) {
            Ok(()) => 0,
            Err(error) => {
                warn("replay recording refused", &error.to_string());
                NET_SETUP
            }
        }
    }

    /// The replay of a rollback session up to `end_tick` (see [`NetSession::export_replay`]); `None` when this is
    /// not a recording rollback session.
    #[must_use]
    pub fn net_export_replay(&self, end_tick: u32, reason: &str) -> Option<Vec<u8>> {
        self.net()?.export_replay(end_tick, reason).ok()
    }

    /// The failure code of creation, 0 when usable.
    #[must_use]
    pub const fn error(&self) -> u32 {
        self.error
    }

    /// The latest state, when the session runs.
    #[must_use]
    pub fn state(&self) -> Option<&MatchState> {
        self.run.as_ref().map(|run| &run.state)
    }

    /// The last snapshot bytes.
    #[must_use]
    pub fn snapshot_bytes(&self) -> &[u8] {
        self.run.as_ref().map_or(&[], |run| run.snapshot.as_slice())
    }

    /// `Container::castRay` over the terrain and the statics (the camera's pull-in ray, T-151): the fraction `t` of
    /// the segment `from -> to` at the first surface, or `-1` for a miss, a failed session or a non-finite input.
    /// The camera never changes the match, so this reads the world only.
    #[must_use]
    pub fn cast_ray(&self, from: [f32; 3], to: [f32; 3]) -> f32 {
        self.run
            .as_ref()
            .and_then(|run| run.world.cast(from, to))
            .map_or(-1.0, |hit| hit.t)
    }

    /// One component (`axis` 0, 1 or 2) of the unit normal of the surface [`Self::cast_ray`] hits, `0` for a miss or
    /// another axis. It casts again instead of keeping state, so the session stays plain data.
    #[must_use]
    pub fn cast_ray_normal(&self, from: [f32; 3], to: [f32; 3], axis: u32) -> f32 {
        self.run
            .as_ref()
            .and_then(|run| run.world.cast(from, to))
            .and_then(|hit| hit.normal.get(axis as usize).copied())
            .unwrap_or(0.0)
    }

    /// The address of the ray block ([`botzin_sim_cast_ray_into`]), or null for a failed session.
    #[must_use]
    pub fn cast_block_ptr(&mut self) -> *mut f32 {
        self.run
            .as_mut()
            .map_or(core::ptr::null_mut(), |run| run.cast_block.as_mut_ptr())
    }

    /// Casts the segment in the ray block (`terrain_only` 0: terrain and statics as [`Self::cast_ray`]; otherwise the
    /// terrain alone as [`Self::cast_terrain_ray`]) and writes `t` (`-1` for a miss) and the unit normal (zeros for a miss)
    /// back into it. The same casts as the by-value exports, so the results are bit-identical.
    pub fn cast_ray_block(&mut self, terrain_only: u32) {
        let Some(run) = self.run.as_mut() else {
            return;
        };
        let block = &mut run.cast_block;
        let from = [block[0], block[1], block[2]];
        let to = [block[3], block[4], block[5]];
        let hit = if terrain_only == 0 {
            run.world.cast(from, to).map(|hit| (hit.t, hit.normal))
        } else {
            run.world
                .terrain()
                .and_then(|terrain| terrain.cast_ray(from, to))
                .map(|hit| (hit.t, hit.normal))
        };
        let (t, normal) = hit.unwrap_or((-1.0, [0.0; 3]));

        block[6] = t;
        block[7] = normal[0];
        block[8] = normal[1];
        block[9] = normal[2];
    }

    /// The bot strike `index` ends on in the latest state (`lightning::pick_bot_target`, T-235): its centre, or `None`
    /// for no target, a failed session or a strike that finds none. It reads the state and the world only.
    #[must_use]
    pub fn lightning_target(
        &self,
        rule: &crate::lightning::Rule,
        seed: [u32; 2],
        index: u32,
    ) -> Option<[f32; 3]> {
        let run = self.run.as_ref()?;

        crate::lightning::pick_bot_target(
            &run.state,
            &run.content,
            seed,
            index,
            rule,
            &|from, to| run.world.cast(from, to).map(|hit| hit.point[2]),
        )
    }

    /// `Container::castRay` over the terrain alone (the footprint's ray, T-185: the client's `updateActionThread` casts with
    /// `TerrainObjectType | InteriorObjectType | VehicleObjectType`, which a `TSStatic` is not in): the fraction `t` of the
    /// segment `from -> to` at the terrain surface, or `-1` for a miss or a failed session. It reads the world only.
    #[must_use]
    pub fn cast_terrain_ray(&self, from: [f32; 3], to: [f32; 3]) -> f32 {
        self.run
            .as_ref()
            .and_then(|run| run.world.terrain()?.cast_ray(from, to))
            .map_or(-1.0, |hit| hit.t)
    }

    /// One component (`axis` 0, 1 or 2) of the unit normal of the surface [`Self::cast_terrain_ray`] hits, `0` for a miss or
    /// another axis.
    #[must_use]
    pub fn cast_terrain_ray_normal(&self, from: [f32; 3], to: [f32; 3], axis: u32) -> f32 {
        self.run
            .as_ref()
            .and_then(|run| run.world.terrain()?.cast_ray(from, to))
            .and_then(|hit| hit.normal.get(axis as usize).copied())
            .unwrap_or(0.0)
    }

    /// Traces the trajectory aid's path for the turn client's bot into the session's buffer (`crate::trajectory`) and
    /// returns the number of samples, 0 when the aid draws nothing or for a failed session. The buffer holds
    /// `crate::trajectory::SAMPLE_FLOATS` floats per sample; it is the aid's view of the state and changes nothing.
    pub fn trajectory(&mut self) -> usize {
        self.run.as_mut().map_or(0, |run| {
            crate::trajectory::trace_path_end(
                &run.content,
                &run.state,
                &run.world,
                &mut run.path,
                &mut run.path_end,
            )
        })
    }

    /// The end record of the last [`Self::trajectory`] call: `hit, x, y, z, nx, ny, nz, 0` (`crate::trajectory::trace_path_end`).
    #[must_use]
    pub fn trajectory_end(&self) -> &[f32] {
        self.run.as_ref().map_or(&[], |run| run.path_end.as_slice())
    }

    /// The samples of the last [`Self::trajectory`] call.
    #[must_use]
    pub fn trajectory_samples(&self) -> &[f32] {
        self.run.as_ref().map_or(&[], |run| run.path.as_slice())
    }

    /// The replicated shapes every client creates ([`crate::replicator::REPLICA_FLOATS`] floats each).
    #[must_use]
    pub fn replicas(&self) -> &[f32] {
        self.run.as_ref().map_or(&[], |run| run.replicas.as_slice())
    }

    /// The CPU seats' rolled loadouts as JSON (`[]` without CPU seats, empty for a failed session).
    #[must_use]
    pub fn cpu_loadouts(&self) -> &[u8] {
        self.run
            .as_ref()
            .map_or(&[], |run| run.cpu_loadouts.as_slice())
    }

    /// Milliseconds per tick of the content, 0 for a failed session.
    #[must_use]
    pub fn tick_ms(&self) -> u32 {
        self.run
            .as_ref()
            .map_or(0, |run| run.content.ruleset.tick_ms)
    }
}

/// Rebuilds the input slice the shell wrote into a buffer from [`botzin_sim_alloc`].
///
/// # Safety
/// `ptr` must point to `len` readable bytes, or `len` must be zero.
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: it rebuilds references from the shell's pointers"
)]
unsafe fn input<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() || len == 0 {
        return &[];
    }
    // SAFETY: the caller guarantees `ptr` addresses `len` readable bytes and it is non-null here.
    unsafe { core::slice::from_raw_parts(ptr, len) }
}

/// Borrows the session behind a handle, or `None` for a null handle.
///
/// # Safety
/// `handle` must be null or a live pointer returned by [`botzin_sim_create`], not used elsewhere meanwhile.
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: it rebuilds references from the shell's pointers"
)]
unsafe fn session<'a>(handle: *mut c_void) -> Option<&'a mut Session> {
    // SAFETY: the caller guarantees the handle is null or a live `Session` from `botzin_sim_create`.
    unsafe { handle.cast::<Session>().as_mut() }
}

/// Allocates a zeroed buffer of `len` bytes for the shell to fill; release it with [`botzin_sim_dealloc`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_sim_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0_u8; len].into_boxed_slice()).cast::<u8>()
}

/// Releases a buffer from [`botzin_sim_alloc`].
///
/// # Safety
/// `ptr` and `len` must be exactly the pointer and length of one live [`botzin_sim_alloc`] buffer, and the
/// buffer must not be used afterwards.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    // SAFETY: the caller passes the pointer and length of a boxed slice made by `botzin_sim_alloc`.
    drop(unsafe { Box::from_raw(core::ptr::slice_from_raw_parts_mut(ptr, len)) });
}

/// Starts a match from the content JSON, the `.ter` bytes and the setup JSON, and returns the session handle
/// (never null). Release it with [`botzin_sim_free`]; check [`botzin_sim_error`] first.
///
/// # Safety
/// Each pointer must address its length of readable bytes (buffers from [`botzin_sim_alloc`] the shell filled),
/// or the length must be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_create(
    content_ptr: *const u8,
    content_len: usize,
    terrain_ptr: *const u8,
    terrain_len: usize,
    setup_ptr: *const u8,
    setup_len: usize,
) -> *mut c_void {
    // SAFETY: forwarded from this function's contract.
    let content = unsafe { input(content_ptr, content_len) };
    // SAFETY: forwarded from this function's contract.
    let terrain = unsafe { input(terrain_ptr, terrain_len) };
    // SAFETY: forwarded from this function's contract.
    let setup = unsafe { input(setup_ptr, setup_len) };

    Box::into_raw(Box::new(Session::create(content, terrain, setup))).cast::<c_void>()
}

/// [`botzin_sim_create`] with the blob of the original DTS files of the map's statics: one `MessagePack` map from
/// shape key (`scene/woodbridge2.dts`) to the file's bytes. Statics are collided with only when a blob is given;
/// an empty one leaves them out, as [`botzin_sim_create`] does. Error code 14 when the blob is refused.
///
/// # Safety
/// Each pointer must address its length of readable bytes (buffers from [`botzin_sim_alloc`] the shell filled),
/// or the length must be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_create_with_shapes(
    content_ptr: *const u8,
    content_len: usize,
    terrain_ptr: *const u8,
    terrain_len: usize,
    setup_ptr: *const u8,
    setup_len: usize,
    shapes_ptr: *const u8,
    shapes_len: usize,
) -> *mut c_void {
    // SAFETY: forwarded from this function's contract.
    let content = unsafe { input(content_ptr, content_len) };
    // SAFETY: forwarded from this function's contract.
    let terrain = unsafe { input(terrain_ptr, terrain_len) };
    // SAFETY: forwarded from this function's contract.
    let setup = unsafe { input(setup_ptr, setup_len) };
    // SAFETY: forwarded from this function's contract.
    let shapes = unsafe { input(shapes_ptr, shapes_len) };

    Box::into_raw(Box::new(Session::create_with_shapes(
        content, terrain, setup, shapes,
    )))
    .cast::<c_void>()
}

/// Returns 0 when the session runs, else the code: 1 content JSON, 2 content invalid, 3 terrain, 4 setup JSON,
/// 5 setup rule, 9 a null handle.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_error(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |found| found.error())
}

/// Advances the match one tick. `inputs_len` 0 steps with neutral inputs; otherwise the bytes are one
/// `MessagePack` `TickInputs` for tick `botzin_sim_tick + 1`. Returns 0, or 6 inputs, 7 tick, 9 no session.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`]; the pointer must address `inputs_len`
/// readable bytes, or the length must be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_step(
    handle: *mut c_void,
    inputs_ptr: *const u8,
    inputs_len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let found = unsafe { session(handle) };
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(inputs_ptr, inputs_len) };

    found.map_or(NO_SESSION, |active| active.step(bytes))
}

/// Returns the input block layout version the module reads ([`crate::input_block::LAYOUT_VERSION`]); the shell checks
/// it when a session opens (ADR 0029).
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_sim_inputs_layout() -> u32 {
    crate::input_block::LAYOUT_VERSION
}

/// Returns the address of the session's input block (`capacity` records of 32 bytes), or null for a null handle. The
/// address stays the same for the session's life; the shell writes records there just before a `*_step_inputs` call.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_inputs_ptr(handle: *mut c_void) -> *mut u8 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(core::ptr::null_mut(), |found| {
        found.input_block().as_mut_ptr()
    })
}

/// Returns how many records the input block holds, or 0 for a null handle or a session that never started.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_inputs_capacity(handle: *mut c_void) -> usize {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0, |found| {
        found.input_block().len() / crate::input_block::RECORD_BYTES
    })
}

/// Advances the match one tick, like [`botzin_sim_step`], with the first `count` records of the session's input block
/// (ADR 0029) as the inputs of `tick`, which must be `botzin_sim_tick + 1`. Returns 0, or 6 inputs (a record does not
/// decode, or `count` is over the capacity), 7 tick, 9 no session, 12 a rollback session.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_step_inputs(
    handle: *mut c_void,
    tick: u32,
    count: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |active| active.step_inputs(tick, count))
}

/// Queues a debug command for after the next tick: `ptr` addresses `len` bytes of JSON (`DebugCommand`, T-183). Dev and debug only:
/// the shell sends it from the debug console commands, which a production build does not contain. Only a match whose setup
/// is `"type": "sandbox"` takes it (checked before the command is parsed); a rollback sandbox applies it on both peers
/// after the same tick. Returns 0, 6 for a command that does not parse, 9 no session, 12 a normal networked match, 15 a
/// normal local match, 17 a rollback sandbox that cannot queue it.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`]; the pointer must address `len` readable bytes, or the
/// length must be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_debug(handle: *mut c_void, ptr: *const u8, len: usize) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let found = unsafe { session(handle) };
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(ptr, len) };

    found.map_or(NO_SESSION, |active| active.debug_command(bytes))
}

/// Reads the latest sandbox command result after its tick. Field 0 is the number processed (zero before the
/// first), field 1 points to the UTF-8 refusal, and field 2 is its byte count (zero for success). A rollback
/// sandbox counts this peer's own commands once their tick is confirmed.
/// The caller copies the refusal before the next step or free. Unknown fields and missing sessions return zero.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_debug_outcome(handle: *mut c_void, field: u32) -> usize {
    // SAFETY: forwarded from this function's contract.
    let Some(run) = unsafe { session(handle) }.and_then(|active| active.run.as_ref()) else {
        return 0;
    };
    let (done, refusal) = run
        .net
        .as_ref()
        .map_or((run.debug_log.len(), run.debug_refusal.as_str()), |net| {
            (net.commands_done(), net.command_refusal())
        });
    match field {
        0 => done,
        1 if !refusal.is_empty() => refusal.as_ptr().expose_provenance(),
        2 => refusal.len(),
        _ => 0,
    }
}

/// Writes the snapshot of the latest tick with the tick fraction `alpha` (`0..1`, clamped), to be read through
/// [`botzin_sim_snapshot_ptr`] and [`botzin_sim_snapshot_len`] before the next call that allocates. The tail
/// (HUD and events) is written once per tick; later snapshots of the same tick carry a tail length of 0.
/// Returns 0, or 8 write, 9 no session.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_snapshot(handle: *mut c_void, alpha: f32) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |active| active.snapshot(alpha))
}

/// Returns the address of the last snapshot's bytes, or null for a null handle.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_snapshot_ptr(handle: *mut c_void) -> *const u8 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(core::ptr::null(), |found| found.snapshot_bytes().as_ptr())
}

/// Returns the length of the last snapshot's bytes, or 0 for a null handle.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_snapshot_len(handle: *mut c_void) -> usize {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0, |found| found.snapshot_bytes().len())
}

/// Writes the frame of the latest tick with the tick fraction `alpha` (`0..1`, clamped; [`crate::frame`], T-165): the
/// snapshot's header and entity table, and its HUD, events and cancellations as fixed records, written once per tick
/// like [`botzin_sim_snapshot`]'s tail. Read it through [`botzin_sim_frame_ptr`] and [`botzin_sim_frame_len`]; its
/// address stays the same from frame to frame unless it outgrows its buffer. A session uses either this export or
/// [`botzin_sim_snapshot`]: both hand out the same pending events. Returns 0, or 8 write, 9 no session.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_frame(handle: *mut c_void, alpha: f32) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |active| active.frame(alpha))
}

/// Returns the address of the tick fraction cell (one `f64`) of [`botzin_sim_frame_at`], or null for a null handle or a
/// failed session. Valid until the session is freed (T-400: no double crosses the call).
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_frame_alpha_ptr(handle: *mut c_void) -> *mut f64 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(core::ptr::null_mut(), Session::frame_alpha_ptr)
}

/// [`botzin_sim_frame`] with the tick fraction read from the cell at [`botzin_sim_frame_alpha_ptr`] (an `f64` rounded to
/// `f32`): the same frame bytes for the same tick and fraction. Returns 0, or 8 write, 9 no session.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_frame_at(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, Session::frame_at_cell)
}

/// Returns the address of the last frame's bytes, or null for a null handle.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_frame_ptr(handle: *mut c_void) -> *const u8 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(core::ptr::null(), |found| found.frame_bytes().as_ptr())
}

/// Returns the length of the last frame's bytes, or 0 for a null handle.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_frame_len(handle: *mut c_void) -> usize {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0, |found| found.frame_bytes().len())
}

/// Returns the latest simulated tick, or 0 for a null or failed session.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_tick(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0, |found| found.state().map_or(0, |state| state.tick))
}

/// Traces the trajectory aid (`GuiTrajectoryHud`, T-156) for the turn client's bot and returns the number of samples
/// (0 when it draws nothing); read them with [`botzin_sim_trajectory_ptr`]. Read-only: it changes no match state.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_trajectory(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0, |found| u32::try_from(found.trajectory()).unwrap_or(0))
}

/// The address of the samples [`botzin_sim_trajectory`] wrote (`x, y, z, fraction, dx, dy, dz, 0` per sample), or null
/// for a null handle.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_trajectory_ptr(handle: *mut c_void) -> *const f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(core::ptr::null(), |found| {
        found.trajectory_samples().as_ptr()
    })
}

/// The number of floats [`botzin_sim_replicas_ptr`] points at: [`crate::replicator::REPLICA_FLOATS`] per replicated shape
/// of the map's `fxShapeReplicator`s, as every client places them (T-230), or 0.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_replicas_len(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0, |found| {
        u32::try_from(found.replicas().len()).unwrap_or(0)
    })
}

/// The address of the replicated shapes (per shape: the replicator's index, the 3 x 4 object-to-world matrix row by row,
/// the scale, a zero), or null for a null handle. Valid until the session is freed.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_replicas_ptr(handle: *mut c_void) -> *const f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(core::ptr::null(), |found| found.replicas().as_ptr())
}

/// The address of the end record the last [`botzin_sim_trajectory`] wrote (8 floats: `hit` 1 or 0, the hit point, the
/// surface normal, 0: the aid's end marker, T-172), or null for a null handle.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_trajectory_end_ptr(handle: *mut c_void) -> *const f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(core::ptr::null(), |found| found.trajectory_end().as_ptr())
}

/// Returns the milliseconds per tick of the content (`ruleset.tickMs`), or 0 for a failed session.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_tick_ms(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0, |found| found.tick_ms())
}

/// The camera's pull-in ray (T-151, `ShapeBase::getCameraTransform` at `bin:0x4bcc30`): the fraction `t` (`0..=1`)
/// of the segment `(x0, y0, z0) -> (x1, y1, z1)` in Torque coordinates at the first terrain or static surface, or
/// `-1` for a miss, a null handle or a failed session. It reads the world and changes nothing.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_cast_ray(
    handle: *mut c_void,
    x0: f32,
    y0: f32,
    z0: f32,
    x1: f32,
    y1: f32,
    z1: f32,
) -> f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(-1.0, |found| found.cast_ray([x0, y0, z0], [x1, y1, z1]))
}

/// The address of the session's ray block (`CAST_BLOCK_FLOATS` floats), or null for a null handle or a failed session. Valid
/// until the session is freed; the shell writes the segment into floats 0 to 5, calls [`botzin_sim_cast_ray_into`], and reads
/// `t` from float 6 and the normal from floats 7 to 9 (T-340: no double crosses the call).
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_cast_block_ptr(handle: *mut c_void) -> *mut f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(core::ptr::null_mut(), Session::cast_block_ptr)
}

/// Casts the segment in the ray block and writes the result into it: `t` (`-1` for a miss) in float 6 and the unit normal
/// (zeros for a miss) in floats 7 to 9. `terrain_only` 0 casts over the terrain and statics like [`botzin_sim_cast_ray`],
/// any other value over the terrain alone like [`botzin_sim_cast_terrain_ray`]. Does nothing for a null handle.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_cast_ray_into(handle: *mut c_void, terrain_only: u32) {
    // SAFETY: forwarded from this function's contract.
    if let Some(found) = unsafe { session(handle) } {
        found.cast_ray_block(terrain_only);
    }
}

/// One component of the unit normal at the surface [`botzin_sim_cast_ray`] hits for the same segment: `axis` 0 is
/// `x`, 1 is `y`, 2 is `z`; `0` for a miss, another axis, a null handle or a failed session (T-151: the pull-in
/// adjustment reads `-dot(vec, normal)`).
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_cast_ray_normal(
    handle: *mut c_void,
    x0: f32,
    y0: f32,
    z0: f32,
    x1: f32,
    y1: f32,
    z1: f32,
    axis: u32,
) -> f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0.0, |found| {
        found.cast_ray_normal([x0, y0, z0], [x1, y1, z1], axis)
    })
}

/// The footprint's ray (T-185, `Player::updateActionThread` at `bin:0x4a4ff0`): like [`botzin_sim_cast_ray`] but over the
/// terrain alone, the only surface a print is left on (`TerrainObjectType`, `player.cc:2138`). `-1` for a miss, a null handle
/// or a failed session. It reads the world and changes nothing.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_cast_terrain_ray(
    handle: *mut c_void,
    x0: f32,
    y0: f32,
    z0: f32,
    x1: f32,
    y1: f32,
    z1: f32,
) -> f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(-1.0, |found| {
        found.cast_terrain_ray([x0, y0, z0], [x1, y1, z1])
    })
}

/// One component of the unit normal at the terrain surface [`botzin_sim_cast_terrain_ray`] hits for the same segment:
/// `axis` 0 is `x`, 1 is `y`, 2 is `z`; `0` for a miss, another axis, a null handle or a failed session.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_cast_terrain_ray_normal(
    handle: *mut c_void,
    x0: f32,
    y0: f32,
    z0: f32,
    x1: f32,
    y1: f32,
    z1: f32,
    axis: u32,
) -> f32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0.0, |found| {
        found.cast_terrain_ray_normal([x0, y0, z0], [x1, y1, z1], axis)
    })
}

/// The desync hash of the latest state (`botzin-sim` `state_hash`, FNV-1a 64 over the canonical walk of the
/// match state), the value peers compare at a checkpoint and a re-simulator compares with a replay's chunks
/// (ADR 0020). 0 for a null handle or a failed session. WebAssembly returns it as an `i64` (a `BigInt` in
/// JavaScript).
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_state_hash(handle: *mut c_void) -> u64 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0, |found| found.state_hash())
}

/// Removes client `client` from a re-simulated match right after the tick just stepped, as a rollback session does for
/// an agreed departure (a replay's `departures`, T-528; ADR 0062). Returns 0, or 7 the leave failed (or `client` is
/// not a client id), 9 no session, 12 a rollback session (which applies its own departures).
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_replay_leave(handle: *mut c_void, client: u32) -> u32 {
    let Ok(client) = u8::try_from(client) else {
        return TICK;
    };

    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |found| found.replay_leave(client))
}

/// Starts a rollback session: [`botzin_sim_create`]'s three documents plus the client id this peer plays. The
/// setup must have exactly two clients; a `"type": "sandbox"` setup starts a sandbox session whose debug commands both
/// peers apply. Returns the handle (never null); check [`botzin_sim_error`] (13: the setup cannot run a rollback
/// session).
///
/// # Safety
/// Each pointer must address its length of readable bytes (buffers from [`botzin_sim_alloc`] the shell filled),
/// or the length must be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_create(
    content_ptr: *const u8,
    content_len: usize,
    terrain_ptr: *const u8,
    terrain_len: usize,
    setup_ptr: *const u8,
    setup_len: usize,
    local_client: u32,
) -> *mut c_void {
    // SAFETY: forwarded from this function's contract.
    let content = unsafe { input(content_ptr, content_len) };
    // SAFETY: forwarded from this function's contract.
    let terrain = unsafe { input(terrain_ptr, terrain_len) };
    // SAFETY: forwarded from this function's contract.
    let setup = unsafe { input(setup_ptr, setup_len) };
    let created = match u8::try_from(local_client) {
        Ok(local) => Session::create_net(content, terrain, setup, local),
        Err(_) => Session {
            error: NET_SETUP,
            run: None,
        },
    };

    Box::into_raw(Box::new(created)).cast::<c_void>()
}

/// [`botzin_net_create`] with the blob of the original DTS files of the map's statics
/// ([`botzin_sim_create_with_shapes`]). Both peers must pass the same shapes. Error code 14 when the blob is
/// refused.
///
/// # Safety
/// Each pointer must address its length of readable bytes (buffers from [`botzin_sim_alloc`] the shell filled),
/// or the length must be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_create_with_shapes(
    content_ptr: *const u8,
    content_len: usize,
    terrain_ptr: *const u8,
    terrain_len: usize,
    setup_ptr: *const u8,
    setup_len: usize,
    shapes_ptr: *const u8,
    shapes_len: usize,
    local_client: u32,
) -> *mut c_void {
    // SAFETY: forwarded from this function's contract.
    let content = unsafe { input(content_ptr, content_len) };
    // SAFETY: forwarded from this function's contract.
    let terrain = unsafe { input(terrain_ptr, terrain_len) };
    // SAFETY: forwarded from this function's contract.
    let setup = unsafe { input(setup_ptr, setup_len) };
    // SAFETY: forwarded from this function's contract.
    let shapes = unsafe { input(shapes_ptr, shapes_len) };
    let created = match u8::try_from(local_client) {
        Ok(local) => Session::create_net_with_shapes(content, terrain, setup, shapes, local),
        Err(_) => Session {
            error: NET_SETUP,
            run: None,
        },
    };

    Box::into_raw(Box::new(created)).cast::<c_void>()
}

/// Simulates one tick of a rollback session. `inputs_len` 0 means neutral input; otherwise the bytes are one
/// `MessagePack` `TickInputs` holding the local client's input (its tick label is ignored: the session stamps the
/// tick itself). `now_ms` is the shell's monotonic clock, used only by the delay controller. Returns 0 when a tick
/// ran, 10 when the session cannot advance yet (call again after more messages), or 6 inputs, 7 tick, 9 no session,
/// 12 not a rollback session.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`]; the pointer must address `inputs_len`
/// readable bytes, or the length must be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_step(
    handle: *mut c_void,
    now_ms: u32,
    inputs_ptr: *const u8,
    inputs_len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let found = unsafe { session(handle) };
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(inputs_ptr, inputs_len) };

    found.map_or(NO_SESSION, |active| active.net_step(now_ms, bytes))
}

/// Runs one rollback step like [`botzin_net_step`], with the first `count` records of the session's input block
/// (ADR 0029): the local client's record is the sample, or the neutral input when no record is the local client's.
/// Returns 0, 10 (stalled), or 6 inputs, 7 tick, 9 no session, 12 not a rollback session.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_step_inputs(
    handle: *mut c_void,
    now_ms: u32,
    count: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |active| active.net_step_inputs(now_ms, count))
}

/// Returns 1 when the next [`botzin_net_step`] would run a tick, 0 when it would stall (the rollback window is
/// full, or the limit is reached) or the handle is not a rollback session. The shell asks
/// before it samples input. A full window is noted as a stall for the delay controller (ADR 0010).
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_ready(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0, |found| u32::from(found.net_ready()))
}

/// Hands the session one message the other peer sent (the bytes [`botzin_net_outgoing`] wrote on its side).
/// Returns 0, or 11 when the message was malformed and dropped, 7 on a failed rollback, 9 no session, 12 not a
/// rollback session.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`]; the pointer must address `len` readable
/// bytes, or the length must be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_receive(
    handle: *mut c_void,
    now_ms: u32,
    ptr: *const u8,
    len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let found = unsafe { session(handle) };
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(ptr, len) };

    found.map_or(NO_SESSION, |active| active.net_receive(now_ms, bytes))
}

/// Prepares the message to send to the other peer now, to be read through [`botzin_net_outgoing_ptr`] and
/// [`botzin_net_outgoing_len`] (length 0: nothing to send). Call it after every step, and at least every few
/// milliseconds while stalled. Returns 0, or 9 no session, 12 not a rollback session.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_outgoing(handle: *mut c_void, now_ms: u32) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |active| active.net_outgoing(now_ms))
}

/// Receives a frame from a transport-authenticated match slot.
///
/// # Safety
/// The handle must be null or live and the input must address `len` readable bytes.
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_receive_from(
    handle: *mut c_void,
    now_ms: u32,
    ptr: *const u8,
    len: usize,
    peer: u8,
) -> u32 {
    // SAFETY: both pointers follow the caller's contract.
    let active = unsafe { session(handle) };
    // SAFETY: the caller supplied the byte range to this entry point.
    let bytes = unsafe { input(ptr, len) };
    active
        .and_then(|s| s.run.as_mut())
        .map_or(NO_SESSION, |run| run.net_receive(Some(peer), now_ms, bytes))
}

/// Prepares the next frame for the named receiver.
///
/// # Safety
/// The handle must be null or live.
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_outgoing_to(handle: *mut c_void, now_ms: u32, peer: u8) -> u32 {
    // SAFETY: the caller owns this live handle.
    unsafe { session(handle) }
        .and_then(|s| s.run.as_mut())
        .map_or(NO_SESSION, |run| run.net_outgoing(Some(peer), now_ms))
}

/// Drops the named match slot from the live input set.
///
/// # Safety
/// The handle must be null or live.
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_departed(handle: *mut c_void, peer: u8) -> u32 {
    // SAFETY: the caller owns this live handle.
    unsafe { session(handle) }.map_or(NO_SESSION, |s| s.net_departed(Some(peer)))
}

/// Prepares the hand-over for client `peer`, which joined again (see [`Session::net_export_resume_to`]), to be read
/// through [`botzin_net_outgoing_ptr`] and [`botzin_net_outgoing_len`]. Returns 0, or 9 no session, 12 not a rollback
/// session, 13 an unknown client or one that left.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_export_resume_to(handle: *mut c_void, peer: u8) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |s| s.net_export_resume_to(Some(peer)))
}

/// Prepares this seat's departure (see [`Session::net_farewell`]), at most
/// [`crate::net::session::FAREWELL_MAX_BYTES`], to be read through [`botzin_net_outgoing_ptr`] and
/// [`botzin_net_outgoing_len`]. Returns 0, or 9, 11, 12.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_farewell(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, Session::net_farewell)
}

/// Merges another seat's departure (see [`Session::net_receive_departure`]). Returns 0, or 7, 9, 11, 12, 13.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`]; the pointer must address `len` readable
/// bytes, or the length must be zero.
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_receive_departure(
    handle: *mut c_void,
    ptr: *const u8,
    len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let found = unsafe { session(handle) };
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(ptr, len) };

    found.map_or(NO_SESSION, |active| active.net_receive_departure(bytes))
}

/// Records that client `peer` left after its stamped tick `last` (see [`Session::net_depart_at`]). Returns 0, or 7,
/// 9, 12, 13.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_depart_at(handle: *mut c_void, peer: u8, last: u32) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |s| s.net_depart_at(peer, last))
}

/// Writes the agreed departures and returns their number of `u32` words (two per departure: client, last tick),
/// readable at [`botzin_net_words_ptr`] with `which` 2.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_departures(handle: *mut c_void) -> usize {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0, |found| found.net_departures().len())
}

/// Prepares the hand-over for the other peer, whose page reloaded (see [`Session::net_export_resume`]), to be read
/// through [`botzin_net_outgoing_ptr`] and [`botzin_net_outgoing_len`]. Returns 0, or 9 no session, 12 not a rollback
/// session, 13 a match that cannot be handed over.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_export_resume(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, Session::net_export_resume)
}

/// Prepares this peer's durable checkpoint (see [`Session::net_checkpoint`]), to be read through
/// [`botzin_net_outgoing_ptr`] and [`botzin_net_outgoing_len`]. Returns 0, or 9 no session, 12 not a rollback
/// session, 13 a match that cannot be resumed.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_checkpoint(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, Session::net_checkpoint)
}

/// Merges a hand-over into an observer run (a local session that has not ticked; it becomes the observer) and simulates
/// every tick that makes final; see [`Session::spectator_resume`]. Returns 0, or 9 no session, 11 malformed, 12 not an
/// observer, 13 refused, 7 a failed tick.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`]; the pointer must address `len` readable bytes, or
/// the length must be zero.
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_spectator_resume(
    handle: *mut c_void,
    ptr: *const u8,
    len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let found = unsafe { session(handle) };
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(ptr, len) };

    found.map_or(NO_SESSION, |active| active.spectator_resume(bytes))
}

/// Hands an observer run the regular message of player `seat` (255: infer it from the frames); see
/// [`Session::spectator_receive`]. Returns 0, or 9 no
/// session, 11 malformed, 12 not an observer, 13 an unknown seat, 7 a failed tick.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`]; the pointer must address `len` readable bytes, or
/// the length must be zero.
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_spectator_receive(
    handle: *mut c_void,
    seat: u8,
    now_ms: u32,
    ptr: *const u8,
    len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let found = unsafe { session(handle) };
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(ptr, len) };

    found.map_or(NO_SESSION, |active| {
        active.spectator_receive(seat, now_ms, bytes)
    })
}

/// Hands an observer run the departure of a seat; see [`Session::spectator_departure`]. Returns 0, or 9 no session, 11
/// malformed, 12 not an observer, 13 refused, 7 a failed tick.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`]; the pointer must address `len` readable bytes, or
/// the length must be zero.
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_spectator_departure(
    handle: *mut c_void,
    ptr: *const u8,
    len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let found = unsafe { session(handle) };
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(ptr, len) };

    found.map_or(NO_SESSION, |active| active.spectator_departure(bytes))
}

/// Prepares the run's hand-over (a rollback session's checkpoint, or a local run's history), read through
/// [`botzin_net_outgoing_ptr`] and [`botzin_net_outgoing_len`]. Returns 0, or 9 no session, 13 it does not encode.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_spectator_export_resume(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, Session::spectator_export_resume)
}

/// Prepares the regular message seat `seat` of a local run would send for the ticks after `since`, read through
/// [`botzin_net_outgoing_ptr`] and [`botzin_net_outgoing_len`] (length 0: nothing is newer). Returns 0, or 9 no session,
/// 12 a rollback session, 13 an unknown seat.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`].
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_spectator_export_frames(
    handle: *mut c_void,
    seat: u8,
    since: u32,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |active| {
        active.spectator_export_frames(seat, since)
    })
}

/// Merges a hand-over or this peer's own checkpoint into the rollback session (see [`Session::net_resume`]).
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`]; the pointer must address `len` readable
/// bytes, or the length must be zero.
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_resume(handle: *mut c_void, ptr: *const u8, len: usize) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let found = unsafe { session(handle) };
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(ptr, len) };

    found.map_or(NO_SESSION, |active| active.net_resume(bytes))
}

/// Last gap-free input tick received from the named seat before it went away.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_peer_contiguous(handle: *mut c_void, peer: u8) -> u32 {
    // SAFETY: the caller supplies the live handle.
    unsafe { session(handle) }
        .and_then(|active| active.net())
        .map_or(0, |net| net.peer_contiguous(peer))
}

/// Restores surviving local input stamps from this device's prior session after host synchronization.
///
/// # Safety
/// The same handle and byte-slice requirements as [`botzin_net_resume`] apply.
#[expect(unsafe_code, reason = "stable WASM boundary")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_restore_local_tail(
    handle: *mut c_void,
    ptr: *const u8,
    len: usize,
) -> u32 {
    // SAFETY: the caller supplies the live handle.
    let active = unsafe { session(handle) };
    // SAFETY: the caller supplies the readable checkpoint bytes.
    let bytes = unsafe { input(ptr, len) };
    active.map_or(NO_SESSION, |run| {
        run.with_net_env(|net, _| net.restore_local_tail(bytes))
    })
}

/// Returns the address of the prepared message, or null for a null handle.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_outgoing_ptr(handle: *mut c_void) -> *const u8 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(core::ptr::null(), |found| found.outgoing_bytes().as_ptr())
}

/// Returns the length of the prepared message, 0 when there is nothing to send.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_outgoing_len(handle: *mut c_void) -> usize {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0, |found| found.outgoing_bytes().len())
}

/// Writes the counters and returns their number of `u32` words, readable at [`botzin_net_words_ptr`]: `tick`,
/// `confirmedTick`, `delay`, `rollbacks`, `resimulated`, `maxDepth`, `stalls`, `predicted`, `received`, `rejected`,
/// `delayChanges`, `maxDelay`, `desyncTick` (0 when the peers never disagreed).
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_stats(handle: *mut c_void) -> usize {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0, |found| found.net_stats().len())
}

/// Writes the confirmed-tick hashes from `from_tick` on and returns their number of `u32` words (three per tick:
/// tick, hash low half, hash high half), readable at [`botzin_net_words_ptr`].
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_hashes(handle: *mut c_void, from_tick: u32) -> usize {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0, |found| found.net_hashes(from_tick).len())
}

/// Returns the address of the words the last [`botzin_net_stats`] or [`botzin_net_hashes`] call wrote.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`]; `which` is 0 for the counters, 1 for the
/// hashes and 2 for the departures.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_words_ptr(handle: *mut c_void, which: u32) -> *const u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(core::ptr::null(), |found| {
        found
            .run
            .as_ref()
            .map_or(core::ptr::null(), |run| match which {
                0 => run.stats_words.as_ptr(),
                1 => run.hash_words.as_ptr(),
                _ => run.departure_words.as_ptr(),
            })
    })
}

/// Stops the rollback session from simulating beyond `tick` (0 lifts the limit): a pause that keeps messages
/// flowing, so both peers can settle on the same confirmed tick. Returns 0, or 12 not a rollback session.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_set_limit(handle: *mut c_void, tick: u32) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, |active| active.net_set_limit(tick))
}

/// Tells the session the other peer left; its missing inputs are neutral from now on. Returns 0, or 7, 9, 12.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_net_create`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_net_peer_left(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(NO_SESSION, Session::net_peer_left)
}

/// Releases a handle from [`botzin_sim_create`].
///
/// # Safety
/// `handle` must be null or a live handle that is not used afterwards.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_free(handle: *mut c_void) {
    if handle.is_null() {
        return;
    }
    // SAFETY: the caller passes a handle made by `botzin_sim_create`, which is a boxed `Session`.
    drop(unsafe { Box::from_raw(handle.cast::<Session>()) });
}

/// Error code of the `botzin_lightning_*` exports: the parameter block is short or not positive (see
/// `lightning::Rule::from_le_bytes`).
const LIGHTNING_PARAMS: u32 = 1;
/// Error code of the `botzin_lightning_*` exports: the output buffer is too small.
const LIGHTNING_OUTPUT: u32 = 2;

/// Borrows `len` writable bytes at `ptr`, or an empty slice for a null pointer or a zero length.
///
/// # Safety
/// `ptr` must point to `len` writable bytes that nothing else uses meanwhile, or `len` must be zero.
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: it rebuilds a slice from the shell's pointer"
)]
unsafe fn output<'a>(ptr: *mut u8, len: usize) -> &'a mut [u8] {
    if ptr.is_null() || len == 0 {
        return &mut [];
    }
    // SAFETY: the caller guarantees `ptr` addresses `len` writable bytes and it is non-null here.
    unsafe { core::slice::from_raw_parts_mut(ptr, len) }
}

/// The match seed from the two halves the shell passes.
const fn lightning_seed(low: u32, high: u32) -> [u32; 2] {
    [low, high]
}

/// How many `Lightning` strikes have fired after `ticks` server ticks at `strikes_per_minute` (`lightning::strikes_by_tick`,
/// the closed form of `Lightning::processTick`'s clock, `bin:0x504a20`). A pure function: it reads no session.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_lightning_strikes_by_tick(strikes_per_minute: u32, ticks: u32) -> u32 {
    crate::lightning::strikes_by_tick(strikes_per_minute, ticks)
}

/// The age in seconds at which a strike is removed (`Strike::deathAge`, `bin:0x72f31c`).
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_lightning_death_age() -> f32 {
    crate::lightning::STRIKE_DEATH_AGE
}

/// One number of the bot strike `index` ends on (`lightning::pick_bot_target`, T-235) for the session's latest state:
/// `axis` 0 is 1 when a bot is struck and 0 when none is, 1, 2 and 3 are the target centre's x, y and z (0 for no
/// target). `params_ptr` is the parameter block of `lightning::Rule::from_le_bytes`. It reads the state and the world and
/// changes neither; a strike is presentation (INV-NET-002), and every peer's state at the strike's tick gives the same
/// answer. `0` for a null handle, a failed session, a bad block or another axis.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`]; `params_ptr` must address
/// `params_len` readable bytes, or the length must be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_lightning_target(
    handle: *mut c_void,
    params_ptr: *const u8,
    params_len: usize,
    seed_low: u32,
    seed_high: u32,
    index: u32,
    axis: u32,
) -> f32 {
    // SAFETY: forwarded from this function's contract.
    let params = unsafe { input(params_ptr, params_len) };
    let Some(rule) = crate::lightning::Rule::from_le_bytes(params) else {
        return 0.0;
    };
    // SAFETY: forwarded from this function's contract.
    let Some(found) = (unsafe { session(handle) }) else {
        return 0.0;
    };
    let target = found.lightning_target(&rule, lightning_seed(seed_low, seed_high), index);

    match (axis, target) {
        (0, Some(_)) => 1.0,
        (1, Some(center)) => center[0],
        (2, Some(center)) => center[1],
        (3, Some(center)) => center[2],
        _ => 0.0,
    }
}

/// Writes where strike `index` goes (`lightning::strike_geometry`) as eight little-endian `f32` at `out_ptr`: the
/// server's point (x, y), the client's point (x, y), the ray's top and bottom `z`, the two ten-bit units. `params_ptr`
/// is the parameter block of `lightning::Rule::from_le_bytes` (`20 * 4` bytes). Returns 0, or 1 for a bad block, 2 for
/// an output under 32 bytes.
///
/// # Safety
/// Each pointer must address its length of readable (`params_ptr`) or writable (`out_ptr`) bytes, or the length must
/// be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_lightning_strike(
    params_ptr: *const u8,
    params_len: usize,
    seed_low: u32,
    seed_high: u32,
    index: u32,
    out_ptr: *mut u8,
    out_len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let params = unsafe { input(params_ptr, params_len) };
    // SAFETY: forwarded from this function's contract.
    let out = unsafe { output(out_ptr, out_len) };
    let Some(rule) = crate::lightning::Rule::from_le_bytes(params) else {
        return LIGHTNING_PARAMS;
    };
    let geometry =
        crate::lightning::strike_geometry(lightning_seed(seed_low, seed_high), index, &rule);

    if crate::lightning::write_floats(out, &geometry) {
        0
    } else {
        LIGHTNING_OUTPUT
    }
}

/// Writes the thunder of strike `index` (`lightning::thunder_for`, `lightning::thunder_pick`) as three little-endian
/// `f32` at `out_ptr`: 0 when it plays at once or 1 when it plays after the delay, the delay in seconds, and the index of
/// the sound among `sounds` (`randI(0, numThunders - 1)`). Returns 0, or 2 for an output under 12 bytes.
///
/// # Safety
/// `out_ptr` must address `out_len` writable bytes, or the length must be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_lightning_thunder(
    seed_low: u32,
    seed_high: u32,
    index: u32,
    camera_x: f32,
    camera_y: f32,
    strike_x: f32,
    strike_y: f32,
    sounds: u32,
    out_ptr: *mut u8,
    out_len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let out = unsafe { output(out_ptr, out_len) };
    let (after, seconds) =
        match crate::lightning::thunder_for([camera_x, camera_y], [strike_x, strike_y]) {
            crate::lightning::Thunder::Now => (0.0_f32, 0.0_f32),
            crate::lightning::Thunder::After(seconds) => (1.0_f32, seconds),
        };
    let sound = crate::lightning::thunder_pick(
        lightning_seed(seed_low, seed_high),
        index,
        usize::try_from(sounds).unwrap_or(0),
    );
    #[expect(
        clippy::cast_precision_loss,
        reason = "a sound index of at most a few is exact"
    )]
    let sound = sound as f32;

    if crate::lightning::write_floats(out, &[after, seconds, sound]) {
        0
    } else {
        LIGHTNING_OUTPUT
    }
}

/// Writes the bolt segments of strike `index`, `age` seconds old, ending at `(end_x, end_y, end_z)`
/// (`lightning::emit_strike`) into `out_ptr` as 80-byte records, and returns how many fit and were written; a bad
/// parameter block writes nothing and returns 0.
///
/// # Safety
/// Each pointer must address its length of readable (`params_ptr`) or writable (`out_ptr`) bytes, or the length must
/// be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_lightning_emit(
    params_ptr: *const u8,
    params_len: usize,
    seed_low: u32,
    seed_high: u32,
    index: u32,
    age: f32,
    end_x: f32,
    end_y: f32,
    end_z: f32,
    out_ptr: *mut u8,
    out_len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let params = unsafe { input(params_ptr, params_len) };
    // SAFETY: forwarded from this function's contract.
    let out = unsafe { output(out_ptr, out_len) };
    let Some(rule) = crate::lightning::Rule::from_le_bytes(params) else {
        return 0;
    };
    let count = crate::lightning::emit_strike(
        lightning_seed(seed_low, seed_high),
        index,
        age,
        &rule,
        [end_x, end_y, end_z],
        out,
    );

    u32::try_from(count).unwrap_or(u32::MAX)
}

/// The byte length of the CPU seats' rolled loadouts ([`botzin_sim_cpu_loadouts_ptr`]), 0 for a null or failed handle.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
// spec: docs/specs/game/cpu-players.md#loadout
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_cpu_loadouts_len(handle: *mut c_void) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(0, |found| {
        u32::try_from(found.cpu_loadouts().len()).unwrap_or(0)
    })
}

/// The address of the CPU seats' rolled loadouts: UTF-8 JSON, one `{clientId, difficulty, botDef, items, attributes}`
/// per CPU seat in client order, written once at the start so the shell shows them in the warm-up stage (it never rolls
/// one itself). Null for a null handle; valid until the session is freed.
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`] or [`botzin_net_create`].
// spec: docs/specs/game/cpu-players.md#loadout
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_cpu_loadouts_ptr(handle: *mut c_void) -> *const u8 {
    // SAFETY: forwarded from this function's contract.
    unsafe { session(handle) }.map_or(core::ptr::null(), |found| found.cpu_loadouts().as_ptr())
}

/// Writes the default CPU tuning tables (the `cpu` lever group, `crate::cpu::tuning::Tables`: UTF-8 JSON
/// `{ "novice": {...}, "advanced": {...}, "pro": {...} }`) into this thread's buffer and returns its byte length;
/// [`botzin_sim_cpu_tuning_ptr`] addresses it until the next call. Read by the shell's debug lever group only
/// (INV-LEVERS-001); a production build never calls it.
// spec: docs/specs/game/cpu-players.md#difficulties
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_sim_cpu_tuning_len() -> u32 {
    u32::try_from(crate::cpu::tuning::write_json(
        &crate::cpu::tuning::DEFAULTS,
    ))
    .unwrap_or(0)
}

/// Writes the tuning tables of this session into the ABI's transient JSON buffer.
///
/// # Safety
/// The handle must be null or a live simulation session.
#[expect(unsafe_code, reason = "stable C ABI for the session handle")]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_cpu_tuning_session_len(handle: *mut c_void) -> u32 {
    // SAFETY: the caller supplies a live handle or null.
    let tables = unsafe { session(handle) }
        .and_then(|s| s.run.as_ref())
        .and_then(|run| run.tick_buffers.cpu_tuning.as_deref())
        .unwrap_or(&crate::cpu::tuning::DEFAULTS);
    u32::try_from(crate::cpu::tuning::write_json(tables)).unwrap_or(0)
}

/// The address of the buffer [`botzin_sim_cpu_tuning_len`] wrote.
// spec: docs/specs/game/cpu-players.md#difficulties
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_sim_cpu_tuning_ptr() -> *const u8 {
    crate::cpu::tuning::json_ptr()
}

/// Sets the CPU tuning tables (the `cpu` lever group's write, the JSON [`botzin_sim_cpu_tuning_len`] reads) for the
/// local match `handle`; with `len` 0 it restores the defaults. A lever never changes what a networked match reads
/// (INV-LEVERS-001), so a rollback session refuses it. Returns 0 when set, 9 for no session, 12 for a rollback
/// session, 1 when the bytes are not the tables' JSON, 2 when a value is out of its range (nothing is set then).
///
/// # Safety
/// `handle` must be null or a live handle from [`botzin_sim_create`]; the pointer must address `len` readable bytes, or
/// the length must be zero.
// spec: docs/specs/game/cpu-players.md#difficulties
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the shell (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_sim_cpu_tuning_set(
    handle: *mut c_void,
    ptr: *const u8,
    len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let Some(run) = unsafe { session(handle) }.and_then(|active| active.run.as_mut()) else {
        return NO_SESSION;
    };
    if run.net.is_some() {
        return WRONG_KIND;
    }
    // SAFETY: forwarded from this function's contract.
    let bytes = unsafe { input(ptr, len) };

    if bytes.is_empty() {
        run.tick_buffers.cpu_tuning = None;
        return 0;
    }
    match crate::cpu::tuning::parse(bytes) {
        Ok(tables) => {
            run.tick_buffers.cpu_tuning = Some(Box::new(tables));
            0
        }
        Err(crate::cpu::tuning::Refusal::Malformed) => CONTENT_JSON,
        Err(crate::cpu::tuning::Refusal::OutOfRange(_)) => CONTENT_INVALID,
    }
}
