//! Records a two-peer rollback match over a simulated lossy link and returns the T-134 replay each peer would
//! export. This is how the validator's tests and benchmarks get "the replays from B" without a browser. Two kinds
//! of peer play:
//!
//! - [`record`]: the in-process `Session`s of the sim crate, with the recorder on through
//!   `Session::net_start_replay` (the T-134 path itself);
//! - [`record_wasm`]: the shipped sim `.wasm` run by `wasmtime` (`WasmPeer`), as in the browser, with the same
//!   `botzin_sim::net::replay::Recorder` fed the confirmed inputs (taken from the frames the peers send) and hashes (the module's
//!   `botzin_net_hashes`). The native and the `.wasm` builds of the sim differ in the last bit of `sin`, `cos` and
//!   `acos`, so a replay for the `.wasm` validator must come from `.wasm` peers.

use std::collections::BTreeMap;

use botzin_game_schema::input::{ClientInput, TickInputs};
use botzin_game_schema::state::TurnPhase;
use botzin_input_codec::encode_tick_inputs;
use botzin_sim::ffi::Session;
use botzin_sim::net::message::decode_message;
use botzin_sim::net::replay::{ReplayHeader, ReplayLimits, ReplayVersions, neutral};
use botzin_sim::tick::active_client;
use botzin_validator::docs::sha256_hex;

use crate::docs::{Originals, encode_blob};

/// The setup document the browser builds on map `map_id` (`hotSeatSetup(mapId, seed)`,
/// `apps/game/src/scenes/match/sim/match-setup.ts`). For `world_1` it is byte for byte the document of the replays recorded before
/// the map became an argument (T-191).
#[must_use]
pub fn setup_json(map_id: &str, seed: [u32; 2]) -> String {
    format!(
        r#"{{"clients":[{{"botDef":"Bot01Shape","id":0,"isAdmin":true,"items":["SingleCannon"],"team":1}},{{"botDef":"Bot01Shape","id":1,"isAdmin":false,"items":["SingleCannon"],"team":2}}],"mapId":"{map_id}","seed":[{},{}],"settings":{{"playersPerClient":1,"turnTimeMs":15000,"windEnabled":true}}}}"#,
        seed[0], seed[1]
    )
}

/// What a recorded match produced.
#[derive(Debug)]
pub struct Recorded {
    /// Each peer's exported replay.
    pub replays: [Vec<u8>; 2],
    /// Each peer's confirmed state hash per tick, from tick 1.
    pub hashes: [Vec<u64>; 2],
    /// Messages sent over the link and how many it dropped.
    pub link: (u32, u32),
}

/// What the script needs to see of a peer's latest state.
#[derive(Clone, Copy, Debug)]
pub struct View {
    /// The latest (predicted) tick.
    pub tick: u32,
    /// A bot is aiming (the turn phase is active).
    pub aiming: bool,
    /// The client whose turn it is.
    pub turn_client: Option<u8>,
}

/// One rollback peer, whatever runs it.
pub trait Peer {
    /// Milliseconds per tick.
    fn tick_ms(&mut self) -> u32;
    /// Whether the next step would run a tick.
    fn ready(&mut self) -> bool;
    /// The latest state, as far as the script needs it.
    ///
    /// # Errors
    ///
    /// Why the state could not be read.
    fn view(&mut self) -> Result<View, String>;
    /// Steps tick `tick` with the local input; `false` when the peer stalled instead.
    ///
    /// # Errors
    ///
    /// Why the step failed.
    fn step(&mut self, now: u32, tick: u32, input: &ClientInput) -> Result<bool, String>;
    /// Hands over the other peer's message.
    ///
    /// # Errors
    ///
    /// Why the message was refused.
    fn receive(&mut self, now: u32, bytes: &[u8]) -> Result<(), String>;
    /// The message to send now (empty when there is none).
    ///
    /// # Errors
    ///
    /// Why it could not be prepared.
    fn outgoing(&mut self, now: u32) -> Result<Vec<u8>, String>;
    /// The latest confirmed tick.
    ///
    /// # Errors
    ///
    /// Why it could not be read.
    fn confirmed(&mut self) -> Result<u32, String>;
    /// Every confirmed hash from tick 1.
    ///
    /// # Errors
    ///
    /// Why they could not be read.
    fn hashes(&mut self) -> Result<Vec<u64>, String>;
}

/// An in-process peer.
struct NativePeer(Session);

impl Peer for NativePeer {
    /// The content's tick length.
    fn tick_ms(&mut self) -> u32 {
        self.0.tick_ms()
    }

    /// `Session::net_ready`.
    fn ready(&mut self) -> bool {
        self.0.net_ready()
    }

    /// From the session's state.
    fn view(&mut self) -> Result<View, String> {
        let state = self.0.state().ok_or("no state")?;

        Ok(View {
            tick: state.tick,
            aiming: state.turn.phase == TurnPhase::Active,
            turn_client: active_client(state),
        })
    }

    /// `Session::net_step`.
    fn step(&mut self, now: u32, tick: u32, input: &ClientInput) -> Result<bool, String> {
        let encoded = encode_tick_inputs(&TickInputs {
            tick,
            inputs: vec![*input],
        })
        .map_err(|error| error.to_string())?;

        match self.0.net_step(now, &encoded) {
            0 => Ok(true),
            10 => Ok(false),
            code => Err(format!("net_step returned {code}")),
        }
    }

    /// `Session::net_receive`.
    fn receive(&mut self, now: u32, bytes: &[u8]) -> Result<(), String> {
        match self.0.net_receive(now, bytes) {
            0 => Ok(()),
            code => Err(format!("net_receive returned {code}")),
        }
    }

    /// `Session::net_outgoing`.
    fn outgoing(&mut self, now: u32) -> Result<Vec<u8>, String> {
        match self.0.net_outgoing(now) {
            0 => Ok(self.0.outgoing_bytes().to_vec()),
            code => Err(format!("net_outgoing returned {code}")),
        }
    }

    /// From the net session.
    fn confirmed(&mut self) -> Result<u32, String> {
        self.0
            .net()
            .map(botzin_sim::net::NetSession::confirmed_tick)
            .ok_or_else(|| "no net session".to_owned())
    }

    /// From the net session's hash log.
    fn hashes(&mut self) -> Result<Vec<u64>, String> {
        self.0
            .net()
            .map(|net| net.hashes().iter().map(|(_, hash)| *hash).collect())
            .ok_or_else(|| "no net session".to_owned())
    }
}

/// The scripted player of the T-127 spike, after `createFireScript`: leaves its first own turn to the clock, then
/// on each own turn aims (every third turn walks first) and holds the trigger for ten ticks.
struct Script {
    /// The client.
    local: u8,
    /// Own turns seen.
    episodes: u32,
    /// Inside an own turn.
    in_active: bool,
    /// Ticks into the turn.
    k: u32,
    /// Shots fired.
    fired: u32,
    /// Equips tray slot 0 before firing, so the shots leave the barrel and the seat counts as having fired (the
    /// signed fixture, T-528); the T-135 fixtures keep the spike's script without it.
    equip: bool,
}

impl Script {
    /// A script for `local`.
    const fn new(local: u8, equip: bool) -> Self {
        Self {
            local,
            episodes: 0,
            in_active: false,
            k: 0,
            fired: 0,
            equip,
        }
    }

    /// The input for the next tick.
    fn next(&mut self, view: View) -> ClientInput {
        let mut input = neutral(self.local);

        if !view.aiming || view.turn_client != Some(self.local) {
            self.in_active = false;
            return input;
        }
        if !self.in_active {
            self.in_active = true;
            self.episodes += 1;
            self.k = 0;
        }
        let k = self.k;

        self.k += 1;
        if self.episodes <= 1 || self.fired >= 40 {
            return input;
        }
        let sign = if self.episodes.is_multiple_of(2) {
            1.0
        } else {
            -1.0
        };
        let (fire_from, special) = if self.episodes.is_multiple_of(3) {
            (60, true)
        } else {
            (0, false)
        };
        // With `equip`, tray slot 0 is equipped two ticks in and the trigger waits until the weapon is up.
        let fire_from = if self.equip {
            input.equip_slot = (k == 2).then_some(0);
            fire_from + 40
        } else {
            fire_from
        };

        if special && k < 8 {
            input.yaw = 0.015 * sign;
            input.pitch = -0.01;
        } else if special && (8..20).contains(&k) {
            input.axes = [0.0, 1.0, 0.0];
        } else if (fire_from..fire_from + 10).contains(&k) {
            input.fire = true;
        } else if k == fire_from + 10 {
            self.fired += 1;
        }
        input
    }
}

/// A deterministic generator for the simulated link.
struct Lcg(u64);

impl Lcg {
    /// The next 31 bits.
    fn next(&mut self) -> u32 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        u32::try_from(self.0 >> 33).unwrap_or(0)
    }
}

/// What a match between two peers left behind.
struct Played {
    /// Every (tick, client) input seen in a frame a peer sent.
    #[cfg_attr(
        target_arch = "wasm32",
        expect(dead_code, reason = "only the host-only `record_wasm` reads it")
    )]
    frames: BTreeMap<(u32, u8), ClientInput>,
    /// Messages sent and dropped.
    link: (u32, u32),
}

/// Plays `ticks` confirmed ticks between two peers over a link with 60 ms one way, up to 20 ms of jitter and 2 % loss;
/// `equip` selects the script that equips before firing.
fn play<P: Peer>(peers: &mut [P; 2], ticks: u32, equip: bool) -> Result<Played, String> {
    let tick_ms = peers.first_mut().map_or(0, Peer::tick_ms);
    let mut scripts = [Script::new(0, equip), Script::new(1, equip)];
    let mut queues: [Vec<(u32, Vec<u8>)>; 2] = [Vec::new(), Vec::new()];
    let mut accumulated = [0_u32; 2];
    let mut rng = Lcg(0x7135);
    let mut frames: BTreeMap<(u32, u8), ClientInput> = BTreeMap::new();
    let (mut sent, mut dropped) = (0_u32, 0_u32);
    let frame_ms = 16;
    let mut now = 0_u32;

    loop {
        now += frame_ms;
        for index in 0..2 {
            let Some(peer) = peers.get_mut(index) else {
                continue;
            };
            let queue = queues.get_mut(index).ok_or("queue")?;
            let (due, later): (Vec<_>, Vec<_>) = queue.drain(..).partition(|(at, _)| *at <= now);

            *queue = later;
            for (_, bytes) in due {
                peer.receive(now, &bytes)?;
            }
            let slot = accumulated.get_mut(index).ok_or("accumulator")?;

            *slot = (*slot + frame_ms).min(tick_ms * 8);
            while *slot >= tick_ms && peer.ready() {
                let view = peer.view()?;
                let input = scripts.get_mut(index).ok_or("script")?.next(view);

                let _stalled = !peer.step(now, view.tick + 1, &input)?;
                *slot -= tick_ms;
            }
            let bytes = peer.outgoing(now)?;

            if bytes.is_empty() {
                continue;
            }
            for frame in decode_message(&bytes)
                .map_err(|error| error.to_string())?
                .frames
            {
                for input in frame.inputs {
                    let _ = frames.entry((frame.tick, input.client_id)).or_insert(input);
                }
            }
            sent += 1;
            if rng.next() % 1000 < 20 {
                dropped += 1;
                continue;
            }
            let at = now + 60 + rng.next() % 21;

            queues.get_mut(1 - index).ok_or("queue")?.push((at, bytes));
        }
        let mut confirmed = u32::MAX;

        for peer in peers.iter_mut() {
            confirmed = confirmed.min(peer.confirmed()?);
        }
        if confirmed >= ticks {
            break;
        }
        if now > ticks.saturating_mul(tick_ms).saturating_mul(4) {
            return Err(format!(
                "the live run is not progressing (confirmed {confirmed})"
            ));
        }
    }
    Ok(Played {
        frames,
        link: (sent, dropped),
    })
}

/// The versions the fixture replays name: a development build uses `dev` for all three (versions.md, "When versions do
/// not fit"), and these replays are made by the tool, not by a released client.
// spec: docs/specs/release/versions.md#when-versions-do-not-fit
#[must_use]
pub fn fixture_versions() -> ReplayVersions {
    ReplayVersions {
        sim_release: "dev".to_owned(),
        client: "dev".to_owned(),
        assets: "dev".to_owned(),
    }
}

/// The header both recorders write.
fn header(
    originals: &Originals,
    map_id: &str,
    sim_build: &str,
    seed: [u32; 2],
    tick_ms: u32,
) -> ReplayHeader {
    ReplayHeader {
        sim_build: sim_build.to_owned(),
        content_sha256: sha256_hex(&originals.content),
        terrain_sha256: sha256_hex(&originals.terrain),
        shapes_sha256: sha256_hex(&encode_blob(&originals.shapes)),
        versions: fixture_versions(),
        setup: setup_json(map_id, seed),
        seed,
        tick_ms,
        // The T-135 fixtures are unsigned replays; signed ones are T-526's (the validator's `signed` outcome).
        seats: Vec::new(),
    }
}

/// Plays `ticks` confirmed ticks on map `map_id` between two in-process rollback peers, each recording through
/// `Session::net_start_replay`; `sim_build` is the id the header names.
///
/// # Errors
///
/// Why the match could not run: a session did not start, a step failed, or the run stopped progressing.
pub fn record(
    originals: &Originals,
    map_id: &str,
    sim_build: &str,
    seed: [u32; 2],
    ticks: u32,
) -> Result<Recorded, String> {
    let setup = setup_json(map_id, seed);
    let blob = encode_blob(&originals.shapes);
    let mut peers = [0_u8, 1].map(|id| {
        NativePeer(Session::create_net_with_shapes(
            &originals.content,
            &originals.terrain,
            setup.as_bytes(),
            &blob,
            id,
        ))
    });
    let limits = ReplayLimits {
        max_ticks: ticks,
        max_runs: 20_000,
    };

    for peer in &mut peers {
        if peer.0.error() != 0 {
            return Err(format!("net session creation failed ({})", peer.0.error()));
        }
        let tick_ms = peer.0.tick_ms();

        if peer.0.net_set_limit(ticks) != 0
            || peer
                .0
                .net_start_replay(header(originals, map_id, sim_build, seed, tick_ms), limits)
                != 0
        {
            return Err("net session refused its limit or recording".to_owned());
        }
    }
    let played = play(&mut peers, ticks, false)?;
    let take = usize::try_from(ticks).unwrap_or(0);
    let export = |peer: &NativePeer| {
        peer.0
            .net_export_replay(ticks, "limit")
            .ok_or_else(|| "the peer exported no replay".to_owned())
    };
    let [first, second] = &mut peers;
    let (hash_first, hash_second) = (first.hashes()?, second.hashes()?);

    Ok(Recorded {
        replays: [export(first)?, export(second)?],
        hashes: [
            hash_first.into_iter().take(take).collect(),
            hash_second.into_iter().take(take).collect(),
        ],
        link: played.link,
    })
}

/// Plays `ticks` confirmed ticks on map `map_id` between two peers that are the sim module `wasm` (as in the browser) and writes
/// the replay with a `botzin_sim::net::replay::Recorder` fed the confirmed inputs and hashes. The header names the build by the hash of
/// `wasm`.
///
/// # Errors
///
/// Why the match could not run, or why the recorder refused a tick.
#[cfg(not(target_arch = "wasm32"))]
pub fn record_wasm(
    originals: &Originals,
    map_id: &str,
    wasm: &[u8],
    seed: [u32; 2],
    ticks: u32,
) -> Result<Recorded, String> {
    use botzin_sim::net::replay::Recorder;

    use crate::wasm_peer::WasmPeer;

    let setup = setup_json(map_id, seed);
    let blob = encode_blob(&originals.shapes);
    let engine = wasmtime::Engine::default();
    let module = wasmtime::Module::new(&engine, wasm).map_err(|error| error.to_string())?;
    let make = |id| {
        WasmPeer::new(
            &engine,
            &module,
            &originals.content,
            &originals.terrain,
            setup.as_bytes(),
            &blob,
            id,
        )
    };
    let mut peers = [make(0)?, make(1)?];

    for peer in &mut peers {
        peer.limit(ticks)?;
    }
    let tick_ms = peers.first_mut().map_or(0, Peer::tick_ms);
    let played = play(&mut peers, ticks, false)?;
    let take = usize::try_from(ticks).unwrap_or(0);
    let [first, second] = &mut peers;
    let hashes = [first.hashes()?, second.hashes()?];
    let mut recorder = Recorder::new(
        header(originals, map_id, &sha256_hex(wasm), seed, tick_ms),
        [0, 1],
        ReplayLimits {
            max_ticks: ticks,
            max_runs: 20_000,
        },
    );
    let reference = hashes.first().ok_or("hashes")?;

    for tick in 1..=ticks {
        let used: Vec<ClientInput> = [0_u8, 1]
            .map(|id| {
                played
                    .frames
                    .get(&(tick, id))
                    .copied()
                    .unwrap_or_else(|| neutral(id))
            })
            .to_vec();
        let hash = reference
            .get(usize::try_from(tick).unwrap_or(0) - 1)
            .ok_or("a confirmed hash is missing")?;

        recorder.record(tick, *hash, &used);
    }
    if recorder.capped_at().is_some() {
        return Err("the recorder capped".to_owned());
    }
    let replay = recorder
        .export(ticks, "limit")
        .map_err(|error| error.to_string())?;

    Ok(Recorded {
        replays: [replay.clone(), replay],
        hashes: hashes.map(|list| list.into_iter().take(take).collect()),
        link: played.link,
    })
}

/// The fixed per-match secrets of the signed fixture's two seats (the shell draws them at random).
#[cfg(not(target_arch = "wasm32"))]
const SIGNED_SECRETS: [[u8; 32]; 2] = [[0x11; 32], [0x22; 32]];
/// The fixed commit-reveal nonces of the signed fixture's two seats.
#[cfg(not(target_arch = "wasm32"))]
const SIGNED_NONCES: [[u8; 32]; 2] = [[0x33; 32], [0x44; 32]];

/// A signed ranked replay recorded by `.wasm` peers and cut at the sim's verdict.
#[derive(Debug)]
pub struct Signed {
    /// The replay, signed by both seats at every checkpoint.
    pub replay: Vec<u8>,
    /// The verdict tick (the replay's last tick).
    pub verdict_tick: u32,
    /// Each seat's account id and committed level, in client order.
    pub seats: [(String, u8); 2],
}

/// Plays a ranked match between two `.wasm` peers (the shipped sim `wasm`, as in the browser) on map `map_id` with the
/// derived documents `derived`, the seats `seats` (account id and committed level) and the script that equips and fires,
/// for at most `max_ticks`; finds the tick of the sim's verdict by re-running the confirmed inputs on the linked sim
/// (`botzin_validator::engine::NativeEngine`), and records the replay up to that tick with both seats' keys,
/// commit-reveal seed and chunk signatures (T-526 format), as two seats exchanging their signatures would (T-528's
/// `MatchValidator` fixture: the match is eligible for awards, ADR 0062 section 1).
///
/// # Errors
///
/// Why the match could not run or reached no verdict within `max_ticks`, or why a recorder refused a tick or a
/// signature.
#[cfg(not(target_arch = "wasm32"))]
pub fn record_signed_wasm(
    originals: &Originals,
    derived: &crate::docs::Derived,
    map_id: &str,
    wasm: &[u8],
    seats: [(String, u8); 2],
    max_ticks: u32,
) -> Result<Signed, String> {
    use botzin_sim::net::integrity::{commitment, public_key, seed_from_reveals};
    use botzin_sim::net::replay::ReplaySeat;

    use crate::wasm_peer::WasmPeer;

    let seed = seed_from_reveals(&SIGNED_NONCES);
    let setup = setup_json(map_id, seed);
    let blob = encode_blob(&originals.shapes);
    let engine = wasmtime::Engine::default();
    let module = wasmtime::Module::new(&engine, wasm).map_err(|error| error.to_string())?;
    let make = |id| {
        WasmPeer::new(
            &engine,
            &module,
            &originals.content,
            &originals.terrain,
            setup.as_bytes(),
            &blob,
            id,
        )
    };
    let mut peers = [make(0)?, make(1)?];

    for peer in &mut peers {
        peer.limit(max_ticks)?;
    }
    let tick_ms = peers.first_mut().map_or(0, Peer::tick_ms);
    let played = play(&mut peers, max_ticks, true)?;
    let [first, _] = &mut peers;
    let hashes = first.hashes()?;
    let inputs = |tick: u32| {
        [0_u8, 1].map(|id| {
            played
                .frames
                .get(&(tick, id))
                .copied()
                .unwrap_or_else(|| neutral(id))
        })
    };
    let verdict_tick = verdict_tick(derived, &setup, max_ticks, &inputs)?;
    let mut header = header(originals, map_id, &sha256_hex(wasm), seed, tick_ms);

    header.seats = seats
        .iter()
        .zip(SIGNED_SECRETS.iter().zip(&SIGNED_NONCES))
        .map(|((account, level), (secret, nonce))| ReplaySeat {
            key: public_key(secret),
            account: Some(account.clone()),
            level: *level,
            commitment: commitment(nonce),
            reveal: *nonce,
        })
        .collect();
    let replay = sign_and_export(&header, verdict_tick, &hashes, &inputs)?;

    Ok(Signed {
        replay,
        verdict_tick,
        seats,
    })
}

/// The first tick at which the linked sim (`botzin_validator::engine::NativeEngine` over the derived documents)
/// reaches its verdict with the confirmed `inputs`, at most `max_ticks`.
///
/// # Errors
///
/// The sim refused the setup or a tick, or reached no verdict.
#[cfg(not(target_arch = "wasm32"))]
fn verdict_tick(
    derived: &crate::docs::Derived,
    setup: &str,
    max_ticks: u32,
    inputs: &impl Fn(u32) -> [ClientInput; 2],
) -> Result<u32, String> {
    use botzin_validator::docs::Documents;
    use botzin_validator::engine::{Engine, NativeEngine};

    let docs = Documents {
        content: &derived.content,
        terrain: &derived.terrain,
        shapes: &derived.shapes,
    };
    let mut native = NativeEngine::new("fixture");

    native
        .create(&docs, setup.as_bytes())
        .map_err(|code| format!("the linked sim refused the setup ({code})"))?;
    for tick in 1..=max_ticks {
        native
            .step(tick, &inputs(tick))
            .map_err(|code| format!("the linked sim refused tick {tick} ({code})"))?;
        if native.outcome(tick).winner_team.is_some() {
            return Ok(tick);
        }
    }
    Err(format!("no verdict within {max_ticks} ticks"))
}

/// Records ticks `1..=end` with both seats' recorders (each signing its own checkpoints with its secret), hands each
/// seat's signatures to the other as the shell does over the match transport, and exports the replay both agree on.
///
/// # Errors
///
/// A recorder refused its signer, a tick or a signature, or the seats exported different bytes.
#[cfg(not(target_arch = "wasm32"))]
fn sign_and_export(
    header: &ReplayHeader,
    end: u32,
    hashes: &[u64],
    inputs: &impl Fn(u32) -> [ClientInput; 2],
) -> Result<Vec<u8>, String> {
    use botzin_sim::net::replay::{CHUNK_TICKS, Recorder};

    let limits = ReplayLimits {
        max_ticks: end,
        max_runs: 20_000,
    };
    let [mut red, mut white] = [0_u8, 1].map(|_| Recorder::new(header.clone(), [0, 1], limits));

    for (client, (recorder, secret)) in [&mut red, &mut white]
        .into_iter()
        .zip(&SIGNED_SECRETS)
        .enumerate()
    {
        recorder
            .set_signer(u8::try_from(client).unwrap_or(0), secret)
            .map_err(|error| error.to_string())?;
    }
    for tick in 1..=end {
        let used = inputs(tick);
        let hash = hashes
            .get(usize::try_from(tick).unwrap_or(0) - 1)
            .ok_or("a confirmed hash is missing")?;

        red.record(tick, *hash, &used);
        white.record(tick, *hash, &used);
    }
    for recorder in [&mut red, &mut white] {
        let _ = recorder
            .sign_end()
            .map_err(|error| format!("sign_end: {error:?}"))?;
    }
    let checkpoints = (1..=end / CHUNK_TICKS)
        .map(|chunk| chunk * CHUNK_TICKS)
        .chain((!end.is_multiple_of(CHUNK_TICKS)).then_some(end));

    for tick in checkpoints {
        let from_red = red.signature(0, tick);
        let from_white = white.signature(1, tick);

        for (client, signature, to) in [(0_u8, from_red, &mut white), (1, from_white, &mut red)] {
            let signature =
                signature.ok_or_else(|| format!("seat {client} did not sign {tick}"))?;

            to.add_signature(client, tick, &signature)
                .map_err(|error| format!("seat {client} at {tick}: {error:?}"))?;
        }
    }
    let replay = red
        .export(end, "verdict")
        .map_err(|error| error.to_string())?;

    if white.export(end, "verdict").ok().as_ref() != Some(&replay) {
        return Err("the two seats exported different replays".to_owned());
    }
    Ok(replay)
}
